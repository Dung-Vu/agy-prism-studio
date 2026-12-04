// Windows shortcut relocated Desktop (User Shell Folders) read-only reg.exe dual-encoding parser & process cache tests
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const winLnk = require(path.join(ROOT_DIR, 'src', 'platform', 'win-lnk.cjs'));
const shortcutGuard = require(path.join(ROOT_DIR, 'src', 'platform', 'shortcut-guard.cjs'));

const LNK_CLSID = Buffer.from([
  0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
  0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46,
]);

// GB18030 (CP936) encoded bytes for a legacy 2-char non-ASCII desktop folder name (decodes to \u684c\u9762)
const GB18030_ZHUOMIAN = Buffer.from([0xd7, 0xc0, 0xc3, 0xe6]);
const GB18030_DESKTOP_LABEL = '\u684c\u9762';
const DUAL_UTF8_COLLISION_PATH = 'D:\\\u4e2d\u6587';

function buildRegStdoutBuffer(key, valueName, valueType, valueBytes) {
  const header = Buffer.from(`\r\n${key}\r\n    ${valueName}    ${valueType}    `, 'ascii');
  const tail = Buffer.from('\r\n\r\n', 'ascii');
  const valBuf = Buffer.isBuffer(valueBytes) ? valueBytes : Buffer.from(String(valueBytes), 'utf8');
  return Buffer.concat([header, valBuf, tail]);
}

function buildSyntheticAntigravityLnk(targetPath, argsStr = '') {
  const encodeUni = (str) => {
    const s = String(str || '');
    const hdr = Buffer.alloc(2);
    hdr.writeUInt16LE(s.length, 0);
    return Buffer.concat([hdr, Buffer.from(s, 'utf16le')]);
  };
  const volId = Buffer.alloc(17);
  volId.writeUInt32LE(17, 0);
  volId.writeUInt32LE(3, 4);
  volId.writeUInt32LE(0x12345678, 8);
  volId.writeUInt32LE(16, 12);
  const baseAnsi = Buffer.concat([Buffer.from(targetPath, 'latin1'), Buffer.from([0])]);
  const sufAnsi = Buffer.from([0]);
  const baseUni = Buffer.concat([Buffer.from(targetPath, 'utf16le'), Buffer.from([0, 0])]);
  const sufUni = Buffer.from([0, 0]);
  const hdrSz = 0x24;
  const volOff = hdrSz;
  const baseAnsiOff = volOff + volId.length;
  const sufAnsiOff = baseAnsiOff + baseAnsi.length;
  const baseUniOff = sufAnsiOff + sufAnsi.length;
  const sufUniOff = baseUniOff + baseUni.length;
  const totalLi = sufUniOff + sufUni.length;
  const liHdr = Buffer.alloc(hdrSz);
  liHdr.writeUInt32LE(totalLi, 0);
  liHdr.writeUInt32LE(hdrSz, 4);
  liHdr.writeUInt32LE(0x01, 8);
  liHdr.writeUInt32LE(volOff, 12);
  liHdr.writeUInt32LE(baseAnsiOff, 16);
  liHdr.writeUInt32LE(0, 20);
  liHdr.writeUInt32LE(sufAnsiOff, 24);
  liHdr.writeUInt32LE(baseUniOff, 28);
  liHdr.writeUInt32LE(sufUniOff, 32);
  const linkInfo = Buffer.concat([liHdr, volId, baseAnsi, sufAnsi, baseUni, sufUni]);

  let flags = 0x80 | 0x02;
  const parts = [linkInfo];
  if (argsStr) {
    flags |= 0x20;
    parts.push(encodeUni(argsStr));
  }
  parts.push(Buffer.alloc(4)); // ExtraData TerminalBlock

  const header = Buffer.alloc(76);
  header.writeUInt32LE(0x4c, 0);
  LNK_CLSID.copy(header, 4);
  header.writeUInt32LE(flags >>> 0, 20);
  return Buffer.concat([header, ...parts]);
}

test('win-lnk reg.exe parser: supports REG_EXPAND_SZ/REG_SZ, GB18030 fallback decoding, UTF-8/GB18030 collision disambiguation & unresolved env filtering', () => {
  const env = { USERPROFILE: 'C:\\Users\\Alice', PUBLIC: 'C:\\Users\\Public' };

  // 1) ASCII REG_EXPAND_SZ expansion
  const asciiBuf = buildRegStdoutBuffer(
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
    'Desktop',
    'REG_EXPAND_SZ',
    Buffer.from('%USERPROFILE%\\Desktop', 'ascii')
  );
  assert.equal(winLnk.decodeRegQueryPath(asciiBuf, 'Desktop', env), 'C:\\Users\\Alice\\Desktop');

  // 2) CP936 GB18030 raw bytes (strict UTF-8 fails, auto-falls back to TextDecoder('gb18030'))
  const gbDesktopBuf = buildRegStdoutBuffer(
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
    'Desktop',
    'REG_EXPAND_SZ',
    Buffer.concat([Buffer.from('D:\\', 'ascii'), GB18030_ZHUOMIAN])
  );
  assert.equal(winLnk.decodeRegQueryPath(gbDesktopBuf, 'Desktop', env), `D:\\${GB18030_DESKTOP_LABEL}`);

  // 3) GB18030 path combined with env var expansion: %USERPROFILE%\<gb18030>
  const gbEnvBuf = buildRegStdoutBuffer(
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
    'Desktop',
    'REG_EXPAND_SZ',
    Buffer.concat([Buffer.from('%USERPROFILE%\\', 'ascii'), GB18030_ZHUOMIAN])
  );
  assert.equal(winLnk.decodeRegQueryPath(gbEnvBuf, 'Desktop', env), `C:\\Users\\Alice\\${GB18030_DESKTOP_LABEL}`);

  // 4) UTF-8 (CP65001) Vietnamese Unicode path + space + REG_SZ
  const utf8Buf = buildRegStdoutBuffer(
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
    'Desktop',
    'REG_SZ',
    Buffer.from('E:\\Màn hình\\Thư mục Antigravity', 'utf8')
  );
  assert.equal(winLnk.decodeRegQueryPath(utf8Buf, 'Desktop', env), 'E:\\Màn hình\\Thư mục Antigravity');

  // 5) UTF-8 and GB18030 dual-valid byte collision disambiguated via existsSync
  const dualValidBytes = Buffer.from(DUAL_UTF8_COLLISION_PATH, 'utf8');
  const dualBuf = buildRegStdoutBuffer(
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
    'Desktop',
    'REG_SZ',
    dualValidBytes
  );
  const gbDecodedCollision = new TextDecoder('gb18030').decode(dualValidBytes);
  assert.notEqual(gbDecodedCollision, DUAL_UTF8_COLLISION_PATH);
  assert.equal(
    winLnk.decodeRegQueryPath(dualBuf, 'Desktop', env, (p) => p === gbDecodedCollision),
    gbDecodedCollision,
    'When GB18030 path exists on disk and UTF-8 candidate does not, must pick GB18030 candidate'
  );
  assert.equal(
    winLnk.decodeRegQueryPath(dualBuf, 'Desktop', env, (p) => p === DUAL_UTF8_COLLISION_PATH),
    DUAL_UTF8_COLLISION_PATH,
    'When UTF-8 path exists on disk, must pick UTF-8 candidate'
  );

  // 6) Undefined env vars are excluded from scan list
  const unresolvedBuf = buildRegStdoutBuffer(
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
    'Desktop',
    'REG_EXPAND_SZ',
    Buffer.from('%UNKNOWN_CUSTOM_ROOT%\\Desktop', 'ascii')
  );
  assert.equal(winLnk.decodeRegQueryPath(unresolvedBuf, 'Desktop', env), '');
});

test('win-lnk async reg.exe discovers relocated Desktop (GB18030), Symbol.for cache hits with 0 duplicate spawns & in-flight dedup', async (t) => {
  t.after(() => winLnk._setWindowsRegExecForTest(null));
  winLnk._resetWindowsShellDesktopCacheForTest();

  const calls = [];
  const mockExecFile = (file, args, options, cb) => {
    calls.push({ file, args, options });
    setTimeout(() => {
      const valueName = args[3];
      if (valueName === 'Desktop') {
        cb(
          null,
          buildRegStdoutBuffer(
            'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
            'Desktop',
            'REG_EXPAND_SZ',
            Buffer.concat([Buffer.from('D:\\', 'ascii'), GB18030_ZHUOMIAN])
          ),
          Buffer.alloc(0)
        );
        return;
      }
      if (valueName === 'Common Desktop') {
        cb(
          null,
          buildRegStdoutBuffer(
            'HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
            'Common Desktop',
            'REG_EXPAND_SZ',
            Buffer.from('E:\\SharedDesktop', 'ascii')
          ),
          Buffer.alloc(0)
        );
        return;
      }
      cb(new Error('unexpected reg value'));
    }, 10);
  };

  const mockEnv = {
    USERPROFILE: 'C:\\Users\\Alice',
    APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming',
    PUBLIC: 'C:\\Users\\Public',
    ProgramData: 'C:\\ProgramData',
  };

  // Fire 3 concurrent async queries with process cache enabled: must share in-flight promise (only 1 round / 2 spawns)
  const [dirs1, dirs2, dirs3] = await Promise.all([
    winLnk.getDefaultWindowsShortcutDirsAsync(mockEnv, { execFile: mockExecFile, platform: 'win32', useCache: true }),
    winLnk.getDefaultWindowsShortcutDirsAsync(mockEnv, { execFile: mockExecFile, platform: 'win32', useCache: true }),
    winLnk.getDefaultWindowsShortcutDirsAsync(mockEnv, { execFile: mockExecFile, platform: 'win32', useCache: true }),
  ]);

  assert.equal(calls.length, 2, 'Concurrent async calls must share inflight lookup (only 2 reg.exe queries total)');
  for (const c of calls) {
    assert.equal(c.file, 'reg.exe');
    assert.equal(c.args[0], 'query');
    assert.equal(c.args[2], '/v');
    assert.equal(c.options.windowsHide, true);
    assert.equal(c.options.encoding, 'buffer');
    assert.ok(c.options.timeout > 0 && c.options.timeout <= 2000);
  }
  assert.deepEqual(dirs1, dirs2);
  assert.deepEqual(dirs2, dirs3);
  assert.equal(dirs1[0], `D:\\${GB18030_DESKTOP_LABEL}`, 'Relocated GB18030 Desktop directory must appear first');
  assert.ok(dirs1.includes('E:\\SharedDesktop'), 'Relocated Common Desktop must be included');
  assert.ok(dirs1.includes('C:\\Users\\Alice\\Desktop'), 'Default %USERPROFILE%\\Desktop fallback must remain included');

  // Subsequent async & sync lookups hit Symbol.for process cache with 0 duplicate spawns
  let syncCalls = 0;
  const mockExecFileSync = () => {
    syncCalls += 1;
    throw new Error('sync reg.exe must not be invoked on cache hit');
  };
  const dirsCachedAsync = await winLnk.getDefaultWindowsShortcutDirsAsync(mockEnv, {
    execFile: mockExecFile,
    platform: 'win32',
    useCache: true,
  });
  const dirsCachedSync = winLnk.getDefaultWindowsShortcutDirs(mockEnv, {
    execFileSync: mockExecFileSync,
    platform: 'win32',
    useCache: true,
  });
  assert.equal(calls.length, 2, 'Async cache hit must trigger 0 extra reg.exe spawns');
  assert.equal(syncCalls, 0, 'Sync cache hit must trigger 0 reg.exe spawns');
  assert.deepEqual(dirsCachedAsync, dirs1);
  assert.deepEqual(dirsCachedSync, dirs1);
});

test('win-lnk env & platform isolation: custom mock env !== process.env and non-win32 skip reg.exe; errors degrade gracefully', async (t) => {
  t.after(() => winLnk._setWindowsRegExecForTest(null));

  let asyncCalls = 0;
  let syncCalls = 0;
  winLnk._setWindowsRegExecForTest({
    platform: 'win32',
    execFile: (...args) => {
      asyncCalls += 1;
      args[3](new Error('should not be called'));
    },
    execFileSync: () => {
      syncCalls += 1;
      throw new Error('should not be called');
    },
  });

  // 1) Custom mock env !== process.env must skip reg.exe so unit tests stay isolated
  const customEnv = {
    USERPROFILE: 'C:\\Users\\MockOnly',
    APPDATA: 'C:\\Users\\MockOnly\\AppData\\Roaming',
    PUBLIC: 'C:\\Users\\Public',
    ProgramData: 'C:\\ProgramData',
  };
  const syncCustom = winLnk.getDefaultWindowsShortcutDirs(customEnv);
  const asyncCustom = await winLnk.getDefaultWindowsShortcutDirsAsync(customEnv);
  assert.equal(syncCalls, 0, 'Custom env sync call must skip reg.exe');
  assert.equal(asyncCalls, 0, 'Custom env async call must skip reg.exe');
  assert.ok(syncCustom.includes('C:\\Users\\MockOnly\\Desktop'));
  assert.deepEqual(asyncCustom, syncCustom);

  // 2) Non-win32 platforms (even when env === process.env) must skip reg.exe
  winLnk._setWindowsRegExecForTest({
    platform: 'darwin',
    execFile: (...args) => {
      asyncCalls += 1;
      args[3](new Error('should not run on darwin'));
    },
    execFileSync: () => {
      syncCalls += 1;
      throw new Error('should not run on darwin');
    },
  });
  winLnk.getDefaultWindowsShortcutDirs(process.env);
  await winLnk.getDefaultWindowsShortcutDirsAsync(process.env);
  assert.equal(syncCalls, 0, 'Non-win32 sync call must skip reg.exe');
  assert.equal(asyncCalls, 0, 'Non-win32 async call must skip reg.exe');

  // 3) reg.exe errors or timeouts degrade gracefully to default dirs without throwing
  const failingDirs = await winLnk.getDefaultWindowsShortcutDirsAsync(customEnv, {
    platform: 'win32',
    execFile: (_file, _args, _opts, cb) => cb(Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' })),
  });
  assert.ok(failingDirs.includes('C:\\Users\\MockOnly\\Desktop'));
});

test('win-lnk E2E: ensureAntigravityShortcutsCdpFlagAsync and restore patch relocated Vietnamese Unicode Desktop .lnk and reuse cache', async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-relocated-desk-'));
  t.after(() => {
    winLnk._setWindowsRegExecForTest(null);
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  const pluginDir = path.join(tmpRoot, 'plugin');
  const relocatedDesktop = path.join(tmpRoot, 'Màn hình nền');
  const fakeProfile = path.join(tmpRoot, 'fake-profile');
  const fakeAppData = path.join(fakeProfile, 'AppData', 'Roaming');
  const fakePublic = path.join(tmpRoot, 'fake-public');
  const fakeProgramData = path.join(tmpRoot, 'fake-programdata');
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.mkdirSync(relocatedDesktop, { recursive: true });
  fs.mkdirSync(fakeAppData, { recursive: true });
  fs.mkdirSync(fakePublic, { recursive: true });
  fs.mkdirSync(fakeProgramData, { recursive: true });

  const lnkPath = path.join(relocatedDesktop, 'Antigravity.lnk');
  const targetExe = 'C:\\Users\\Alice\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe';
  fs.writeFileSync(lnkPath, buildSyntheticAntigravityLnk(targetExe, ''));

  // Encode relocated Vietnamese Unicode path as UTF-8 bytes for reg.exe stdout simulation
  const desktopValueBytes = Buffer.from(relocatedDesktop, 'utf8');

  let asyncRegSpawns = 0;
  let syncRegSpawns = 0;
  winLnk._setWindowsRegExecForTest({
    platform: 'win32',
    // Isolate default scan bases to sandbox temp dir; never touch real host shortcuts
    defaultEnv: {
      USERPROFILE: fakeProfile,
      APPDATA: fakeAppData,
      PUBLIC: fakePublic,
      ProgramData: fakeProgramData,
    },
    execFile: (file, args, options, cb) => {
      asyncRegSpawns += 1;
      assert.equal(file, 'reg.exe');
      assert.equal(options.windowsHide, true);
      assert.equal(options.encoding, 'buffer');
      if (args[3] === 'Desktop') {
        cb(
          null,
          buildRegStdoutBuffer(
            'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
            'Desktop',
            'REG_EXPAND_SZ',
            desktopValueBytes
          ),
          Buffer.alloc(0)
        );
        return;
      }
      cb(new Error('HKLM Common Desktop absent'));
    },
    execFileSync: () => {
      syncRegSpawns += 1;
      throw new Error('sync reg.exe must not run once async cache is populated');
    },
  });

  // 1) First async pass (no searchDirs, matching resident daemon behavior)
  const firstRes = await shortcutGuard.ensureAntigravityShortcutsCdpFlagAsync({
    pluginDir,
    platformOverride: 'win32',
  });
  assert.equal(firstRes.supported, true);
  assert.equal(asyncRegSpawns, 2, 'First async scan queries HKCU Desktop and HKLM Common Desktop once');
  assert.equal(
    firstRes.patched.some((p) => path.resolve(p).toLowerCase() === path.resolve(lnkPath).toLowerCase()),
    true,
    `Expected relocated Desktop shortcut to be patched; got patched=${JSON.stringify(firstRes.patched)}`
  );
  assert.equal(winLnk.readWindowsLnkFileSync(lnkPath).arguments, '--remote-debugging-port=0');

  // 2) Second async pass: cache hit, 0 extra spawns, shortcut reported as alreadySet
  const secondRes = await shortcutGuard.ensureAntigravityShortcutsCdpFlagAsync({
    pluginDir,
    platformOverride: 'win32',
  });
  assert.equal(asyncRegSpawns, 2, 'Second async scan must hit Symbol.for cache with 0 extra spawns');
  assert.equal(
    secondRes.alreadySet.some((p) => path.resolve(p).toLowerCase() === path.resolve(lnkPath).toLowerCase()),
    true,
    'Second scan must report relocated Desktop shortcut in alreadySet'
  );

  // 3) Uninstall restore: reuses shared cache (0 sync reg.exe spawns) and restores relocated Desktop shortcut
  const restoreRes = shortcutGuard.restoreAntigravityShortcutsCdpFlag({
    pluginDir,
    platformOverride: 'win32',
  });
  assert.equal(syncRegSpawns, 0, 'Restore must reuse populated process-level cache with 0 sync reg.exe spawns');
  assert.equal(
    restoreRes.restored.some((p) => path.resolve(p).toLowerCase() === path.resolve(lnkPath).toLowerCase()),
    true,
    'Restore must strip CDP flag from relocated Desktop shortcut'
  );
  assert.equal(winLnk.readWindowsLnkFileSync(lnkPath).arguments, '');
});

test('win-lnk security & hygiene contract: 0 AV-sensitive script patterns, UTF-8 no BOM + LF, <=800 lines / <=40KB module cap', () => {
  const filePath = path.join(ROOT_DIR, 'src', 'platform', 'win-lnk.cjs');
  const buf = fs.readFileSync(filePath);
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  assert.equal(hasBom, false, 'src/platform/win-lnk.cjs must have 0 UTF-8 BOM');
  const src = buf.toString('utf8');
  assert.equal(src.includes('\r\n'), false, 'src/platform/win-lnk.cjs must use LF (0 CRLF)');
  const lines = src.split('\n').length;
  assert.ok(lines <= 800, `src/platform/win-lnk.cjs lines=${lines} must stay <= 800`);
  assert.ok(buf.length <= 40960, `src/platform/win-lnk.cjs bytes=${buf.length} must stay <= 40960`);

  const forbidden = [
    new RegExp('power' + 'shell', 'i'),
    new RegExp('\\bpw' + 'sh\\b', 'i'),
    new RegExp('WScript\\.' + 'Shell', 'i'),
    new RegExp('\\bAdd-' + 'Type\\b', 'i'),
    new RegExp('Win32_' + 'Process', 'i'),
    new RegExp('Get-' + 'CimInstance', 'i'),
    new RegExp('Get-' + 'WmiObject', 'i'),
    new RegExp('\\bwm' + 'ic\\b', 'i'),
  ];
  for (const re of forbidden) {
    assert.equal(re.test(src), false, `src/platform/win-lnk.cjs must not match forbidden pattern ${re}`);
  }
});
