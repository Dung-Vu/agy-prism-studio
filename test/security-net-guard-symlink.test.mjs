import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { assertNoSymlink, atomicWriteFileExclusiveSync } from '../src/security/net-guard.mjs';

test('net-guard assertNoSymlink trusts root-owned POSIX ancestor symlinks (macOS /var -> /private/var) but refuses user-created symlinks', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-net-guard-symlink-'));
  try {
    // os.tmpdir() on macOS lives under the root-owned /var symlink; writes there must succeed
    const cfg = path.join(tmpDir, 'cfg.json');
    atomicWriteFileExclusiveSync(cfg, '{"ok":true}\n');
    assert.equal(fs.readFileSync(cfg, 'utf8'), '{"ok":true}\n');
    assert.equal(assertNoSymlink(cfg), path.resolve(cfg));

    const realDir = path.join(tmpDir, 'real');
    fs.mkdirSync(realDir);
    fs.writeFileSync(path.join(realDir, 'target.json'), '{}', 'utf8');
    let linkDir = path.join(tmpDir, 'link');
    let linkFile = path.join(tmpDir, 'link.json');
    try {
      fs.symlinkSync(realDir, linkDir, 'dir');
      fs.symlinkSync(path.join(realDir, 'target.json'), linkFile, 'file');
    } catch (err) {
      if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(err?.code)) return;
      throw err;
    }
    // User-created ancestor symlink and symlinked target stay blocked on every platform
    assert.throws(() => assertNoSymlink(path.join(linkDir, 'target.json')), /Refusing symbolic link path/);
    assert.throws(() => assertNoSymlink(linkFile), /Refusing symbolic link path/);
    assert.throws(() => atomicWriteFileExclusiveSync(path.join(linkDir, 'new.json'), '{}'), /Refusing symbolic link path/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
