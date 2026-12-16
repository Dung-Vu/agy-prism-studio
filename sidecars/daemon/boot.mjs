#!/usr/bin/env node
// AGY Prism Studio daemon early cold-start bootstrap (enables V8 compile-cache before dynamic ESM/CJS graph import)
import { fileURLToPath } from 'node:url';
import { tryEnableEarlyDaemonCompileCache } from '../../src/daemon/compile-cache-guard.mjs';

tryEnableEarlyDaemonCompileCache();

const mainMod = await import('./main.mjs');
const __filename = fileURLToPath(import.meta.url);

if (mainMod.isMainEntry(process.argv[1], __filename)) {
  mainMod.runDaemonCli(process.argv);
}
