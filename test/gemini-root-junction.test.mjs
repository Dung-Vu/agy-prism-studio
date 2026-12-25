import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const fsSafe = require(path.join(ROOT, 'src', 'utils', 'fs-safe.cjs'));

import {
  WALLPAPER_CONFIG_FILENAME,
  collectAllowedConfigRoots,
  hasSymlinkInChain,
  resolveTrustedGeminiSubdir,
  resolveWallpaperConfigPath,
  writeConfigFileAtomicSync,
} from '../vendor/wallpaper/wallpaper-service.mjs';

const IS_WIN = process.platform === 'win32';

function makeMockWinFs(links, realDirs) {
  const norm = (p) => path.win32.resolve(String(p || '')).toLowerCase();
  const linkMap = new Map(Object.entries(links).map(([k, v]) => [norm(k), v]));
  const dirSet = new Set(realDirs.map(norm));
  const realpathFn = (p) => {
    const k = norm(p);
    if (linkMap.has(k)) return linkMap.get(k);
    for (const [lk, target] of linkMap.entries()) {
      const prefix = lk.endsWith('\\') ? lk : `${lk}\\`;
      if (k.startsWith(prefix)) {
        const rest = path.win32.resolve(String(p)).slice(lk.length + 1);
        const mapped = path.win32.join(target, rest);
        return linkMap.get(norm(mapped)) || mapped;
      }
    }
    return path.win32.resolve(String(p));
  };
  realpathFn.native = realpathFn;
  return {
    lstatSync(p) {
      const k = norm(p);
      if (linkMap.has(k)) return { isSymbolicLink: () => true, isDirectory: () => false };
      if (dirSet.has(k)) return { isSymbolicLink: () => false, isDirectory: () => true };
      const err = new Error(`ENOENT: ${p}`);
      err.code = 'ENOENT';
      throw err;
    },
    statSync(p) {
      const k = norm(p);
      if (linkMap.has(k)) {
        const t = linkMap.get(k);
        return { isSymbolicLink: () => false, isDirectory: () => dirSet.has(norm(t)) };
      }
      if (dirSet.has(k)) return { isSymbolicLink: () => false, isDirectory: () => true };
      const err = new Error(`ENOENT: ${p}`);
      err.code = 'ENOENT';
      throw err;
    },
    realpathSync: realpathFn,
  };
}

test('#505/#509 fs-safe resolveTrustedWindowsGeminiRootJunction supports parent ~/.gemini junction while rejecting untrusted targets', () => {
  const home = 'C:\\Users\\alice';
  const geminiLink = 'C:\\Users\\alice\\.gemini';
  const realGemini = 'D:\\GeminiData';
  const mockFs = makeMockWinFs(
    {
      [geminiLink]: realGemini,
      'C:\\Users\\alice\\.gemini\\evil-sub': 'D:\\Other',
    },
    [
      realGemini,
      'D:\\GeminiData\\config',
      'D:\\GeminiData\\antigravity',
      'C:\\Users\\alice\\.gemini\\config',
      'C:\\Users\\alice\\.gemini\\antigravity',
    ],
  );

  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction(geminiLink, { platform: 'win32', fsImpl: mockFs, homeDir: home }),
    realGemini,
  );
  assert.equal(
    fsSafe.isTrustedWindowsGeminiRootJunction(geminiLink, { platform: 'win32', fsImpl: mockFs, homeDir: home }),
    true,
  );
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction('C:\\Users\\alice\\.gemini\\config', { platform: 'win32', fsImpl: mockFs, homeDir: home }),
    'D:\\GeminiData\\config',
  );
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction('C:\\Users\\alice\\.gemini\\antigravity-cli', { platform: 'win32', fsImpl: mockFs, homeDir: home }),
    'D:\\GeminiData\\antigravity-cli',
  );
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction('C:\\Users\\alice\\.gemini\\evil-sub', { platform: 'win32', fsImpl: mockFs, homeDir: home }),
    null,
  );
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction(geminiLink, { platform: 'darwin', fsImpl: mockFs, homeDir: home }),
    null,
  );

  // Extended \\?\ prefix normalization from realpathSync.native
  const extFs = makeMockWinFs({ [geminiLink]: '\\\\?\\D:\\GeminiData' }, ['D:\\GeminiData', '\\\\?\\D:\\GeminiData']);
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction(geminiLink, { platform: 'win32', fsImpl: extFs, homeDir: home }),
    'D:\\GeminiData',
  );

  // System directory and UNC targets stay strictly rejected
  const badSysFs = makeMockWinFs({ [geminiLink]: 'C:\\Windows\\System32' }, ['C:\\Windows\\System32']);
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction(geminiLink, { platform: 'win32', fsImpl: badSysFs, homeDir: home }),
    null,
  );
  const badUncFs = makeMockWinFs({ [geminiLink]: '\\\\evil-server\\share\\.gemini' }, ['\\\\evil-server\\share\\.gemini']);
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction(geminiLink, { platform: 'win32', fsImpl: badUncFs, homeDir: home }),
    null,
  );
  const mixedBadFs = makeMockWinFs(
    {
      [geminiLink]: realGemini,
      'C:\\Users\\alice\\.gemini\\config': 'C:\\Windows\\Temp',
    },
    [realGemini, 'C:\\Windows\\Temp'],
  );
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction('C:\\Users\\alice\\.gemini\\config', { platform: 'win32', fsImpl: mixedBadFs, homeDir: home }),
    null,
  );
});

test('#531 Windows C# CdpClient.cs and setup Program.cs allow trusted ~/.gemini (+ config/plugins) NTFS junctions while blocking unsafe targets', () => {
  const cdpCs = fs.readFileSync(path.join(ROOT, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  const setupCs = fs.readFileSync(path.join(ROOT, 'installer', 'setup', 'Program.cs'), 'utf8');

  assert.ok(cdpCs.includes('TryResolveTrustedGeminiJunctionTarget'), 'CdpClient.cs must define TryResolveTrustedGeminiJunctionTarget');
  assert.ok(cdpCs.includes('IsTrustedGeminiRootJunction'), 'CdpClient.cs must define IsTrustedGeminiRootJunction');
  assert.ok(cdpCs.includes('GetFinalPathNameByHandleW'), 'CdpClient.cs must resolve NTFS junction targets via GetFinalPathNameByHandleW');
  assert.ok(cdpCs.includes('Path.Combine(geminiRoot, "config", "plugins")'), 'CdpClient.cs must include ~/.gemini/config/plugins in trusted junction allowlist');
  assert.ok(cdpCs.includes('!(tag == IO_REPARSE_TAG_MOUNT_POINT && IsTrustedGeminiRootJunction(walk))'), 'HasUnsafeReparsePointInChain must allow trusted mount-point junctions only');
  assert.ok(cdpCs.includes('\\\\?\\UNC\\'), 'CdpClient.cs must reject UNC junction targets');
  assert.ok(
    setupCs.includes('IsReparsePoint(cur, out tag)') && setupCs.includes('!(tag == 0xA0000003u && CdpHelper.IsTrustedGeminiRootJunction(cur))'),
    'setup/Program.cs AssertNoReparsePointChain must allow trusted NTFS mount-point junctions only'
  );
});

test('#505/#509 wallpaper-service exposes junction-aware root/subdir helpers on all platforms', () => {
  const fakeHome = path.join(os.tmpdir(), 'prism-junc-nonwin-probe');
  assert.equal(
    resolveTrustedGeminiSubdir('config', fakeHome),
    path.join(path.resolve(fakeHome), '.gemini', 'config'),
  );
  const roots = collectAllowedConfigRoots(fakeHome);
  assert.ok(Array.isArray(roots.allRoots) && roots.allRoots.length > 0);
  assert.ok(Array.isArray(roots.realRoots) && roots.realRoots.length > 0);
  assert.equal(typeof hasSymlinkInChain, 'function');
  assert.equal(typeof resolveWallpaperConfigPath, 'function');
});

test('#505/#509 Windows live NTFS Junction at parent ~/.gemini works across fs-safe and wallpaper-service', { skip: !IS_WIN }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-gemini-junc-'));
  const origUserProfile = process.env.USERPROFILE;
  const origHome = process.env.HOME;
  const origCfgEnv = process.env.PRISM_WALLPAPER_CONFIG_PATH;
  try {
    const fakeHome = path.join(tmp, 'home');
    const realGemini = path.join(tmp, 'real-gemini');
    const realConfig = path.join(realGemini, 'config');
    fs.mkdirSync(fakeHome, { recursive: true });
    fs.mkdirSync(realConfig, { recursive: true });

    const junctionGemini = path.join(fakeHome, '.gemini');
    fs.symlinkSync(realGemini, junctionGemini, 'junction');

    process.env.USERPROFILE = fakeHome;
    process.env.HOME = fakeHome;
    delete process.env.PRISM_WALLPAPER_CONFIG_PATH;

    assert.equal(
      resolveTrustedGeminiSubdir('config', fakeHome).toLowerCase(),
      fs.realpathSync.native(realConfig).toLowerCase(),
    );
    assert.equal(
      resolveTrustedGeminiSubdir('antigravity-cli', fakeHome).toLowerCase(),
      path.join(fs.realpathSync.native(realGemini), 'antigravity-cli').toLowerCase(),
    );

    const roots = collectAllowedConfigRoots(fakeHome);
    assert.ok(roots.realRoots.some((r) => r.toLowerCase() === fs.realpathSync.native(realGemini).toLowerCase()));
    const defaultCfgPath = resolveWallpaperConfigPath();
    assert.equal(
      defaultCfgPath.toLowerCase(),
      path.join(fs.realpathSync.native(realConfig), WALLPAPER_CONFIG_FILENAME).toLowerCase(),
    );

    const viaJunctionCfg = path.join(junctionGemini, 'config', WALLPAPER_CONFIG_FILENAME);
    process.env.PRISM_WALLPAPER_CONFIG_PATH = viaJunctionCfg;
    assert.equal(resolveWallpaperConfigPath().toLowerCase(), defaultCfgPath.toLowerCase());
    delete process.env.PRISM_WALLPAPER_CONFIG_PATH;
    assert.equal(resolveWallpaperConfigPath({ configPath: viaJunctionCfg }).toLowerCase(), defaultCfgPath.toLowerCase());

    writeConfigFileAtomicSync(viaJunctionCfg, { enabled: true, opacity: 0.4 });
    assert.equal(fs.existsSync(path.join(realConfig, WALLPAPER_CONFIG_FILENAME)), true);

    const evilOutside = path.join(tmp, 'evil-outside');
    fs.mkdirSync(evilOutside, { recursive: true });
    const evilLink = path.join(realConfig, 'evil-link');
    fs.symlinkSync(evilOutside, evilLink, 'junction');
    assert.equal(hasSymlinkInChain(path.join(evilLink, WALLPAPER_CONFIG_FILENAME), realGemini), true);
    assert.throws(
      () => writeConfigFileAtomicSync(path.join(junctionGemini, 'config', 'evil-link', WALLPAPER_CONFIG_FILENAME), { enabled: false }),
      /Refusing symbolic link/i,
    );

    process.env.PRISM_WALLPAPER_CONFIG_PATH = path.join(junctionGemini, 'config', 'evil-link', WALLPAPER_CONFIG_FILENAME);
    assert.equal(resolveWallpaperConfigPath().toLowerCase(), defaultCfgPath.toLowerCase());
    delete process.env.PRISM_WALLPAPER_CONFIG_PATH;

    assert.doesNotThrow(() => fsSafe.writeFileAtomicNoSymlinkSync(path.join(junctionGemini, 'config', 'ok.json'), '{"ok":true}', { mkdir: true }));
    assert.doesNotThrow(() => fsSafe.assertSafeRegularFileSync(path.join(junctionGemini, 'config', 'ok.json')));
  } finally {
    if (origUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = origUserProfile;
    if (origHome === undefined) delete process.env.HOME; else process.env.HOME = origHome;
    if (origCfgEnv === undefined) delete process.env.PRISM_WALLPAPER_CONFIG_PATH; else process.env.PRISM_WALLPAPER_CONFIG_PATH = origCfgEnv;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
