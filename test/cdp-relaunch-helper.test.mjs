import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const cdp = require(path.join(ROOT_DIR, 'cdp.js'));
const processProbe = require(path.join(ROOT_DIR, 'src', 'platform', 'process-probe.cjs'));

const LNK_CLSID = Buffer.from([
  0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
  0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46,
]);

function mkTempDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function encodeCountedString(str, isUnicode) {
  const s = String(str || '');
  const header = Buffer.alloc(2);
  if (isUnicode) {
    header.writeUInt16LE(s.length, 0);
    return Buffer.concat([header, Buffer.from(s, 'utf16le')]);
  }
  const payload = Buffer.from(s, 'latin1');
  header.writeUInt16LE(payload.length, 0);
  return Buffer.concat([header, payload]);
}

function buildLinkInfoLocal(localBasePath, suffix = '', useUnicode = true) {
  const volId = Buffer.alloc(17);
  volId.writeUInt32LE(17, 0);
  volId.writeUInt32LE(3, 4);
  volId.writeUInt32LE(0x12345678, 8);
  volId.writeUInt32LE(16, 12);
  volId[16] = 0;

  const baseAnsi = Buffer.concat([Buffer.from(localBasePath, 'latin1'), Buffer.from([0])]);
  const suffixAnsi = Buffer.concat([Buffer.from(suffix, 'latin1'), Buffer.from([0])]);
  const headerSize = useUnicode ? 0x24 : 0x1c;
  const volOff = headerSize;
  const baseAnsiOff = volOff + volId.length;
  const suffixAnsiOff = baseAnsiOff + baseAnsi.length;

  const chunks = [volId, baseAnsi, suffixAnsi];
  let baseUniOff = 0;
  let suffixUniOff = 0;
  if (useUnicode) {
    const baseUni = Buffer.concat([Buffer.from(localBasePath, 'utf16le'), Buffer.from([0, 0])]);
    const suffixUni = Buffer.concat([Buffer.from(suffix, 'utf16le'), Buffer.from([0, 0])]);
    baseUniOff = suffixAnsiOff + suffixAnsi.length;
    suffixUniOff = baseUniOff + baseUni.length;
    chunks.push(baseUni, suffixUni);
  }
  const totalSize = headerSize + chunks.reduce((a, b) => a + b.length, 0);
  const hdr = Buffer.alloc(headerSize);
  hdr.writeUInt32LE(totalSize, 0);
  hdr.writeUInt32LE(headerSize, 4);
  hdr.writeUInt32LE(0x01, 8); // VolumeIDAndLocalBasePath
  hdr.writeUInt32LE(volOff, 12);
  hdr.writeUInt32LE(baseAnsiOff, 16);
  hdr.writeUInt32LE(0, 20);
  hdr.writeUInt32LE(suffixAnsiOff, 24);
  if (useUnicode) {
    hdr.writeUInt32LE(baseUniOff, 28);
    hdr.writeUInt32LE(suffixUniOff, 32);
  }
  return Buffer.concat([hdr, ...chunks]);
}

function buildSyntheticLnk(opts = {}) {
  const isUnicode = opts.isUnicode !== false;
  let flags = 0;
  const parts = [];

  const header = Buffer.alloc(76);
  header.writeUInt32LE(0x4c, 0);
  LNK_CLSID.copy(header, 4);
  // Write non-zero ShowCommand / HotKey / FileSize bytes to verify lossless preservation
  header.writeUInt32LE(0x00000020, 24);
  header.writeUInt32LE(0x00abcdef, 52);
  header.writeUInt32LE(0x00000001, 60);
  header.writeUInt16LE(0x0041, 64);

  if (opts.idListPayload) {
    flags |= 0x01;
    const sz = Buffer.alloc(2);
    sz.writeUInt16LE(opts.idListPayload.length, 0);
    parts.push(sz, opts.idListPayload);
  }
  if (opts.localBasePath) {
    flags |= 0x02;
    parts.push(buildLinkInfoLocal(opts.localBasePath, opts.commonSuffix || '', opts.linkInfoUnicode !== false));
  }
  if (opts.name) {
    flags |= 0x04;
    parts.push(encodeCountedString(opts.name, isUnicode));
  }
  if (opts.relativePath) {
    flags |= 0x08;
    parts.push(encodeCountedString(opts.relativePath, isUnicode));
  }
  if (opts.workingDir) {
    flags |= 0x10;
    parts.push(encodeCountedString(opts.workingDir, isUnicode));
  }
  if (opts.arguments) {
    flags |= 0x20;
    parts.push(encodeCountedString(opts.arguments, isUnicode));
  }
  if (opts.iconLocation) {
    flags |= 0x40;
    parts.push(encodeCountedString(opts.iconLocation, isUnicode));
  }
  if (isUnicode) {
    flags |= 0x80;
  }

  if (opts.extraData) {
    parts.push(opts.extraData);
  } else {
    // Custom unknown ExtraData block + TerminalBlock(0x00000000)
    const customBlock = Buffer.alloc(24);
    customBlock.writeUInt32LE(24, 0);
    customBlock.writeUInt32LE(0xa0000009, 4);
    Buffer.from('PRISM_EXTRA_OK!').copy(customBlock, 8);
    const term = Buffer.alloc(4);
    parts.push(customBlock, term);
  }

  header.writeUInt32LE(flags >>> 0, 20);
  return Buffer.concat([header, ...parts]);
}

function encodeWsTextFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

async function createMockBrowserCdpServer(opts = {}) {
  const sockets = new Set();
  const receivedMethods = [];
  const browserPath = '/devtools/browser/test-antigravity-id';
  const server = http.createServer((req, res) => {
    const port = server.address().port;
    if (req.url === '/json/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          Browser: opts.browser || 'Antigravity/2.35.0 Electron/34.0',
          'User-Agent': opts.userAgent || 'Mozilla/5.0 Antigravity',
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}${browserPath}`,
        })
      );
      return;
    }
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const targets =
        opts.targets ||
        [
          {
            id: 'PAGE_1',
            type: 'page',
            title: 'Antigravity',
            url: 'vscode-file://vscode-app/workbench.html',
            webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/PAGE_1`,
          },
        ];
      res.end(JSON.stringify(targets));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));

    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let payloadLen = buf[1] & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (buf.length < 4) return;
          payloadLen = buf.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buf.length < 10) return;
          payloadLen = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + payloadLen) return;
        let payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + payloadLen));
        if (masked) {
          const mask = buf.subarray(offset, offset + 4);
          for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
        }
        buf = buf.subarray(offset + maskLen + payloadLen);
        if (opcode === 0x8) {
          socket.end();
          return;
        }
        if (opcode === 0x1) {
          const msg = JSON.parse(payload.toString('utf8'));
          receivedMethods.push(msg.method);
          if (typeof opts.onBrowserClose === 'function' && msg.method === 'Browser.close') {
            opts.onBrowserClose(msg, socket);
          }
          if (!opts.ignoreAck) {
            socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: {} })));
          }
        }
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    receivedMethods,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function waitFor(fn, timeoutMs = 8000, intervalMs = 80) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('Timed out waiting for condition');
}

test('Static AV redline gate: cdp.js / src/platform/process-probe.cjs / tools/install-plugin.cjs have 0 hidden PowerShell / 0 WMI / 0 WScript.Shell / 0 BOM / 0 CRLF / Ch1 size budget', () => {
  const targetFiles = [
    'cdp.js',
    path.join('src', 'platform', 'process-probe.cjs'),
    path.join('tools', 'install-plugin.cjs'),
  ];
  const forbiddenPatterns = [
    /-EncodedCommand/i,
    /-WindowStyle\s+Hidden/i,
    /\bWin32_Process\b/i,
    /\bInvoke-CimMethod\b/i,
    /\bGet-CimInstance\b/i,
    /\bwmic\b/i,
    /WScript\.Shell/i,
    /\bCreateShortcut\b/i,
    /powershell\.exe/i,
    /\btaskkill\b/i,
    /\bStop-Process\b/i,
    /\bTerminateProcess\b/i,
    /\bOpenProcess\b/i,
  ];
  for (const rel of targetFiles) {
    const fullPath = path.join(ROOT_DIR, rel);
    const rawBuf = fs.readFileSync(fullPath);
    assert.equal(
      rawBuf.length >= 3 && rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf,
      false,
      `${rel} must not contain UTF-8 BOM`
    );
    const text = rawBuf.toString('utf8');
    assert.equal(text.includes('\r\n'), false, `${rel} must use pure LF (0 CRLF)`);
    for (const pat of forbiddenPatterns) {
      assert.equal(pat.test(text), false, `${rel} must not match forbidden pattern ${pat}`);
    }
  }

  // cdp.js and src/platform/process-probe.cjs additionally require 0 SIGKILL
  for (const rel of ['cdp.js', path.join('src', 'platform', 'process-probe.cjs')]) {
    const text = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.equal(/\bSIGKILL\b/i.test(text), false, `${rel} must not contain SIGKILL`);
  }

  // Channel 1 auto bundle must stay < 390,000 B (tightened budget after Phase 3B module offloading)
  const ch1Bytes = Buffer.byteLength(cdp.buildInjectExpression(), 'utf8');
  assert.ok(ch1Bytes < 390000, `Channel 1 auto bytes must be < 390000, got ${ch1Bytes}`);
  for (const offId of ['telemetry', 'effortSlider', 'workbenchEnhancer', 'contextMenu']) {
    const ch = cdp.findChannel(offId);
    assert.ok(ch && Number.isInteger(ch.budgetBytes) && ch.budgetBytes > 0, `Missing declarative channel ${offId}`);
  }
});

test('Pure-Node MS-SHLLINK .lnk codec: Unicode/ANSI/Vietnamese/args round-trip preserves Header/IDList/LinkInfo/StringData/ExtraData losslessly and rejects invalid/oversized files', () => {
  // 1) Full Unicode .lnk structure (all 5 StringData fields + custom ExtraData), byte-exact args add/strip round-trip
  const idList = Buffer.from([0x0a, 0x00, 0x1f, 0x50, 0x01, 0x02, 0x03, 0x04, 0x00, 0x00]);
  const extraData = Buffer.concat([
    Buffer.from([0x18, 0x00, 0x00, 0x00, 0x09, 0x00, 0x00, 0xa0]),
    Buffer.from('EXTRA_TAIL_BYTES'),
    Buffer.alloc(4),
  ]);
  const origUnicodeBuf = buildSyntheticLnk({
    isUnicode: true,
    idListPayload: idList,
    localBasePath: 'C:\\Users\\Người dùng Việt\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
    name: 'Lối tắt Antigravity',
    relativePath: '..\\Programs\\antigravity\\Antigravity.exe',
    workingDir: 'C:\\Users\\Người dùng Việt\\AppData\\Local\\Programs\\antigravity',
    arguments: '--user-data-dir="C:\\Không gian làm việc\\Cấu hình Antigravity"',
    iconLocation: 'C:\\Users\\Người dùng Việt\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
    extraData,
  });

  const parsed1 = cdp.parseWindowsLnkBuffer(origUnicodeBuf);
  assert.equal(parsed1.targetPath, 'C:\\Users\\Người dùng Việt\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe');
  assert.equal(parsed1.arguments, '--user-data-dir="C:\\Không gian làm việc\\Cấu hình Antigravity"');
  assert.equal(parsed1.name, 'Lối tắt Antigravity');
  assert.equal(parsed1.workingDir, 'C:\\Users\\Người dùng Việt\\AppData\\Local\\Programs\\antigravity');
  assert.equal(parsed1.iconLocation, 'C:\\Users\\Người dùng Việt\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe');

  const withCdpArg = cdp.appendCdpFlagToArguments(parsed1.arguments).args;
  const updatedBuf = cdp.updateWindowsLnkArguments(origUnicodeBuf, withCdpArg);
  const parsed2 = cdp.parseWindowsLnkBuffer(updatedBuf);
  assert.equal(parsed2.targetPath, parsed1.targetPath);
  assert.equal(parsed2.arguments, '--user-data-dir="C:\\Không gian làm việc\\Cấu hình Antigravity" --remote-debugging-port=0');
  assert.equal(parsed2.name, parsed1.name);
  assert.equal(parsed2.relativePath, parsed1.relativePath);
  assert.equal(parsed2.workingDir, parsed1.workingDir);
  assert.equal(parsed2.iconLocation, parsed1.iconLocation);
  // Verify ExtraData is byte-for-byte intact
  assert.equal(
    updatedBuf.subarray(parsed2.offsets.extraDataStart).equals(extraData),
    true,
    'ExtraData bytes must remain byte-for-byte identical'
  );
  // Stripping arguments round-trips byte-for-byte identical to the original file
  const strippedArg = cdp.stripCdpFlagFromArguments(parsed2.arguments).args;
  const restoredBuf = cdp.updateWindowsLnkArguments(updatedBuf, strippedArg);
  assert.equal(restoredBuf.equals(origUnicodeBuf), true, 'Round-trip add+strip must produce byte-for-byte identical .lnk');

  // 2) Starting without HasArguments -> append -> strip returns to 0 HasArguments with exact original bytes
  const noArgsBuf = buildSyntheticLnk({
    isUnicode: true,
    localBasePath: 'C:\\Programs\\antigravity\\Antigravity.exe',
    workingDir: 'C:\\Programs\\antigravity',
    iconLocation: 'C:\\Programs\\antigravity\\Antigravity.exe',
    extraData,
  });
  const pNoArgs = cdp.parseWindowsLnkBuffer(noArgsBuf);
  assert.equal(pNoArgs.hasArguments, false);
  assert.equal(pNoArgs.arguments, '');
  const addedArgsBuf = cdp.updateWindowsLnkArguments(noArgsBuf, '--remote-debugging-port=0');
  const pAdded = cdp.parseWindowsLnkBuffer(addedArgsBuf);
  assert.equal(pAdded.hasArguments, true);
  assert.equal(pAdded.arguments, '--remote-debugging-port=0');
  assert.equal(addedArgsBuf.subarray(pAdded.offsets.extraDataStart).equals(extraData), true);
  const clearedBuf = cdp.updateWindowsLnkArguments(addedArgsBuf, '');
  assert.equal(clearedBuf.equals(noArgsBuf), true, 'Clearing arguments back to empty must restore exact original bytes');

  // 3) ANSI .lnk: pure ASCII update keeps ANSI; non-ASCII Vietnamese arg upgrades losslessly to Unicode
  const ansiBuf = buildSyntheticLnk({
    isUnicode: false,
    linkInfoUnicode: false,
    localBasePath: 'C:\\Apps\\antigravity\\Antigravity.exe',
    name: 'Antigravity',
    workingDir: 'C:\\Apps\\antigravity',
    iconLocation: 'C:\\Apps\\antigravity\\Antigravity.exe',
    extraData,
  });
  const ansiAsciiUpd = cdp.updateWindowsLnkArguments(ansiBuf, '--remote-debugging-port=0');
  const pAnsiAscii = cdp.parseWindowsLnkBuffer(ansiAsciiUpd);
  assert.equal(pAnsiAscii.isUnicode, false);
  assert.equal(pAnsiAscii.arguments, '--remote-debugging-port=0');
  assert.equal(ansiAsciiUpd.subarray(pAnsiAscii.offsets.extraDataStart).equals(extraData), true);

  const ansiCnUpd = cdp.updateWindowsLnkArguments(ansiBuf, '--label="Nhãn tiếng Việt" --remote-debugging-port=0');
  const pAnsiCn = cdp.parseWindowsLnkBuffer(ansiCnUpd);
  assert.equal(pAnsiCn.isUnicode, true);
  assert.equal(pAnsiCn.arguments, '--label="Nhãn tiếng Việt" --remote-debugging-port=0');
  assert.equal(pAnsiCn.name, 'Antigravity');
  assert.equal(pAnsiCn.workingDir, 'C:\\Apps\\antigravity');
  assert.equal(pAnsiCn.iconLocation, 'C:\\Apps\\antigravity\\Antigravity.exe');
  assert.equal(ansiCnUpd.subarray(pAnsiCn.offsets.extraDataStart).equals(extraData), true);

  // 4) Reject corrupted/truncated/oversized files and symlinks
  assert.throws(() => cdp.parseWindowsLnkBuffer(Buffer.alloc(32)), /shorter than 76-byte/);
  assert.throws(() => cdp.parseWindowsLnkBuffer(Buffer.alloc(80)), /Invalid .lnk HeaderSize/);
  assert.throws(() => cdp.parseWindowsLnkBuffer(Buffer.alloc(cdp.LNK_MAX_FILE_BYTES + 1)), /exceeds/);

  const tmpDir = mkTempDir('prism-lnk-sec-');
  try {
    const oversizedPath = path.join(tmpDir, 'huge.lnk');
    fs.writeFileSync(oversizedPath, Buffer.alloc(cdp.LNK_MAX_FILE_BYTES + 16));
    assert.throws(() => cdp.readWindowsLnkFileSync(oversizedPath), /oversized/);

    const realLnk = path.join(tmpDir, 'Antigravity.lnk');
    fs.writeFileSync(realLnk, noArgsBuf);
    const linkPath = path.join(tmpDir, 'Symlink.lnk');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(realLnk, linkPath, 'file');
      symlinkCreated = true;
    } catch {}
    if (symlinkCreated) {
      assert.throws(() => cdp.readWindowsLnkFileSync(linkPath), /symbolic link/i);
      assert.throws(() => cdp.writeWindowsLnkArgumentsSync(linkPath, '--remote-debugging-port=0'), /symbolic link/i);
      const scanned = cdp.collectWindowsLnkFilesSync([tmpDir], []);
      assert.equal(scanned.some((p) => p.toLowerCase() === linkPath.toLowerCase()), false);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 50 });
  }
});

test('Read-only copy round-trip verification of real Antigravity .lnk (never modifies user original)', {
  skip: process.platform !== 'win32' ? 'Windows-only real .lnk verification' : false,
}, () => {
  const realCandidates = [
    path.join(os.homedir(), 'Desktop', 'Antigravity.lnk'),
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Antigravity.lnk'),
  ].filter((p) => p && fs.existsSync(p));
  if (realCandidates.length === 0) return;

  const tmpDir = mkTempDir('prism-real-lnk-copy-');
  try {
    for (let i = 0; i < realCandidates.length; i++) {
      const src = realCandidates[i];
      const copyPath = path.join(tmpDir, `Antigravity-${i}.lnk`);
      const origBytes = fs.readFileSync(src);
      fs.writeFileSync(copyPath, origBytes);

      const info = cdp.readWindowsLnkFileSync(copyPath);
      assert.equal(cdp.isAntigravityShortcutTarget(info.targetPath), true, `Expected Antigravity.exe target from ${src}, got ${info.targetPath}`);
      const origExtra = origBytes.subarray(info.parsed.offsets.extraDataStart);

      // Strip -> append -> verify 100% parity with pure-Node codec and original ExtraData
      const stripped = cdp.stripCdpFlagFromArguments(info.arguments).args;
      cdp.writeWindowsLnkArgumentsSync(copyPath, stripped);
      const afterStrip = cdp.readWindowsLnkFileSync(copyPath);
      assert.equal(afterStrip.arguments, stripped);
      assert.equal(cdp.hasRemoteDebuggingPortSwitch(afterStrip.arguments), false);
      assert.equal(
        fs.readFileSync(copyPath).subarray(afterStrip.parsed.offsets.extraDataStart).equals(origExtra),
        true,
        'Real .lnk ExtraData must remain intact after strip'
      );

      const reAdded = cdp.appendCdpFlagToArguments(afterStrip.arguments).args;
      cdp.writeWindowsLnkArgumentsSync(copyPath, reAdded);
      const afterReAdd = cdp.readWindowsLnkFileSync(copyPath);
      assert.equal(afterReAdd.arguments, reAdded);
      assert.equal(cdp.hasRemoteDebuggingPortSwitch(afterReAdd.arguments), true);
      assert.equal(afterReAdd.targetPath, info.targetPath);
      assert.equal(
        fs.readFileSync(copyPath).subarray(afterReAdd.parsed.offsets.extraDataStart).equals(origExtra),
        true,
        'Real .lnk ExtraData must remain intact after re-add'
      );
      if (info.arguments === reAdded) {
        assert.equal(fs.readFileSync(copyPath).equals(origBytes), true, 'Exact round-trip on real .lnk must match original bytes');
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 50 });
  }
});

test('Windows process probe without PowerShell/WMI: tasklist CSV parsing, self PID probe, and loopback CDP /json/version live vs dead port detection', async () => {
  const csvSample = [
    '"Antigravity.exe","25004","Console","1","503,372 K","Running","PC\\User","1:52:28","N/A"',
    '"Antigravity.exe","19352","Console","1","248,272 K","Running","PC\\User","0:11:00","Workspace - Antigravity"',
    '"Antigravity.exe","29084","Console","1","110,124 K","Running","PC\\User","0:02:29","OleMainThreadWndName"',
    '"node.exe","9988","Console","1","45,000 K","Running","PC\\User","0:00:05","N/A"',
  ].join('\r\n');

  const parsed = cdp.parseWindowsTasklistCsv(csvSample);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[1].pid, 19352);
  assert.equal(parsed[1].windowTitle, 'Workspace - Antigravity');

  // Select process with main window title as primary candidate while excluding known daemon PIDs
  const liveSrv = await createMockBrowserCdpServer();
  try {
    const liveHost = await cdp.detectRunningAntigravityHost({
      platformOverride: 'win32',
      cdpPort: liveSrv.port,
      exePath: 'C:\\Programs\\antigravity\\Antigravity.exe',
      excludePids: [25004],
      execFileFn: (bin, args, _opts, cb) => {
        assert.equal(bin, 'tasklist');
        assert.ok(args.includes('/FO') && args.includes('CSV') && args.includes('/NH'));
        cb(null, csvSample, '');
      },
    });
    assert.ok(liveHost);
    assert.equal(liveHost.pid, 19352);
    assert.equal(liveHost.hasDebugPortSwitch, true, 'Live loopback /json/version must mark hasDebugPortSwitch=true');

    // No live port -> bare launch (hasDebugPortSwitch=false)
    const bareHost = cdp.detectRunningAntigravityHostSync({
      platformOverride: 'win32',
      cdpPort: 0,
      exePath: 'C:\\Programs\\antigravity\\Antigravity.exe',
      execFileSyncFn: (bin, args) => {
        assert.equal(bin, 'tasklist');
        assert.ok(args.includes('CSV'));
        return csvSample;
      },
    });
    assert.ok(bareHost);
    assert.equal(bareHost.pid, 19352);
    assert.equal(bareHost.hasDebugPortSwitch, false);

    // inspectProcessSync works for self and mock tasklist with 0 PowerShell
    const selfInfo = cdp.inspectProcessSync(process.pid);
    assert.ok(selfInfo && selfInfo.pid === process.pid);
    assert.ok(selfInfo.imageName.length > 0);
    assert.ok(selfInfo.startTime > 0);

    const mockInfo = cdp.inspectProcessSync(process.pid, {
      platform: 'win32',
      execFileSyncFn: (bin, args) => {
        assert.equal(bin, 'tasklist');
        assert.ok(args.includes(`PID eq ${process.pid}`));
        return `"node.exe","${process.pid}","Console","1","32,000 K"\r\n`;
      },
    });
    assert.equal(mockInfo.imageName, 'node.exe');
    assert.equal(mockInfo.pid, process.pid);

    const mockDarwinInfo = cdp.inspectProcessSync(process.pid, {
      platform: 'darwin',
      execFileSyncFn: (bin, args, opts) => {
        assert.equal(bin, 'ps');
        assert.equal(opts?.env?.TZ, 'UTC');
        assert.equal(opts?.env?.LC_ALL, 'C');
        const fmt = args[args.length - 1];
        if (fmt === 'comm=') return 'node\n';
        if (fmt === 'args=') return '/usr/local/bin/node server.js\n';
        if (fmt === 'lstart=') return 'Thu Nov 26 01:50:35 2026\n';
        throw new Error(`Unexpected ps format: ${fmt}`);
      },
    });
    assert.equal(mockDarwinInfo.imageName, 'node');
    assert.equal(mockDarwinInfo.commandLine, '/usr/local/bin/node server.js');
    assert.equal(mockDarwinInfo.startTime, Date.parse('Thu Nov 26 01:50:35 2026 UTC'));
    assert.equal(mockDarwinInfo.processStartMs, mockDarwinInfo.startTime);
  } finally {
    await liveSrv.close();
  }
});

test('Windows promptUserForHostRelaunch never spawns hidden PowerShell, logs clear CLI hint, and returns false', async () => {
  let execCalled = false;
  let capturedNotice = null;
  const ans = await cdp.promptUserForHostRelaunch({
    platformOverride: 'win32',
    lang: 'zh-CN',
    execFileFn: () => {
      execCalled = true;
    },
    onCliNotice: (n) => {
      capturedNotice = n;
    },
  });
  assert.equal(ans, false);
  assert.equal(execCalled, false, 'Windows promptUserForHostRelaunch must NOT spawn any process');
  assert.ok(capturedNotice && capturedNotice.handledBy === 'cli-notice');
  assert.ok(capturedNotice.body.includes('--remote-debugging-port=0'));
});

test('app_storage.json runInBackground tray-hang suspend and lossless restore with 3x50ms retry (preserves concurrent keys, 8MB cap, symlink guard)', async () => {
  const tmpDir = mkTempDir('prism-app-storage-');
  try {
    const storagePath = path.join(tmpDir, 'app_storage.json');
    fs.writeFileSync(
      storagePath,
      JSON.stringify({ runInBackground: 'true', theme: 'obsidian', keepMe: 123 }, null, 2),
      'utf8'
    );

    const suspended = cdp.suspendAntigravityRunInBackground(storagePath);
    assert.equal(suspended.modified, true);
    assert.equal(suspended.originalValue, 'true');
    assert.equal(JSON.parse(fs.readFileSync(storagePath, 'utf8')).runInBackground, 'false');

    // Simulate host writing a new key before exiting
    const midObj = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
    midObj.lastWindowBounds = '1440x900';
    fs.writeFileSync(storagePath, JSON.stringify(midObj, null, 2), 'utf8');

    // Simulate transient lock errors on first 2 reads, succeeding on 3rd (verifies 3x50ms retry)
    let readAttempts = 0;
    const sleepCalls = [];
    const restored = await cdp.restoreAntigravityRunInBackground(storagePath, suspended, {
      retries: 3,
      retryDelayMs: 50,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
      readFileSync: (p) => {
        readAttempts += 1;
        if (readAttempts < 3) {
          const e = new Error('EBUSY');
          e.code = 'EBUSY';
          throw e;
        }
        return fs.readFileSync(p, 'utf8');
      },
    });
    assert.equal(restored.restored, true);
    assert.equal(restored.attempts, 3);
    assert.deepEqual(sleepCalls, [50, 50]);

    const finalObj = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
    assert.equal(finalObj.runInBackground, 'true', 'runInBackground must be restored to "true"');
    assert.equal(finalObj.lastWindowBounds, '1440x900', 'Fresh keys written by host during shutdown must be preserved');
    assert.equal(finalObj.keepMe, 123);

    // Do not modify when original value is already "false"
    fs.writeFileSync(storagePath, JSON.stringify({ runInBackground: 'false' }), 'utf8');
    const noopState = cdp.suspendAntigravityRunInBackground(storagePath);
    assert.equal(noopState.modified, false);

    // Fail-closed and refuse modification when file exceeds 8 MB
    const hugePath = path.join(tmpDir, 'huge_app_storage.json');
    fs.writeFileSync(hugePath, Buffer.alloc(cdp.APP_STORAGE_MAX_BYTES + 128, 0x20));
    const hugeRes = cdp.suspendAntigravityRunInBackground(hugePath);
    assert.equal(hugeRes.modified, false);
    assert.match(hugeRes.skippedReason || '', /oversized/i);

    // Fail-closed and refuse modification on symlink
    const linkStorage = path.join(tmpDir, 'link_app_storage.json');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(storagePath, linkStorage, 'file');
      symlinkCreated = true;
    } catch {}
    if (symlinkCreated) {
      const symRes = cdp.suspendAntigravityRunInBackground(linkStorage);
      assert.equal(symRes.modified, false);
      assert.match(symRes.skippedReason || '', /symbolic link/i);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 50 });
  }
});

test('requestLoopbackCdpBrowserClose double-checks /json/version + /json/list, allowing Antigravity and rejecting non-host pages', async () => {
  const agSrv = await createMockBrowserCdpServer();
  const chromeSrv = await createMockBrowserCdpServer({
    browser: 'Chrome/132.0',
    userAgent: 'Mozilla/5.0 Chrome/132.0',
    targets: [
      {
        id: 'TAB_1',
        type: 'page',
        title: 'Google Search',
        url: 'https://www.google.com/',
        webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/TAB_1',
      },
    ],
  });
  try {
    const ok = await cdp.requestLoopbackCdpBrowserClose(agSrv.port, { timeoutMs: 2000 });
    assert.equal(ok, true);
    assert.deepEqual(agSrv.receivedMethods, ['Browser.close']);

    const rejected = await cdp.requestLoopbackCdpBrowserClose(chromeSrv.port, { timeoutMs: 1500 });
    assert.equal(rejected, false, 'Non-Antigravity CDP server must be rejected fail-closed');
    assert.deepEqual(chromeSrv.receivedMethods, []);
  } finally {
    await agSrv.close();
    await chromeSrv.close();
  }
});

test('runWindowsDetachedRelaunchTask transactional order: suspend -> CDP Browser.close -> wait exit -> restore app_storage.json -> relaunch; always restores on timeout', async () => {
  const tmpDir = mkTempDir('prism-relaunch-seq-');
  try {
    const appStoragePath = path.join(tmpDir, 'app_storage.json');
    const fakeExe = path.join(tmpDir, 'Antigravity.exe');
    fs.writeFileSync(fakeExe, 'stub', 'utf8');
    fs.writeFileSync(appStoragePath, JSON.stringify({ runInBackground: 'true', marker: 'v1' }, null, 2), 'utf8');

    const timeline = [];
    let polls = 0;
    const res = await cdp.runWindowsDetachedRelaunchTask(
      {
        hostPid: 556677,
        exePath: fakeExe,
        cdpPort: 45555,
        appStoragePath,
        maxWaitMs: 2000,
        pollMs: 20,
        settleMs: 0,
      },
      {
        sleep: async () => {},
        requestCdpClose: async (p) => {
          assert.equal(p, 45555);
          assert.equal(JSON.parse(fs.readFileSync(appStoragePath, 'utf8')).runInBackground, 'false');
          timeline.push('cdp-close');
          return true;
        },
        isHostStillRunning: async () => {
          polls += 1;
          if (polls === 2) {
            const obj = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
            obj.flushedOnExit = true;
            fs.writeFileSync(appStoragePath, JSON.stringify(obj, null, 2), 'utf8');
            timeline.push('host-exited');
            return false;
          }
          return true;
        },
        spawnFn: (exe, args, opts) => {
          // Critical assertion: runInBackground="true" must be restored and ELECTRON_RUN_AS_NODE cleared before spawning host
          const diskBeforeLaunch = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
          assert.equal(diskBeforeLaunch.runInBackground, 'true');
          assert.equal(diskBeforeLaunch.flushedOnExit, true);
          assert.equal(opts.detached, true);
          assert.equal(opts.windowsHide, false);
          assert.equal(opts.stdio, 'ignore');
          assert.equal(opts.env.ELECTRON_RUN_AS_NODE, undefined);
          timeline.push(`spawn:${path.basename(exe)}:${args.join(',')}`);
          return { pid: 889900, on() {}, unref() {} };
        },
      }
    );
    assert.equal(res.relaunched, true);
    assert.equal(res.cdpClosed, true);
    assert.equal(res.restoreRes.restored, true);
    assert.deepEqual(timeline, [
      'cdp-close',
      'host-exited',
      'spawn:Antigravity.exe:--remote-debugging-port=0',
    ]);

    // Host exit timeout path: must still restore runInBackground="true" and never spawn a new process
    let spawnedOnTimeout = false;
    const timeoutRes = await cdp.runWindowsDetachedRelaunchTask(
      {
        hostPid: 556677,
        exePath: fakeExe,
        cdpPort: 45555,
        appStoragePath,
        maxWaitMs: 200,
        pollMs: 25,
        settleMs: 0,
      },
      {
        requestCdpClose: async () => true,
        isHostStillRunning: async () => true,
        spawnFn: () => {
          spawnedOnTimeout = true;
          return { pid: 1, on() {}, unref() {} };
        },
      }
    );
    assert.equal(timeoutRes.relaunched, false);
    assert.equal(timeoutRes.reason, 'host-did-not-exit');
    assert.equal(spawnedOnTimeout, false);
    assert.equal(JSON.parse(fs.readFileSync(appStoragePath, 'utf8')).runInBackground, 'true');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 50 });
  }
});

test('E2E pure-Node detached relaunch helper (cdp.js --run-relaunch-task) + src/platform/process-probe.cjs spawnBreakawayNodeProcess', async () => {
  const tmpDir = mkTempDir('prism-e2e-relaunch-');
  let dummyHost = null;
  let mockCdp = null;
  try {
    const stateDir = path.join(tmpDir, 'state');
    const appStoragePath = path.join(tmpDir, 'app_storage.json');
    const launchMarker = path.join(tmpDir, 'launched.json');
    const markerScript = path.join(tmpDir, 'mark-launched.cjs');
    fs.writeFileSync(appStoragePath, JSON.stringify({ runInBackground: 'true', keep: 'ok' }, null, 2), 'utf8');
    fs.writeFileSync(
      markerScript,
      [
        "const fs = require('node:fs');",
        `const storage = JSON.parse(fs.readFileSync(${JSON.stringify(appStoragePath)}, 'utf8'));`,
        `fs.writeFileSync(${JSON.stringify(launchMarker)}, JSON.stringify({`,
        "  argv: process.argv.slice(2),",
        "  electronRunAsNode: process.env.ELECTRON_RUN_AS_NODE || null,",
        "  runInBackgroundAtLaunch: storage.runInBackground,",
        "  exitFlushPreserved: Boolean(storage.exitFlush),",
        "}), 'utf8');",
      ].join('\n'),
      'utf8'
    );

    dummyHost = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });

    mockCdp = await createMockBrowserCdpServer({
      onBrowserClose: () => {
        // Simulate host writing state and exiting cleanly after receiving Browser.close
        const cur = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
        cur.exitFlush = true;
        fs.writeFileSync(appStoragePath, JSON.stringify(cur, null, 2), 'utf8');
        try { dummyHost.kill(); } catch {}
      },
    });

    const spawnRes = cdp.spawnDetachedHostRelaunchHelper(
      {
        hostPid: dummyHost.pid,
        exePath: process.execPath,
        args: [markerScript, cdp.CDP_OPT_IN_SWITCH],
        cdpPort: mockCdp.port,
        appStoragePath,
        maxWaitMs: 6000,
        pollMs: 50,
        settleMs: 50,
      },
      {
        platformOverride: 'win32',
        stateDir,
      }
    );
    assert.equal(spawnRes.spawned, true);
    assert.equal(spawnRes.method, 'node-detached-helper');
    assert.ok(spawnRes.pid > 0);

    const markerData = await waitFor(() => {
      if (!fs.existsSync(launchMarker)) return null;
      return JSON.parse(fs.readFileSync(launchMarker, 'utf8'));
    }, 8000, 80);

    assert.deepEqual(markerData.argv, ['--remote-debugging-port=0']);
    assert.equal(markerData.electronRunAsNode, null);
    assert.equal(markerData.runInBackgroundAtLaunch, 'true', 'runInBackground must be restored before relaunch');
    assert.equal(markerData.exitFlushPreserved, true);
    assert.equal(fs.existsSync(spawnRes.taskFile), false, 'One-shot relaunch task file must be cleaned up');

    // Verify src/platform/process-probe.cjs spawnBreakawayNodeProcess uses pure-Node detached mode (0 PowerShell / 0 WMI)
    const breakawayMarker = path.join(tmpDir, 'breakaway-ok.txt');
    const bRes = processProbe.spawnBreakawayNodeProcess(
      ['-e', `require('node:fs').writeFileSync(${JSON.stringify(breakawayMarker)}, 'OK', 'utf8')`],
      { cwd: os.tmpdir() }
    );
    assert.equal(bRes.spawned, true);
    assert.equal(bRes.method, 'node-detached-windowshide');
    assert.ok(bRes.pid > 0);
    const bText = await waitFor(() => (fs.existsSync(breakawayMarker) ? fs.readFileSync(breakawayMarker, 'utf8') : null), 5000, 60);
    assert.equal(bText, 'OK');
    await waitFor(() => !processProbe.isPidAlive(bRes.pid) && !processProbe.isPidAlive(spawnRes.pid), 5000, 40);
  } finally {
    if (dummyHost) {
      try { dummyHost.kill(); } catch {}
    }
    if (mockCdp) {
      await mockCdp.close().catch(() => {});
    }
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 50 });
  }
});
