import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  INSTALL_MANIFEST_FILENAME,
  INSTALL_MANIFEST_SCHEMA_VERSION,
  INSTALL_MANIFEST_LAYOUT_VERSION,
  PROTECTED_USER_PATHS,
  PURGE_DATA_FILES,
  DEFAULT_OBSOLETE_PATHS,
  ATOMIC_UPGRADE_RETRY_BACKOFFS_MS,
  computeBufferSha256,
  computeFileSha256,
  isSafeManagedRelPath,
  isProtectedUserPath,
  shouldExcludeSyncRelPath,
  buildInstallManifest,
  readInstallManifestFromDir,
  applyManifestAtomicUpgrade,
} from '../src/platform/install-manifest.cjs';
import { copyUpdatedRuntimeFromRepo, syncPluginDirWithManifest } from '../src/platform/repo-sync.cjs';
import { collectNativePluginEntries, createInstallManifestPayload } from '../scripts/build-common.mjs';
import { buildInstaller } from '../scripts/build-installer.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const removeMod = require(path.join(ROOT, 'remove.js'));
const installPluginMod = require(path.join(ROOT, 'tools', 'install-plugin.cjs'));

function mkTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runExe(exePath, args, timeoutMs = 20000, customEnv = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(exePath, args, {
      stdio: 'ignore',
      windowsHide: true,
      env: customEnv || process.env,
    });
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error(`Timeout running ${path.basename(exePath)}`));
    }, timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(exePath)} exited with code ${code}`));
    });
  });
}

test('isSafeManagedRelPath and isProtectedUserPath enforce strict path-traversal and case-insensitive prefix rules', () => {
  // Valid relative paths
  assert.equal(isSafeManagedRelPath('cdp.js'), true);
  assert.equal(isSafeManagedRelPath('vendor/omni-viewer/omni-client.js'), true);
  assert.equal(isSafeManagedRelPath('wallpapers/', { allowTrailingSlash: true }), true);
  assert.equal(isSafeManagedRelPath('wallpapers/'), false);

  // Forbidden traversal, absolute paths, drive letters, empty strings, control chars
  for (const bad of [
    '',
    '   ',
    '../evil.js',
    'a/../../evil.js',
    '..\\evil.js',
    '/etc/passwd',
    '\\windows\\system32\\cmd.exe',
    'C:\\Windows\\win.ini',
    'D:foo.txt',
    'foo:bar',
    './cdp.js',
    'a//b.js',
    'a/./b.js',
    'bad\0name.js',
    'bad\nname.js',
  ]) {
    assert.equal(isSafeManagedRelPath(bad), false, `Expected unsafe path to be rejected: ${JSON.stringify(bad)}`);
  }

  // Protected user path matching (case-insensitive + exact prefix boundary)
  assert.equal(isProtectedUserPath('config.json'), true);
  assert.equal(isProtectedUserPath('CONFIG.JSON'), true);
  assert.equal(isProtectedUserPath('custom.css'), true);
  assert.equal(isProtectedUserPath('Custom.CSS'), true);
  assert.equal(isProtectedUserPath('wallpapers/user.png'), true);
  assert.equal(isProtectedUserPath('Wallpapers\\nested\\bg.jpg'), true);
  assert.equal(isProtectedUserPath('backups/2026/config.json'), true);
  assert.equal(isProtectedUserPath('.bundle-cache.json'), true);
  assert.equal(isProtectedUserPath('repo-meta.json'), true);

  // Strict boundary: must NOT false-positive on sibling prefixes
  assert.equal(isProtectedUserPath('wallpapers-extra/foo.png'), false);
  assert.equal(isProtectedUserPath('config.json.example'), false);
  assert.equal(isProtectedUserPath('custom.css.map'), false);
  assert.equal(isProtectedUserPath('cdp.js'), false);

  // assets/screenshots exclusion
  assert.equal(shouldExcludeSyncRelPath('assets/screenshots'), true);
  assert.equal(shouldExcludeSyncRelPath('assets/screenshots/demo.webp'), true);
  assert.equal(shouldExcludeSyncRelPath('assets/logo.svg'), false);
});

test('applyManifestAtomicUpgrade succeeds cleanly: matches SHA-256, purges obsoletePaths, preserves all user data with zero temp remnants', () => {
  const tmpDir = mkTmp('prism-atomic-ok-');
  try {
    const targetDir = path.join(tmpDir, 'plugin');
    fs.mkdirSync(path.join(targetDir, 'wallpapers'), { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'legacy'), { recursive: true });

    const userConfig = JSON.stringify({ palette: 'warm', accentTone: 'iris', customFlag: true }, null, 2) + '\n';
    const userCss = '/* user custom overrides */\nbody { --my-color: #123456; }\n';
    const userWallpaper = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

    fs.writeFileSync(path.join(targetDir, 'config.json'), userConfig, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'custom.css'), userCss, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'wallpapers', 'user.png'), userWallpaper);
    fs.writeFileSync(path.join(targetDir, 'cdp.js'), '// old v1.0.7 cdp\n', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'legacy', 'deprecated-module.js'), '// obsolete\n', 'utf8');

    const cfgShaBefore = computeFileSha256(path.join(targetDir, 'config.json'));
    const cssShaBefore = computeFileSha256(path.join(targetDir, 'custom.css'));
    const wpShaBefore = computeFileSha256(path.join(targetDir, 'wallpapers', 'user.png'));

    const newCdp = Buffer.from('// new v1.0.8 cdp\nmodule.exports = { v: 2 };\n', 'utf8');
    const newMod = Buffer.from('export const ok = true;\n', 'utf8');
    const defaultCfgInPkg = Buffer.from('{"palette":"obsidian"}\n', 'utf8');

    const manifest = buildInstallManifest({
      version: '1.0.8-beta.3',
      entries: [
        { path: 'cdp.js', scope: 'both', data: newCdp },
        { path: 'src/new-mod.mjs', scope: 'plugin', data: newMod },
        { path: 'config.json', scope: 'both', data: defaultCfgInPkg },
      ],
      obsoletePaths: ['legacy/deprecated-module.js'],
    });
    assert.equal(manifest.schemaVersion, INSTALL_MANIFEST_SCHEMA_VERSION);
    assert.equal(manifest.layoutVersion, INSTALL_MANIFEST_LAYOUT_VERSION);

    const res = applyManifestAtomicUpgrade({
      targetDir,
      stagedFiles: [
        { path: 'cdp.js', data: newCdp },
        { path: 'src/new-mod.mjs', data: newMod },
        { path: 'config.json', data: defaultCfgInPkg },
      ],
      manifest,
    });

    assert.equal(res.ok, true);
    assert.deepEqual(res.appliedFiles.sort(), ['cdp.js', 'src/new-mod.mjs']);
    assert.ok(res.preservedProtected.includes('config.json'));
    assert.deepEqual(res.removedObsolete, ['legacy/deprecated-module.js']);
    assert.equal(res.verifiedCount, 2);

    // 1) New managed files match manifest SHA-256 100%
    assert.equal(computeFileSha256(path.join(targetDir, 'cdp.js')), computeBufferSha256(newCdp));
    assert.equal(computeFileSha256(path.join(targetDir, 'src', 'new-mod.mjs')), computeBufferSha256(newMod));

    // 2) Obsolete files and emptied parent dir have 0 residue
    assert.equal(fs.existsSync(path.join(targetDir, 'legacy', 'deprecated-module.js')), false);
    assert.equal(fs.existsSync(path.join(targetDir, 'legacy')), false);

    // 3) User data files have 0 byte drift
    assert.equal(computeFileSha256(path.join(targetDir, 'config.json')), cfgShaBefore);
    assert.equal(computeFileSha256(path.join(targetDir, 'custom.css')), cssShaBefore);
    assert.equal(computeFileSha256(path.join(targetDir, 'wallpapers', 'user.png')), wpShaBefore);

    // 4) Zero staging or rollback temp dirs left behind
    const topNames = fs.readdirSync(targetDir);
    assert.equal(topNames.some((n) => n.startsWith('.staging-') || n.startsWith('.rollback-')), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('applyManifestAtomicUpgrade rolls back atomically on SHA-256 mismatch and mid-commit write failure, and retries transient EBUSY locks', () => {
  const tmpDir = mkTmp('prism-atomic-rb-');
  try {
    const targetDir = path.join(tmpDir, 'plugin');
    fs.mkdirSync(path.join(targetDir, 'wallpapers'), { recursive: true });

    const origA = '// old a.js v1\n';
    const origB = '// old b.js v1\n';
    const origObs = '// old obsolete v1\n';
    const userCfg = '{"palette":"claude","keep":1}\n';
    const userCss = '.user { color: gold; }\n';
    const userWp = Buffer.from('PNG-USER-WALLPAPER');

    fs.writeFileSync(path.join(targetDir, 'a.js'), origA, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'b.js'), origB, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'old-dead.js'), origObs, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'config.json'), userCfg, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'custom.css'), userCss, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'wallpapers', 'user.png'), userWp);

    const newA = Buffer.from('// new a.js v2\n', 'utf8');
    const newB = Buffer.from('// new b.js v2\n', 'utf8');
    const newC = Buffer.from('// brand new c.js v2\n', 'utf8');

    const manifest = buildInstallManifest({
      version: '1.0.8-beta.3',
      entries: [
        { path: 'a.js', scope: 'plugin', data: newA },
        { path: 'b.js', scope: 'plugin', data: newB },
        { path: 'sub/c.js', scope: 'plugin', data: newC },
      ],
      obsoletePaths: ['old-dead.js'],
    });

    // Scenario A: SHA-256 verification failure in Stage 1 (tampered staging file)
    assert.throws(
      () =>
        applyManifestAtomicUpgrade({
          targetDir,
          stagedFiles: [
            { path: 'a.js', data: newA },
            { path: 'b.js', data: newB },
            { path: 'sub/c.js', data: newC },
          ],
          manifest,
          _testHooks: {
            afterStage({ stagingDir }) {
              fs.writeFileSync(path.join(stagingDir, 'b.js'), '// corrupted during staging', 'utf8');
            },
          },
        }),
      (err) => err && err.code === 'SHA256_MISMATCH' && err.rolledBack === true
    );
    assert.equal(fs.readFileSync(path.join(targetDir, 'a.js'), 'utf8'), origA);
    assert.equal(fs.readFileSync(path.join(targetDir, 'b.js'), 'utf8'), origB);
    assert.equal(fs.existsSync(path.join(targetDir, 'sub', 'c.js')), false);
    assert.equal(fs.readFileSync(path.join(targetDir, 'old-dead.js'), 'utf8'), origObs);
    assert.equal(fs.readFileSync(path.join(targetDir, 'config.json'), 'utf8'), userCfg);

    // Scenario B: Mid-commit failure after a.js was replaced and sub/c.js created -> must roll back ALL committed ops
    assert.throws(
      () =>
        applyManifestAtomicUpgrade({
          targetDir,
          stagedFiles: [
            { path: 'a.js', data: newA },
            { path: 'b.js', data: newB },
            { path: 'sub/c.js', data: newC },
          ],
          manifest,
          _testHooks: {
            beforeCommitFile(relPath) {
              if (relPath === 'sub/c.js') {
                const err = new Error('Simulated disk I/O interruption');
                err.code = 'EIO';
                throw err;
              }
            },
          },
        }),
      (err) => err && err.code === 'EIO' && err.rolledBack === true
    );

    assert.equal(fs.readFileSync(path.join(targetDir, 'a.js'), 'utf8'), origA, 'a.js must roll back to original v1');
    assert.equal(fs.readFileSync(path.join(targetDir, 'b.js'), 'utf8'), origB, 'b.js must roll back to original v1');
    assert.equal(fs.existsSync(path.join(targetDir, 'sub', 'c.js')), false, 'newly created sub/c.js must be removed on rollback');
    assert.equal(fs.readFileSync(path.join(targetDir, 'old-dead.js'), 'utf8'), origObs, 'obsolete file must remain intact on rollback');
    assert.equal(fs.readFileSync(path.join(targetDir, 'config.json'), 'utf8'), userCfg);
    assert.equal(fs.readFileSync(path.join(targetDir, 'custom.css'), 'utf8'), userCss);
    assert.deepEqual(fs.readFileSync(path.join(targetDir, 'wallpapers', 'user.png')), userWp);
    assert.equal(
      fs.readdirSync(targetDir).some((n) => n.startsWith('.staging-') || n.startsWith('.rollback-')),
      false,
      'Rollback must leave zero .staging-* or .rollback-* temp directories'
    );

    // Scenario C: Transient Windows AV lock (EBUSY twice) recovers via [100, 250, 500] backoff retries
    let lockAttempts = 0;
    const sleepCalls = [];
    const retryRes = applyManifestAtomicUpgrade({
      targetDir,
      stagedFiles: [
        { path: 'a.js', data: newA },
        { path: 'b.js', data: newB },
        { path: 'sub/c.js', data: newC },
      ],
      manifest,
      _testHooks: {
        sleepSync(ms) {
          sleepCalls.push(ms);
        },
        renameSync(src, dst) {
          if (path.basename(dst) === 'a.js' && lockAttempts < 2) {
            lockAttempts += 1;
            const err = new Error('AV scanner temporary lock');
            err.code = 'EBUSY';
            throw err;
          }
          fs.renameSync(src, dst);
        },
      },
    });
    assert.equal(retryRes.ok, true);
    assert.deepEqual(sleepCalls, ATOMIC_UPGRADE_RETRY_BACKOFFS_MS.slice(0, 2));
    assert.equal(computeFileSha256(path.join(targetDir, 'a.js')), computeBufferSha256(newA));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('applyManifestAtomicUpgrade blocks path traversal (../evil) and refuses deleting protected user files smuggled into obsoletePaths', () => {
  const tmpDir = mkTmp('prism-atomic-sec-');
  try {
    const targetDir = path.join(tmpDir, 'plugin');
    const outsideEvil = path.join(tmpDir, 'evil.txt');
    fs.mkdirSync(path.join(targetDir, 'wallpapers'), { recursive: true });
    fs.writeFileSync(outsideEvil, 'OUTSIDE-KEEP', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'config.json'), '{"keep":"cfg"}\n', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'custom.css'), '/* keep custom css */\n', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'wallpapers', 'user.png'), 'IMG-KEEP', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'safe-obsolete.js'), '// delete me', 'utf8');

    const okFile = Buffer.from('// ok\n', 'utf8');

    // 1) Staged path traversal must be rejected upfront
    const goodManifest = buildInstallManifest({
      version: '1.0.8-beta.3',
      entries: [{ path: 'ok.js', scope: 'plugin', data: okFile }],
    });
    assert.throws(
      () =>
        applyManifestAtomicUpgrade({
          targetDir,
          stagedFiles: [
            { path: 'ok.js', data: okFile },
            { path: '../evil.txt', data: Buffer.from('PWNED') },
          ],
          manifest: goodManifest,
        }),
      /Unsafe staged file path/i
    );
    assert.equal(fs.readFileSync(outsideEvil, 'utf8'), 'OUTSIDE-KEEP');

    // 2) Crafted raw manifest smuggling ../evil.txt, config.json, custom.css, wallpapers/user.png into obsoletePaths
    const hostileManifest = {
      ...goodManifest,
      obsoletePaths: [
        '../evil.txt',
        'config.json',
        'custom.css',
        'wallpapers/user.png',
        'safe-obsolete.js',
      ],
    };
    const res = applyManifestAtomicUpgrade({
      targetDir,
      stagedFiles: [{ path: 'ok.js', data: okFile }],
      manifest: hostileManifest,
    });
    assert.equal(res.ok, true);
    assert.deepEqual(res.removedObsolete, ['safe-obsolete.js']);
    assert.equal(fs.existsSync(path.join(targetDir, 'safe-obsolete.js')), false);

    // All traversal & protected files MUST survive untouched
    assert.equal(fs.readFileSync(outsideEvil, 'utf8'), 'OUTSIDE-KEEP');
    assert.equal(fs.readFileSync(path.join(targetDir, 'config.json'), 'utf8'), '{"keep":"cfg"}\n');
    assert.equal(fs.readFileSync(path.join(targetDir, 'custom.css'), 'utf8'), '/* keep custom css */\n');
    assert.equal(fs.readFileSync(path.join(targetDir, 'wallpapers', 'user.png'), 'utf8'), 'IMG-KEEP');

    const rejectedMap = new Map(res.rejectedObsolete.map((r) => [r.path, r.reason]));
    assert.equal(rejectedMap.get('../evil.txt'), 'unsafe_path');
    assert.equal(rejectedMap.get('config.json'), 'protected_user_path');
    assert.equal(rejectedMap.get('custom.css'), 'protected_user_path');
    assert.equal(rejectedMap.get('wallpapers/user.png'), 'protected_user_path');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Cross-platform sync parity: assets/screenshots excluded, remove.js aligns PURGE_DATA_FILES, user custom.css/wallpapers preserved on default uninstall, and packages include install-manifest.json', async () => {
  // 1) remove.js PURGE_EXACT_FILES aligns 100% with SSOT PURGE_DATA_FILES (including agy-prism-studio-storage-guard-state.json)
  assert.ok(PURGE_DATA_FILES.includes('agy-prism-studio-storage-guard-state.json'));
  assert.deepEqual([...removeMod.PURGE_EXACT_FILES].sort(), [...PURGE_DATA_FILES].sort());

  // 2) build-common excludes assets/screenshots and include install-manifest.json
  const nativeEntries = collectNativePluginEntries();
  assert.equal(
    nativeEntries.some((e) => e.name.toLowerCase().includes('assets/screenshots')),
    false,
    'collectNativePluginEntries must exclude assets/screenshots'
  );
  const manifestPayload = createInstallManifestPayload({
    version: '1.0.8-beta.3',
    installEntries: [],
    pluginEntries: nativeEntries,
  });
  assert.equal(manifestPayload.manifest.schemaVersion, 2);
  assert.equal(manifestPayload.manifest.layoutVersion, 2);

  const tmpDir = mkTmp('prism-parity-');
  try {
    // 3) copyUpdatedRuntimeFromRepo excludes assets/screenshots, preserves custom.css/wallpapers/, and cleans obsoletePaths
    const fakeRepo = path.join(tmpDir, 'repo');
    const fakePlugin = path.join(tmpDir, 'plugin');
    fs.mkdirSync(path.join(fakeRepo, 'assets', 'screenshots'), { recursive: true });
    fs.mkdirSync(path.join(fakePlugin, 'wallpapers'), { recursive: true });
    fs.writeFileSync(path.join(fakeRepo, 'style.css'), '/* new style */\n', 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'assets', 'logo.svg'), '<svg/>', 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'assets', 'screenshots', 'big.webp'), 'HUGE-SCREENSHOT', 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'custom.css'), '/* should not overwrite */', 'utf8');
    fs.writeFileSync(
      path.join(fakeRepo, INSTALL_MANIFEST_FILENAME),
      JSON.stringify(
        buildInstallManifest({
          version: '1.0.8-beta.3',
          entries: [{ path: 'style.css', scope: 'plugin', data: Buffer.from('/* new style */\n') }],
          obsoletePaths: ['stale-old.js'],
        }),
        null,
        2
      ),
      'utf8'
    );
    fs.writeFileSync(path.join(fakePlugin, 'custom.css'), '/* my user css */', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'wallpapers', 'user.png'), 'MY-WP', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'stale-old.js'), '// remove me', 'utf8');

    copyUpdatedRuntimeFromRepo(fakeRepo, fakePlugin, ['style.css', 'custom.css']);
    assert.equal(fs.existsSync(path.join(fakePlugin, 'assets', 'logo.svg')), true);
    assert.equal(fs.existsSync(path.join(fakePlugin, 'assets', 'screenshots', 'big.webp')), false);
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'custom.css'), 'utf8'), '/* my user css */');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'wallpapers', 'user.png'), 'utf8'), 'MY-WP');
    assert.equal(fs.existsSync(path.join(fakePlugin, 'stale-old.js')), false);

    // 4) tools/install-plugin.cjs excludes assets/screenshots and spares user custom.css/wallpapers/ on default uninstall
    const hostCfgDir = path.join(tmpDir, '.gemini', 'config');
    const pluginTarget = path.join(hostCfgDir, 'plugins', 'agy-prism-studio');
    fs.mkdirSync(hostCfgDir, { recursive: true });
    await installPluginMod.installPlugin({
      sourceDir: ROOT,
      targetDir: pluginTarget,
      hostConfigDir: hostCfgDir,
      startDaemon: false,
      syncShortcuts: false,
    });
    assert.equal(
      fs.existsSync(path.join(pluginTarget, 'assets', 'screenshots')),
      false,
      'tools/install-plugin.cjs must not copy assets/screenshots'
    );

    fs.mkdirSync(path.join(pluginTarget, 'wallpapers'), { recursive: true });
    fs.writeFileSync(path.join(pluginTarget, 'custom.css'), '/* user theme */\n', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'wallpapers', 'user.png'), 'USER-PNG', 'utf8');

    // Default uninstall preserves user custom.css and wallpapers/user.png while removing managed files
    await installPluginMod.uninstallPlugin({
      targetDir: pluginTarget,
      hostConfigDir: hostCfgDir,
      noCdp: true,
      syncShortcuts: false,
      purgeData: false,
    });
    assert.equal(fs.existsSync(path.join(pluginTarget, 'cdp.js')), false, 'Managed cdp.js must be removed on default uninstall');
    assert.equal(fs.readFileSync(path.join(pluginTarget, 'custom.css'), 'utf8'), '/* user theme */\n');
    assert.equal(fs.readFileSync(path.join(pluginTarget, 'wallpapers', 'user.png'), 'utf8'), 'USER-PNG');

    // --purge-data removes pluginTarget cleanly (including storage-guard-state.json in hostConfigDir)
    const storageGuardFile = path.join(hostCfgDir, 'agy-prism-studio-storage-guard-state.json');
    fs.writeFileSync(storageGuardFile, '{"dismissed":true}\n', 'utf8');
    await installPluginMod.uninstallPlugin({
      targetDir: pluginTarget,
      hostConfigDir: hostCfgDir,
      noCdp: true,
      syncShortcuts: false,
      purgeData: true,
    });
    assert.equal(fs.existsSync(pluginTarget), false);
    assert.equal(fs.existsSync(storageGuardFile), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test(
  'Windows PE metadata + two-step build (--watcher-only -> --prebuilt-watcher) and installer.exe upgrade preserve custom.css & wallpapers',
  { skip: process.platform !== 'win32' ? 'Windows-only PE & two-step build verification' : false },
  async () => {
    const tmpDir = mkTmp('prism-twostep-');
    const watcherExe = path.join(tmpDir, 'step1', 'agy-prism-studio-watcher.exe');
    const installerExe = path.join(tmpDir, 'step2', 'agy-prism-studio-installer.exe');
    const installDir = path.join(tmpDir, 'installed');
    const cfgDir = path.join(tmpDir, '.gemini', 'config');
    const pluginDir = path.join(cfgDir, 'plugins', 'agy-prism-studio');
    const testEnv = {
      ...process.env,
      APPDATA: path.join(tmpDir, 'appdata'),
      AG_PRISM_GEMINI_CONFIG_DIR: cfgDir,
      AG_PRISM_SHORTCUT_DIRS: path.join(tmpDir, 'shortcuts'),
      PRISM_NO_RELAUNCH_PROMPT: '1',
    };
    delete testEnv.AG_CDP_PORT;
    try {
      // Step 1: --watcher-only
      const wRes = buildInstaller({ outputPath: watcherExe, watcherOnly: true });
      assert.equal(wRes.mode, 'watcher-only');
      assert.equal(fs.existsSync(watcherExe), true);

      // Step 2: --prebuilt-watcher
      const iRes = buildInstaller({ outputPath: installerExe, prebuiltWatcherPath: watcherExe });
      assert.equal(iRes.mode, 'prebuilt-watcher');
      assert.equal(iRes.usedPrebuiltWatcher, true);
      assert.equal(fs.existsSync(installerExe), true);

      // Inspect real Windows PE FileVersionInfo on both binaries
      const peJson = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `$w=[System.Diagnostics.FileVersionInfo]::GetVersionInfo('${watcherExe.replace(/'/g, "''")}');` +
            `$i=[System.Diagnostics.FileVersionInfo]::GetVersionInfo('${installerExe.replace(/'/g, "''")}');` +
            '@{w=@{prod=$w.ProductName;ver=$w.FileVersion;info=$w.ProductVersion;co=$w.CompanyName;desc=$w.FileDescription};' +
            'i=@{prod=$i.ProductName;ver=$i.FileVersion;info=$i.ProductVersion;co=$i.CompanyName;desc=$i.FileDescription}} | ConvertTo-Json -Compress',
        ],
        { encoding: 'utf8', windowsHide: true }
      ).trim();
      const pe = JSON.parse(peJson);
      assert.equal(pe.w.prod, 'AGY Prism Studio');
      assert.equal(pe.i.prod, 'AGY Prism Studio');
      assert.equal(pe.w.ver, iRes.windows4);
      assert.equal(pe.i.ver, iRes.windows4);
      assert.equal(pe.w.info, iRes.version);
      assert.equal(pe.i.info, iRes.version);

      // Verify installer.exe deploys install-manifest.json and preserves pre-existing custom.css & wallpapers/user.png
      fs.mkdirSync(path.join(pluginDir, 'wallpapers'), { recursive: true });
      fs.writeFileSync(path.join(pluginDir, 'custom.css'), '/* win user css */\n', 'utf8');
      fs.writeFileSync(path.join(pluginDir, 'wallpapers', 'user.png'), 'WIN-USER-WP', 'utf8');
      const outJson = path.join(tmpDir, 'install-out.json');

      await runExe(
        installerExe,
        [
          '--silent',
          '--no-autostart',
          '--no-kill-legacy',
          '--no-native-daemon',
          '--install-dir',
          installDir,
          '--plugin-dir',
          pluginDir,
          '--out',
          outJson,
        ],
        25000,
        testEnv
      );

      const res = JSON.parse(fs.readFileSync(outJson, 'utf8'));
      assert.equal(res.ok, true);
      assert.equal(fs.existsSync(path.join(installDir, INSTALL_MANIFEST_FILENAME)), true);
      assert.equal(fs.existsSync(path.join(pluginDir, INSTALL_MANIFEST_FILENAME)), true);
      assert.equal(fs.existsSync(path.join(pluginDir, 'tools', 'install-plugin.cjs')), true);
      assert.equal(fs.readFileSync(path.join(pluginDir, 'custom.css'), 'utf8'), '/* win user css */\n');
      assert.equal(fs.readFileSync(path.join(pluginDir, 'wallpapers', 'user.png'), 'utf8'), 'WIN-USER-WP');
    } finally {
      // Reliably stop the temp installDir watcher via installer --uninstall (StopWatcherInDir matches exact installDir path even before .watch.pid is written, never touching live user watcher)
      if (fs.existsSync(installerExe) && fs.existsSync(installDir)) {
        try {
          await runExe(
            installerExe,
            [
              '--uninstall',
              '--silent',
              '--no-autostart',
              '--install-dir',
              installDir,
              '--plugin-dir',
              pluginDir,
              '--out',
              path.join(tmpDir, 'uninstall-cleanup.json'),
            ],
            25000,
            testEnv
          );
        } catch {}
      }
      try {
        const pidFile = path.join(installDir, '.watch.pid');
        if (fs.existsSync(pidFile)) {
          const pid = parseInt(fs.readFileSync(pidFile, 'utf8'), 10);
          if (pid > 0) {
            try { process.kill(pid); } catch {}
            await new Promise((r) => setTimeout(r, 200));
          }
        }
      } catch {}
      try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 }); } catch {}
    }
  }
);

test('Rollback failure preserves .rollback-* backup directory on disk and reports backup path clearly in error', () => {
  const tmpDir = mkTmp('prism-rb-preserve-');
  try {
    const targetDir = path.join(tmpDir, 'plugin');
    fs.mkdirSync(targetDir, { recursive: true });
    const origA = '// original a.js v1\n';
    const origB = '// original b.js v1\n';
    fs.writeFileSync(path.join(targetDir, 'a.js'), origA, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'b.js'), origB, 'utf8');

    const newA = Buffer.from('// new a.js v2\n', 'utf8');
    const newB = Buffer.from('// new b.js v2\n', 'utf8');
    const manifest = buildInstallManifest({
      version: '1.0.8-beta.3',
      entries: [
        { path: 'a.js', scope: 'plugin', data: newA },
        { path: 'b.js', scope: 'plugin', data: newB },
      ],
    });

    let caught = null;
    try {
      applyManifestAtomicUpgrade({
        targetDir,
        stagedFiles: [
          { path: 'a.js', data: newA },
          { path: 'b.js', data: newB },
        ],
        manifest,
        _testHooks: {
          sleepSync() {},
          beforeCommitFile(relPath) {
            if (relPath === 'b.js') {
              const e = new Error('Simulated commit failure on b.js');
              e.code = 'EIO';
              throw e;
            }
          },
          rollbackRenameSync() {
            const e = new Error('Simulated rollback rename failure');
            e.code = 'EIO';
            throw e;
          },
          rollbackCopyFileSync() {
            const e = new Error('Simulated rollback copy failure');
            e.code = 'EIO';
            throw e;
          },
        },
      });
    } catch (err) {
      caught = err;
    }

    assert.ok(caught, 'Expected atomic upgrade to throw when commit and rollback fail');
    assert.equal(caught.rolledBack, false, 'rolledBack must be false when rollback has failed files');
    assert.equal(caught.rollbackResult?.ok, false);
    assert.ok(caught.rollbackResult?.failedFiles?.some((f) => f.path === 'a.js'));
    assert.ok(typeof caught.rollbackBackupDir === 'string' && caught.rollbackBackupDir.length > 0);
    assert.ok(
      caught.message.includes(caught.rollbackBackupDir),
      'Error message must clearly print preserved .rollback-* backup directory path'
    );
    assert.equal(fs.existsSync(caught.rollbackBackupDir), true, '.rollback-* directory MUST be preserved when rollback fails');
    assert.equal(
      fs.readFileSync(path.join(caught.rollbackBackupDir, 'a.js'), 'utf8'),
      origA,
      'Original backup snapshot of a.js must remain intact inside preserved .rollback-* directory'
    );
    // Staging dir should still be cleaned up
    assert.equal(
      fs.readdirSync(targetDir).some((n) => n.startsWith('.staging-')),
      false,
      '.staging-* temp directory should still be cleaned up'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Production sync paths (repo-sync.cjs & tools/install-plugin.cjs) execute real applyManifestAtomicUpgrade transactions and protect user data', async () => {
  const tmpDir = mkTmp('prism-prod-atomic-');
  try {
    // 1) copyUpdatedRuntimeFromRepo routes through applyManifestAtomicUpgrade (rolls back mid-commit failure & preserves user files)
    const fakeRepo = path.join(tmpDir, 'repo');
    const fakePlugin = path.join(tmpDir, 'plugin-repo-sync');
    fs.mkdirSync(path.join(fakeRepo, 'src', 'utils'), { recursive: true });
    fs.mkdirSync(path.join(fakePlugin, 'wallpapers'), { recursive: true });
    fs.writeFileSync(path.join(fakeRepo, 'style.css'), '/* v2 style */\n', 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'ui-runtime.js'), '// v2 runtime\n', 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'src', 'utils', 'demo.cjs'), 'module.exports = 2;\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'style.css'), '/* v1 style */\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'ui-runtime.js'), '// v1 runtime\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'config.json'), '{"palette":"warm","userKeep":true}\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'custom.css'), '/* user-css-keep */\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'wallpapers', 'bg.png'), 'USER-BG-BYTES', 'utf8');

    let sawStagingInRepoSync = false;
    assert.throws(
      () =>
        copyUpdatedRuntimeFromRepo(fakeRepo, fakePlugin, ['style.css', 'ui-runtime.js'], {
          _testHooks: {
            afterStage({ stagingDir }) {
              sawStagingInRepoSync = fs.existsSync(stagingDir);
            },
            beforeCommitFile(relPath) {
              if (relPath === 'ui-runtime.js') {
                const e = new Error('Simulated failure during repo-sync commit');
                e.code = 'EIO';
                throw e;
              }
            },
          },
        }),
      (err) => err && err.code === 'EIO' && err.rolledBack === true
    );
    assert.equal(sawStagingInRepoSync, true, 'copyUpdatedRuntimeFromRepo must execute Stage 1 staging');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'style.css'), 'utf8'), '/* v1 style */\n', 'style.css must roll back to v1');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'ui-runtime.js'), 'utf8'), '// v1 runtime\n', 'ui-runtime.js must remain v1');
    assert.equal(fs.existsSync(path.join(fakePlugin, 'src', 'utils', 'demo.cjs')), false, 'new file must be removed on rollback');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'config.json'), 'utf8'), '{"palette":"warm","userKeep":true}\n');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'custom.css'), 'utf8'), '/* user-css-keep */\n');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'wallpapers', 'bg.png'), 'utf8'), 'USER-BG-BYTES');

    // Successful run updates atomically while still protecting user data
    const syncedCount = copyUpdatedRuntimeFromRepo(fakeRepo, fakePlugin, ['style.css', 'ui-runtime.js']);
    assert.equal(syncedCount, 3);
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'style.css'), 'utf8'), '/* v2 style */\n');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'src', 'utils', 'demo.cjs'), 'utf8'), 'module.exports = 2;\n');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'config.json'), 'utf8'), '{"palette":"warm","userKeep":true}\n');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'custom.css'), 'utf8'), '/* user-css-keep */\n');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'wallpapers', 'bg.png'), 'utf8'), 'USER-BG-BYTES');

    // 2) tools/install-plugin.cjs installPlugin & syncPluginDirWithManifest execute real atomic transactions
    const hostCfgDir = path.join(tmpDir, '.gemini', 'config');
    const installTarget = path.join(hostCfgDir, 'plugins', 'agy-prism-studio');
    fs.mkdirSync(path.join(installTarget, 'wallpapers'), { recursive: true });
    fs.writeFileSync(path.join(installTarget, 'config.json'), '{"palette":"nord","keep":42}\n', 'utf8');
    fs.writeFileSync(path.join(installTarget, 'custom.css'), '/* install user css */\n', 'utf8');
    fs.writeFileSync(path.join(installTarget, 'wallpapers', 'hero.webp'), 'USER-HERO', 'utf8');

    let sawStagingInInstall = false;
    let sawVerifyInInstall = false;
    const installRes = await installPluginMod.installPlugin({
      sourceDir: ROOT,
      targetDir: installTarget,
      hostConfigDir: hostCfgDir,
      startDaemon: false,
      syncShortcuts: false,
      _atomicTestHooks: {
        afterStage({ stagingDir }) {
          sawStagingInInstall = fs.existsSync(stagingDir);
        },
        beforeVerify({ deployPlan }) {
          sawVerifyInInstall = Array.isArray(deployPlan) && deployPlan.length > 10;
        },
      },
    });
    assert.equal(installRes.ok, true);
    assert.equal(sawStagingInInstall, true, 'installPlugin must run applyManifestAtomicUpgrade staging');
    assert.equal(sawVerifyInInstall, true, 'installPlugin must run applyManifestAtomicUpgrade post-commit SHA-256 verification');
    assert.equal(fs.readFileSync(path.join(installTarget, 'config.json'), 'utf8'), '{"palette":"nord","keep":42}\n');
    assert.equal(fs.readFileSync(path.join(installTarget, 'custom.css'), 'utf8'), '/* install user css */\n');
    assert.equal(fs.readFileSync(path.join(installTarget, 'wallpapers', 'hero.webp'), 'utf8'), 'USER-HERO');
    assert.equal(typeof syncPluginDirWithManifest, 'function');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DEFAULT_OBSOLETE_PATHS covers retired dead files safely and copyDirRecursiveSync executes atomic upgrade with rollback & user-data protection', () => {
  const expectedRetired = [
    'vendor/swarm-prism/index.js',
    'vendor/swarm-prism/swarm-assets.js',
    'vendor/swarm-prism/swarm-i18n.js',
    'vendor/swarm-prism/swarm-prism.css',
    'vendor/swarm-prism/swarm-runtime.js',
    'vendor/wallpaper/studio-ui/index.html',
    'vendor/wallpaper/studio-ui/studio.css',
    'vendor/wallpaper/studio-ui/studio.js',
    'vendor/wallpaper/wallpaper-hud.js',
    'vendor/wallpaper/wallpaper-procedural.js',
    'tools/patch-asar.cjs',
    'src/channels/inject-runtime-channels.cjs',
    'sidecars/daemon/addon-registry.mjs',
    'sidecars/daemon/update-service.mjs',
    'src/daemon/daemon-compat-props.mjs',
    'src/daemon/repo-update-coordinator.mjs',
    'src/runtime/font-customizer.js',
  ];

  for (const rel of expectedRetired) {
    assert.ok(DEFAULT_OBSOLETE_PATHS.includes(rel), `DEFAULT_OBSOLETE_PATHS missing retired file: ${rel}`);
    assert.equal(isSafeManagedRelPath(rel), true, `Retired obsolete path must be safe relative path: ${rel}`);
    assert.equal(isProtectedUserPath(rel, PROTECTED_USER_PATHS), false, `Obsolete path must never target protected user path: ${rel}`);
    assert.equal(fs.existsSync(path.join(ROOT, ...rel.split('/'))), false, `Obsolete path must not exist in active repository: ${rel}`);
  }

  // Active wallpaper runtime modules must never appear in DEFAULT_OBSOLETE_PATHS
  for (const activeFile of [
    'vendor/wallpaper/wallpaper-client.js',
    'vendor/wallpaper/wallpaper-service.mjs',
    'vendor/wallpaper/wallpaper-settings-ui.js',
  ]) {
    assert.equal(DEFAULT_OBSOLETE_PATHS.includes(activeFile), false, `Active runtime file must not be in DEFAULT_OBSOLETE_PATHS: ${activeFile}`);
  }

  const tmpDir = mkTmp('prism-copy-atomic-');
  try {
    const srcDir = path.join(tmpDir, 'src');
    const dstDir = path.join(tmpDir, 'dst');
    fs.mkdirSync(path.join(srcDir, 'vendor', 'wallpaper'), { recursive: true });
    fs.mkdirSync(path.join(dstDir, 'vendor', 'swarm-prism'), { recursive: true });
    fs.mkdirSync(path.join(dstDir, 'vendor', 'wallpaper', 'studio-ui'), { recursive: true });
    fs.mkdirSync(path.join(dstDir, 'tools'), { recursive: true });
    fs.mkdirSync(path.join(dstDir, 'wallpapers'), { recursive: true });

    // Source files (including protected paths that must never overwrite user data)
    fs.writeFileSync(path.join(srcDir, 'cdp.js'), '// v2 cdp\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'vendor', 'wallpaper', 'wallpaper-client.js'), '// v2 wp client\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'config.json'), '{"palette":"default-must-not-overwrite"}\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'custom.css'), '/* must not overwrite */\n', 'utf8');

    // Existing destination: v1 managed files + user protected assets + all 11 retired dead files
    fs.writeFileSync(path.join(dstDir, 'cdp.js'), '// v1 cdp\n', 'utf8');
    fs.writeFileSync(path.join(dstDir, 'vendor', 'wallpaper', 'wallpaper-client.js'), '// v1 wp client\n', 'utf8');
    fs.writeFileSync(path.join(dstDir, 'config.json'), '{"palette":"warm","keep":true}\n', 'utf8');
    fs.writeFileSync(path.join(dstDir, 'custom.css'), '/* my user css */\n', 'utf8');
    fs.writeFileSync(path.join(dstDir, 'wallpapers', 'my-bg.webp'), 'USER-WALLPAPER-MEDIA', 'utf8');
    for (const rel of expectedRetired) {
      const abs = path.join(dstDir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, `// dead ${rel}\n`, 'utf8');
    }

    // 1) Mid-commit failure triggers full atomic rollback (v1 files, user data, and dead files remain consistent; 0 temp dirs)
    assert.throws(
      () =>
        installPluginMod.copyDirRecursiveSync(srcDir, dstDir, '', PROTECTED_USER_PATHS, {
          _testHooks: {
            beforeCommitFile(relPath) {
              if (relPath === 'vendor/wallpaper/wallpaper-client.js') {
                const err = new Error('Simulated copyDirRecursiveSync commit interruption');
                err.code = 'EIO';
                throw err;
              }
            },
          },
        }),
      (err) => err && err.code === 'EIO' && err.rolledBack === true
    );
    assert.equal(fs.readFileSync(path.join(dstDir, 'cdp.js'), 'utf8'), '// v1 cdp\n', 'cdp.js must roll back to v1');
    assert.equal(fs.readFileSync(path.join(dstDir, 'config.json'), 'utf8'), '{"palette":"warm","keep":true}\n');
    assert.equal(fs.readFileSync(path.join(dstDir, 'wallpapers', 'my-bg.webp'), 'utf8'), 'USER-WALLPAPER-MEDIA');
    assert.equal(fs.existsSync(path.join(dstDir, 'vendor', 'swarm-prism', 'index.js')), true, 'obsolete files remain intact after rollback');

    // 2) Successful atomic upgrade replaces managed files, purges all 11 dead files & empty dirs, and preserves user assets byte-for-byte
    const appliedCount = installPluginMod.copyDirRecursiveSync(srcDir, dstDir);
    assert.equal(appliedCount, 2);
    assert.equal(fs.readFileSync(path.join(dstDir, 'cdp.js'), 'utf8'), '// v2 cdp\n');
    assert.equal(fs.readFileSync(path.join(dstDir, 'vendor', 'wallpaper', 'wallpaper-client.js'), 'utf8'), '// v2 wp client\n');
    assert.equal(fs.readFileSync(path.join(dstDir, 'config.json'), 'utf8'), '{"palette":"warm","keep":true}\n');
    assert.equal(fs.readFileSync(path.join(dstDir, 'custom.css'), 'utf8'), '/* my user css */\n');
    assert.equal(fs.readFileSync(path.join(dstDir, 'wallpapers', 'my-bg.webp'), 'utf8'), 'USER-WALLPAPER-MEDIA');
    for (const rel of expectedRetired) {
      assert.equal(fs.existsSync(path.join(dstDir, ...rel.split('/'))), false, `Retired dead file must be purged: ${rel}`);
    }
    assert.equal(fs.existsSync(path.join(dstDir, 'vendor', 'swarm-prism')), false, 'Empty vendor/swarm-prism dir must be pruned');
    assert.equal(fs.existsSync(path.join(dstDir, 'vendor', 'wallpaper', 'studio-ui')), false, 'Empty vendor/wallpaper/studio-ui dir must be pruned');
    assert.equal(
      fs.readdirSync(dstDir).some((n) => n.startsWith('.staging-') || n.startsWith('.rollback-')),
      false,
      'No .staging-* or .rollback-* temp directories may remain'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tools/install-plugin.cjs is managed by SYNC_ROOT_FILES and atomic manifest sync without touching unrelated tools/* files', async () => {
  const cdpMod = require(path.join(ROOT, 'cdp.js'));

  // 1) Path safety & SSOT inclusion
  assert.equal(isSafeManagedRelPath('tools/install-plugin.cjs'), true);
  assert.equal(isProtectedUserPath('tools/install-plugin.cjs', PROTECTED_USER_PATHS), false);
  assert.equal(shouldExcludeSyncRelPath('tools/install-plugin.cjs'), false);
  assert.ok(
    Array.isArray(cdpMod.SYNC_ROOT_FILES) && cdpMod.SYNC_ROOT_FILES.includes('tools/install-plugin.cjs'),
    'SYNC_ROOT_FILES must include tools/install-plugin.cjs'
  );

  // 2) Native plugin bundle & install-manifest.json include tools/install-plugin.cjs exclusively under tools/
  const nativeEntries = collectNativePluginEntries();
  const nativeToolEntries = nativeEntries.filter((e) => e.name.startsWith('native-plugin/tools/'));
  assert.deepEqual(
    nativeToolEntries.map((e) => e.name),
    ['native-plugin/tools/install-plugin.cjs'],
    'collectNativePluginEntries must include only tools/install-plugin.cjs under tools/'
  );
  const manifestPayload = createInstallManifestPayload({
    version: cdpMod.PLUGIN_VERSION,
    installEntries: [],
    pluginEntries: nativeEntries,
  });
  const toolManifestEntry = manifestPayload.manifest.files.find((f) => f.path === 'tools/install-plugin.cjs');
  assert.ok(toolManifestEntry, 'install-manifest.json must track tools/install-plugin.cjs');
  assert.equal(toolManifestEntry.scope, 'plugin');
  assert.equal(
    toolManifestEntry.sha256,
    computeFileSha256(path.join(ROOT, 'tools', 'install-plugin.cjs')),
    'install-manifest.json SHA-256 for tools/install-plugin.cjs must match repo file'
  );

  // 3) copyUpdatedRuntimeFromRepo & installPlugin atomically upgrade tools/install-plugin.cjs without syncing or deleting unrelated tools/* files
  const tmpDir = mkTmp('prism-sync-tool-');
  try {
    const fakeRepo = path.join(tmpDir, 'repo');
    const fakePlugin = path.join(tmpDir, 'plugin');
    fs.mkdirSync(path.join(fakeRepo, 'tools'), { recursive: true });
    fs.mkdirSync(path.join(fakePlugin, 'tools'), { recursive: true });

    const newInstallerSrc = '// v2 tools/install-plugin.cjs\nmodule.exports = { v: 2 };\n';
    fs.writeFileSync(path.join(fakeRepo, 'style.css'), '/* v2 */\n', 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'tools', 'install-plugin.cjs'), newInstallerSrc, 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'tools', 'other-unmanaged.cjs'), '// must not sync\n', 'utf8');

    fs.writeFileSync(path.join(fakePlugin, 'style.css'), '/* v1 */\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'tools', 'install-plugin.cjs'), '// stale v1\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'tools', 'keep-unrelated.cjs'), '// keep me\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'tools', 'patch-asar.cjs'), '// retired obsolete\n', 'utf8');

    const synced = copyUpdatedRuntimeFromRepo(fakeRepo, fakePlugin, cdpMod.SYNC_ROOT_FILES);
    assert.ok(synced >= 2);
    assert.equal(
      fs.readFileSync(path.join(fakePlugin, 'tools', 'install-plugin.cjs'), 'utf8'),
      newInstallerSrc,
      'copyUpdatedRuntimeFromRepo must atomically update tools/install-plugin.cjs'
    );
    assert.equal(
      fs.existsSync(path.join(fakePlugin, 'tools', 'other-unmanaged.cjs')),
      false,
      'copyUpdatedRuntimeFromRepo must NOT sync unrelated tools/* files'
    );
    assert.equal(
      fs.readFileSync(path.join(fakePlugin, 'tools', 'keep-unrelated.cjs'), 'utf8'),
      '// keep me\n',
      'copyUpdatedRuntimeFromRepo must NOT delete unrelated files in target tools/'
    );
    assert.equal(
      fs.existsSync(path.join(fakePlugin, 'tools', 'patch-asar.cjs')),
      false,
      'Retired tools/patch-asar.cjs must still be purged safely'
    );

    // 4) installPlugin deploys tools/install-plugin.cjs into target pluginDir with exact SHA-256 parity
    const hostCfgDir = path.join(tmpDir, '.gemini', 'config');
    const pluginTarget = path.join(hostCfgDir, 'plugins', 'agy-prism-studio');
    fs.mkdirSync(hostCfgDir, { recursive: true });
    await installPluginMod.installPlugin({
      sourceDir: ROOT,
      targetDir: pluginTarget,
      hostConfigDir: hostCfgDir,
      startDaemon: false,
      syncShortcuts: false,
    });
    const deployedToolPath = path.join(pluginTarget, 'tools', 'install-plugin.cjs');
    assert.equal(fs.existsSync(deployedToolPath), true, 'installPlugin must deploy tools/install-plugin.cjs');
    assert.equal(
      computeFileSha256(deployedToolPath),
      computeFileSha256(path.join(ROOT, 'tools', 'install-plugin.cjs')),
      'Deployed tools/install-plugin.cjs SHA-256 must match source repo'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GAP-2: README.md, CHANGELOG.md, LICENSE are managed in sync manifest and legacy obsolete files are safely purged', async () => {
  const cdpMod = require(path.join(ROOT, 'cdp.js'));

  // 1) SYNC_ROOT_FILES, collectNativePluginEntries & install-manifest.json include the managed docs
  for (const rel of ['README.md', 'CHANGELOG.md', 'LICENSE']) {
    assert.equal(isSafeManagedRelPath(rel), true);
    assert.equal(isProtectedUserPath(rel, PROTECTED_USER_PATHS), false);
    assert.equal(shouldExcludeSyncRelPath(rel), false);
    assert.ok(cdpMod.SYNC_ROOT_FILES.includes(rel), `SYNC_ROOT_FILES must include ${rel}`);
  }
  for (const obs of ['CONTRIBUTORS.md', 'README.en.md', 'THIRD_PARTY_NOTICES.md', 'workbench/app.js']) {
    assert.ok(DEFAULT_OBSOLETE_PATHS.includes(obs), `DEFAULT_OBSOLETE_PATHS must include retired ${obs}`);
    assert.equal(isProtectedUserPath(obs, PROTECTED_USER_PATHS), false);
    assert.equal(fs.existsSync(path.join(ROOT, ...obs.split('/'))), false, `Retired ${obs} must not exist in active repo`);
  }

  const nativeEntries = collectNativePluginEntries();
  for (const rel of ['README.md', 'CHANGELOG.md', 'LICENSE']) {
    assert.ok(
      nativeEntries.some((e) => e.name === `native-plugin/${rel}`),
      `collectNativePluginEntries must include native-plugin/${rel}`
    );
  }

  // 2) installPlugin syncs managed files, purges obsolete paths, and preserves all protected user assets
  const tmpDir = mkTmp('prism-gap2-sync-');
  try {
    const hostCfgDir = path.join(tmpDir, '.gemini', 'config');
    const pluginTarget = path.join(hostCfgDir, 'plugins', 'agy-prism-studio');
    fs.mkdirSync(path.join(pluginTarget, 'wallpapers'), { recursive: true });
    fs.mkdirSync(path.join(pluginTarget, 'backups'), { recursive: true });
    fs.mkdirSync(path.join(pluginTarget, 'workbench'), { recursive: true });
    fs.writeFileSync(path.join(pluginTarget, 'CONTRIBUTORS.md'), '# legacy root contributors\n', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'README.en.md'), '# legacy redirect\n', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'workbench', 'app.js'), '// legacy workbench\n', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'config.json'), '{"palette":"warm","keep":true}\n', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'custom.css'), '/* keep custom */\n', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'wallpapers', 'bg.webp'), 'WP-BYTES', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'backups', 'snap.json'), '{"snap":1}\n', 'utf8');
    fs.writeFileSync(path.join(hostCfgDir, 'agy-prism-studio-thought.json'), '{"secret":"keep"}\n', 'utf8');

    const res = await installPluginMod.installPlugin({
      sourceDir: ROOT,
      targetDir: pluginTarget,
      hostConfigDir: hostCfgDir,
      startDaemon: false,
      syncShortcuts: false,
    });
    assert.equal(res.ok, true);
    for (const rel of ['README.md', 'CHANGELOG.md', 'LICENSE']) {
      const dst = path.join(pluginTarget, ...rel.split('/'));
      assert.equal(fs.existsSync(dst), true, `installPlugin must deploy ${rel}`);
      assert.equal(computeFileSha256(dst), computeFileSha256(path.join(ROOT, ...rel.split('/'))));
    }
    assert.equal(fs.existsSync(path.join(pluginTarget, 'CONTRIBUTORS.md')), false, 'Legacy CONTRIBUTORS.md must be purged');
    assert.equal(fs.existsSync(path.join(pluginTarget, 'README.en.md')), false, 'Legacy README.en.md must be purged');
    assert.equal(fs.existsSync(path.join(pluginTarget, 'workbench', 'app.js')), false, 'Legacy workbench/app.js must be purged');
    assert.equal(fs.readFileSync(path.join(pluginTarget, 'config.json'), 'utf8'), '{"palette":"warm","keep":true}\n');
    assert.equal(fs.readFileSync(path.join(pluginTarget, 'custom.css'), 'utf8'), '/* keep custom */\n');
    assert.equal(fs.readFileSync(path.join(pluginTarget, 'wallpapers', 'bg.webp'), 'utf8'), 'WP-BYTES');
    assert.equal(fs.readFileSync(path.join(pluginTarget, 'backups', 'snap.json'), 'utf8'), '{"snap":1}\n');
    assert.equal(fs.readFileSync(path.join(hostCfgDir, 'agy-prism-studio-thought.json'), 'utf8'), '{"secret":"keep"}\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P0 #1: Node macOS lossless launcher recognizes, upgrades, and removes legacy obsidian-prism bundles', () => {
  const tmpDir = mkTmp('prism-p0-launcher-');
  try {
    const launcherDir = path.join(tmpDir, 'Applications');
    const appPath = path.join(launcherDir, installPluginMod.MACOS_LAUNCHER_APP_NAME);
    const contentsDir = path.join(appPath, 'Contents');
    const resourcesDir = path.join(contentsDir, 'Resources');
    fs.mkdirSync(resourcesDir, { recursive: true });

    // 1) Legacy obsidian-prism launcher bundle (legacy marker + legacy CFBundleIdentifier)
    const legacyMarker = path.join(appPath, installPluginMod.LEGACY_MACOS_LAUNCHER_MARKER_REL);
    const legacyPlist = path.join(contentsDir, 'Info.plist');
    fs.writeFileSync(legacyMarker, JSON.stringify({ managedBy: 'obsidian-prism', version: '1.0.8' }) + '\n', 'utf8');
    fs.writeFileSync(
      legacyPlist,
      '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>io.github.rmvdesi.obsidian-prism.launcher</string></dict></plist>\n',
      'utf8'
    );

    assert.equal(installPluginMod.isManagedMacosLauncherBundle(appPath), true, 'Legacy obsidian-prism launcher must be recognized');

    // Upgrade in-place without throwing; stale .obsidian-prism-launcher must be deleted
    const upgraded = installPluginMod.createMacosLosslessLauncher({
      platformOverride: 'darwin',
      launcherDir,
      stopRoot: tmpDir,
      sourceDir: ROOT,
    });
    assert.equal(upgraded.created, true);
    assert.equal(upgraded.updated, true);
    assert.equal(fs.existsSync(path.join(appPath, installPluginMod.MACOS_LAUNCHER_MARKER_REL)), true);
    assert.equal(fs.existsSync(legacyMarker), false, 'Stale .obsidian-prism-launcher must be removed after upgrade');
    const newPlist = fs.readFileSync(legacyPlist, 'utf8');
    assert.ok(newPlist.includes(installPluginMod.MACOS_LAUNCHER_BUNDLE_ID));
    assert.equal(newPlist.includes('<string>1.0.8</string>'), false, 'CFBundleVersion must use current package version fallback');

    // 2) Legacy bundle identified solely by legacy Info.plist CFBundleIdentifier is cleanly removed by uninstall
    fs.rmSync(appPath, { recursive: true, force: true });
    fs.mkdirSync(contentsDir, { recursive: true });
    fs.writeFileSync(
      legacyPlist,
      '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>io.github.rmvdesi.obsidian-prism.launcher</string></dict></plist>\n',
      'utf8'
    );
    assert.equal(installPluginMod.isManagedMacosLauncherBundle(appPath), true);
    const removed = installPluginMod.removeMacosLosslessLauncher({
      platformOverride: 'darwin',
      launcherDir,
      stopRoot: tmpDir,
    });
    assert.equal(removed.removed, true);
    assert.equal(removed.refused, false);
    assert.equal(fs.existsSync(appPath), false);

    // 3) Unmanaged third-party bundle with same name must still be refused
    fs.mkdirSync(contentsDir, { recursive: true });
    fs.writeFileSync(
      legacyPlist,
      '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.unrelated</string></dict></plist>\n',
      'utf8'
    );
    assert.equal(installPluginMod.isManagedMacosLauncherBundle(appPath), false);
    assert.throws(
      () =>
        installPluginMod.createMacosLosslessLauncher({
          platformOverride: 'darwin',
          launcherDir,
          stopRoot: tmpDir,
          sourceDir: ROOT,
        }),
      /unmanaged app bundle/i
    );
    const refusedRm = installPluginMod.removeMacosLosslessLauncher({
      platformOverride: 'darwin',
      launcherDir,
      stopRoot: tmpDir,
    });
    assert.equal(refusedRm.refused, true);
    assert.equal(refusedRm.reason, 'unmanaged-bundle');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P1 #2/#3/#5: installPlugin migrates legacy obsidian-prism plugin/data/registry, and runtime helpers migrate & honor telemetry env vars', async () => {
  const { migrateLegacyFileIfMissing, migrateLegacyDirIfMissing } = await import('../src/daemon/constants.mjs');
  const { resolveTelemetryDataDir } = await import('../src/daemon/telemetry-cache.mjs');

  const tmpDir = mkTmp('prism-p1-migrate-');
  const prevTel = process.env.AG_PRISM_TELEMETRY_DIR;
  const prevTelAlt = process.env.AGY_PRISM_STUDIO_TELEMETRY_DIR;
  try {
    const geminiDir = path.join(tmpDir, '.gemini');
    const hostCfgDir = path.join(geminiDir, 'config');
    const targetDir = path.join(hostCfgDir, 'plugins', 'agy-prism-studio');
    const legacyPluginDir = path.join(hostCfgDir, 'plugins', 'obsidian-prism');
    const legacySidecarTel = path.join(geminiDir, 'antigravity', 'sidecar_data', 'obsidian-prism', 'telemetry');
    const legacySidecarAddons = path.join(geminiDir, 'antigravity', 'sidecar_data', 'obsidian-prism', 'addons', 'sample-ext');

    fs.mkdirSync(path.join(legacyPluginDir, 'wallpapers'), { recursive: true });
    fs.mkdirSync(path.join(legacyPluginDir, 'backups'), { recursive: true });
    fs.mkdirSync(legacySidecarTel, { recursive: true });
    fs.mkdirSync(legacySidecarAddons, { recursive: true });

    fs.writeFileSync(path.join(legacyPluginDir, 'config.json'), JSON.stringify({ palette: 'warm', language: 'vi' }), 'utf8');
    fs.writeFileSync(path.join(legacyPluginDir, 'custom.css'), '/* legacy css */\n', 'utf8');
    fs.writeFileSync(path.join(legacyPluginDir, 'project-partitions.json'), '{"groups":[]}\n', 'utf8');
    fs.writeFileSync(path.join(legacyPluginDir, 'wallpapers', 'legacy.png'), 'IMG-LEGACY', 'utf8');
    fs.writeFileSync(path.join(legacyPluginDir, 'backups', 'snap1.json'), '{"b":1}', 'utf8');
    fs.writeFileSync(path.join(hostCfgDir, 'obsidian-prism-thought.json'), '{"provider":"openai"}\n', 'utf8');
    fs.writeFileSync(path.join(hostCfgDir, 'obsidian-prism-sidebar.json'), '{"pinned":["a"]}\n', 'utf8');
    fs.writeFileSync(path.join(legacySidecarTel, 'ledger.json'), '{"tokens":42}\n', 'utf8');
    fs.writeFileSync(path.join(legacySidecarAddons, 'manifest.json'), '{"id":"sample-ext","version":"1.0.0"}\n', 'utf8');
    fs.writeFileSync(
      path.join(hostCfgDir, 'config.json'),
      JSON.stringify({
        plugins: { 'obsidian-prism': { enabled: true }, other: { enabled: true } },
        sidecars: { 'obsidian-prism/daemon': { enabled: true }, 'other/daemon': { enabled: true } },
      }),
      'utf8'
    );

    const res = await installPluginMod.installPlugin({
      sourceDir: ROOT,
      targetDir,
      hostConfigDir: hostCfgDir,
      startDaemon: false,
      syncShortcuts: false,
    });
    assert.equal(res.ok, true);
    assert.equal(res.cleanedLegacyPluginDir, true);
    assert.equal(fs.existsSync(legacyPluginDir), false, 'Legacy plugins/obsidian-prism must be removed on upgrade');
    assert.equal(JSON.parse(fs.readFileSync(path.join(targetDir, 'config.json'), 'utf8')).palette, 'warm');
    assert.equal(fs.readFileSync(path.join(targetDir, 'custom.css'), 'utf8'), '/* legacy css */\n');
    assert.equal(fs.readFileSync(path.join(targetDir, 'project-partitions.json'), 'utf8'), '{"groups":[]}\n');
    assert.equal(fs.readFileSync(path.join(targetDir, 'wallpapers', 'legacy.png'), 'utf8'), 'IMG-LEGACY');
    assert.equal(fs.readFileSync(path.join(targetDir, 'backups', 'snap1.json'), 'utf8'), '{"b":1}');
    assert.equal(fs.readFileSync(path.join(hostCfgDir, 'agy-prism-studio-thought.json'), 'utf8'), '{"provider":"openai"}\n');
    assert.equal(fs.readFileSync(path.join(hostCfgDir, 'agy-prism-studio-sidebar.json'), 'utf8'), '{"pinned":["a"]}\n');
    assert.equal(
      fs.readFileSync(path.join(geminiDir, 'antigravity', 'sidecar_data', 'agy-prism-studio', 'telemetry', 'ledger.json'), 'utf8'),
      '{"tokens":42}\n'
    );
    assert.equal(
      fs.readFileSync(
        path.join(geminiDir, 'antigravity', 'sidecar_data', 'agy-prism-studio', 'addons', 'sample-ext', 'manifest.json'),
        'utf8'
      ),
      '{"id":"sample-ext","version":"1.0.0"}\n'
    );

    const hostReg = JSON.parse(fs.readFileSync(path.join(hostCfgDir, 'config.json'), 'utf8'));
    assert.equal(hostReg.plugins['agy-prism-studio'].enabled, true);
    assert.equal('obsidian-prism' in hostReg.plugins, false, 'Legacy plugins["obsidian-prism"] must be removed on enable');
    assert.equal('obsidian-prism/daemon' in hostReg.sidecars, false, 'Legacy sidecars["obsidian-prism/daemon"] must be removed on enable');
    assert.equal(hostReg.plugins.other.enabled, true);

    // Runtime migration helpers (idempotent & symlink-safe)
    const migRoot = path.join(tmpDir, 'mig-helper');
    const migLegFile = path.join(migRoot, 'obsidian-prism-storage-guard-state.json');
    const migNewFile = path.join(migRoot, 'agy-prism-studio-storage-guard-state.json');
    fs.mkdirSync(migRoot, { recursive: true });
    fs.writeFileSync(migLegFile, '{"v":1}', 'utf8');
    assert.equal(migrateLegacyFileIfMissing(migLegFile, migNewFile, migRoot), true);
    assert.equal(fs.readFileSync(migNewFile, 'utf8'), '{"v":1}');
    assert.equal(migrateLegacyFileIfMissing(migLegFile, migNewFile, migRoot), false, 'Second call must be idempotent no-op');

    const migLegDir = path.join(migRoot, 'legacy-dir');
    const migNewDir = path.join(migRoot, 'new-dir');
    fs.mkdirSync(migLegDir, { recursive: true });
    fs.writeFileSync(path.join(migLegDir, 'data.json'), '{"ok":true}', 'utf8');
    assert.equal(migrateLegacyDirIfMissing(migLegDir, migNewDir, migRoot), true);
    assert.equal(fs.readFileSync(path.join(migNewDir, 'data.json'), 'utf8'), '{"ok":true}');

    // resolveTelemetryDataDir honors AG_PRISM_TELEMETRY_DIR and AGY_PRISM_STUDIO_TELEMETRY_DIR and rejects hijacked paths
    const customTel1 = path.join(tmpDir, 'agy-prism-studio', 'telemetry-a');
    const customTel2 = path.join(tmpDir, 'agy-prism-studio', 'telemetry-b');
    process.env.AG_PRISM_TELEMETRY_DIR = customTel1;
    delete process.env.AGY_PRISM_STUDIO_TELEMETRY_DIR;
    const telObj1 = {};
    assert.equal(resolveTelemetryDataDir(telObj1), path.resolve(customTel1));

    delete process.env.AG_PRISM_TELEMETRY_DIR;
    process.env.AGY_PRISM_STUDIO_TELEMETRY_DIR = customTel2;
    const telObj2 = {};
    assert.equal(resolveTelemetryDataDir(telObj2), path.resolve(customTel2));

    process.env.AG_PRISM_TELEMETRY_DIR = path.join(tmpDir, 'evil-unowned');
    delete process.env.AGY_PRISM_STUDIO_TELEMETRY_DIR;
    const telObj3 = {};
    assert.notEqual(resolveTelemetryDataDir(telObj3), path.resolve(path.join(tmpDir, 'evil-unowned')));
  } finally {
    if (prevTel === undefined) delete process.env.AG_PRISM_TELEMETRY_DIR;
    else process.env.AG_PRISM_TELEMETRY_DIR = prevTel;
    if (prevTelAlt === undefined) delete process.env.AGY_PRISM_STUDIO_TELEMETRY_DIR;
    else process.env.AGY_PRISM_STUDIO_TELEMETRY_DIR = prevTelAlt;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('install-manifest rejects malformed non-object stagedFiles entries, marks effort-i18n.js obsolete, and run-in-bg allows Darwin /var system symlink', () => {
  assert.ok(
    DEFAULT_OBSOLETE_PATHS.includes('vendor/effort-slider/effort-i18n.js'),
    'DEFAULT_OBSOLETE_PATHS must include removed vendor/effort-slider/effort-i18n.js'
  );

  const tmpDir = mkTmp('prism-manifest-malformed-');
  try {
    const targetDir = path.join(tmpDir, 'plugin');
    fs.mkdirSync(targetDir, { recursive: true });
    const manifest = buildInstallManifest({
      version: '1.0.10',
      entries: [{ path: 'a.js', scope: 'plugin', data: Buffer.from('// ok\n', 'utf8') }],
    });
    for (const badInput of [[null], ['not-an-object'], [42]]) {
      assert.throws(
        () => applyManifestAtomicUpgrade({ targetDir, stagedFiles: badInput, manifest }),
        /Invalid staged file entry/i,
        `Malformed stagedFiles entry ${JSON.stringify(badInput)} must throw`
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // run-in-bg-recovery: Darwin root-owned /var -> private/var symlink permitted, user symlink rejected
  const { hasSymlinkInChainSync } = require(path.join(ROOT, 'src', 'platform', 'run-in-bg-recovery.cjs'));
  const fakeDarwinFs = {
    lstatSync(p) {
      if (p === '/var') return { isSymbolicLink: () => true, uid: 0 };
      if (p === '/var/folders/user-link') return { isSymbolicLink: () => true, uid: 501 };
      return { isSymbolicLink: () => false, uid: 501 };
    },
    readlinkSync(p) {
      if (p === '/var') return 'private/var';
      return '/tmp/evil';
    },
  };
  assert.equal(
    hasSymlinkInChainSync('/var/folders/safe/app_storage.json', { platform: 'darwin', fsImpl: fakeDarwinFs }),
    false,
    'Root-owned Darwin /var -> private/var symlink must be allowed'
  );
  assert.equal(
    hasSymlinkInChainSync('/var/folders/user-link/app_storage.json', { platform: 'darwin', fsImpl: fakeDarwinFs }),
    true,
    'Non-system symlink inside /var must still be rejected'
  );
});

test('#448 + bab75b5f: same-SHA repair restores mixed files, publishes version last, rejects incomplete sources, and enforces bounded manifest reads', (t) => {
  const root = mkTmp('prism-repair-448-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const src = path.join(root, 'repo');
  const dest = path.join(root, 'dest');
  fs.mkdirSync(src, { recursive: true });
  const files = ['package.json', 'plugin.json', 'ui-runtime.js', 'style.css', 'cdp.js'];
  for (const file of files) fs.writeFileSync(path.join(src, file), file.endsWith('.json') ? '{}' : '/* new */');
  const order = [];
  const sync = () =>
    copyUpdatedRuntimeFromRepo(src, dest, files, {
      verifyRuntime: true,
      onlyIfChanged: true,
      _testHooks: { beforeCommitFile: (file) => order.push(file) },
    });
  assert.equal(sync(), files.length);
  assert.deepEqual(order.slice(-2), ['plugin.json', 'package.json']);
  assert.equal(sync(), 0);
  fs.writeFileSync(path.join(dest, 'ui-runtime.js'), 'old');
  assert.equal(sync(), files.length);
  assert.equal(fs.readFileSync(path.join(dest, 'ui-runtime.js'), 'utf8'), '/* new */');
  fs.unlinkSync(path.join(src, 'style.css'));
  assert.throws(sync, /Incomplete runtime/);

  // Bounded regular-file read rejects symlinked install-manifest.json when requireSafeRead=true
  if (process.platform !== 'win32') {
    const symDir = path.join(root, 'sym-manifest');
    fs.mkdirSync(symDir, { recursive: true });
    const realTarget = path.join(root, 'real-manifest.json');
    fs.writeFileSync(realTarget, '{"schemaVersion":2,"files":[]}', 'utf8');
    fs.symlinkSync(realTarget, path.join(symDir, INSTALL_MANIFEST_FILENAME));
    assert.equal(readInstallManifestFromDir(symDir), null);
    assert.throws(() => readInstallManifestFromDir(symDir, { requireSafeRead: true }), /Invalid bounded file|ELOOP/i);
  }
});
