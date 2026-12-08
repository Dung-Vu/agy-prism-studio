#!/usr/bin/env node
// AGY Prism Studio Daemon Entrypoint (thin facade: enables Node compile-cache BEFORE loading daemon graph)
import fs from 'node:fs';
import module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  resolveDefaultCompileCacheDir,
  shouldEnableDaemonCompileCache,
} from '../../src/daemon/compile-cache-guard.mjs';

const __filename = fileURLToPath(import.meta.url);

function matchesEntryFile(argv1, modFile) {
  if (!argv1 || !modFile) return false;
  const norm = (p) => {
    const abs = path.resolve(p);
    let real = abs;
    try { real = fs.realpathSync(abs); } catch {}
    return process.platform === 'win32' ? real.toLowerCase() : real;
  };
  return norm(argv1) === norm(modFile);
}

// Enable Node compile-cache BEFORE dynamically importing src/daemon/index.mjs & cdp.js so cold boot caches bytecode
try {
  if (
    typeof module.enableCompileCache === 'function' &&
    shouldEnableDaemonCompileCache({
      argv: process.argv,
      execArgv: process.execArgv,
      env: process.env,
      isMain: matchesEntryFile(process.argv[1], __filename),
    })
  ) {
    const compileCacheDir =
      resolveDefaultCompileCacheDir(os.homedir()) ||
      path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'agy-prism-studio', 'compile-cache');
    module.enableCompileCache(compileCacheDir);
  }
} catch {}

const daemonIndex = await import('../../src/daemon/index.mjs');

const { isMainEntry: isMainEntryBase, runDaemonCli } = daemonIndex;

/**
 * Keep default argument pointing to this entry file for CLI and unit-test compatibility.
 */
export function isMainEntry(argv1, moduleFilename = __filename) {
  return isMainEntryBase(argv1, moduleFilename);
}

export const {
  sanitizeSecretText,
  sanitizeLogLine,
  copyUpdatedRuntimeFromRepo,
  METRICS_BINDING,
  REPO_BINDING,
  USAGE_BINDING,
  INLINE_DIFF_BINDING,
  SIDEBAR_BINDING,
  WALLPAPER_BINDING,
  SUGGESTER_BINDING,
  DRAFTS_BINDING,
  COMPOSER_DRAFTS_BINDING,
  OMNI_BINDING,
  resolveStorageGuardStatePath,
  resolveUsageCachePath,
  normalizeUsageScopeKey,
  extractScopeKeyFromUri,
  extractScopeKeyFromTitle,
  resolveUsageScopeKey,
  hasRealUsageRecord,
  sanitizeGitRemoteUrl,
  writeFileAtomicSync,
  isSensitiveInlineDiffPath,
  readSafeInlineDiff,
  resolvePortFileCandidates,
  discoverActivePort,
  isEligibleTarget,
  isPluginEnabledInHostConfig,
  parseTasklistCsvImageName,
  queryWindowsProcessImageNameSync,
  verifyDaemonPidLockToken,
  isPrismDaemonCommandLine,
  PrismDaemon,
  DAEMON_SHUTDOWN_SIGNALS,
  registerDaemonShutdownSignals,
  isTrustedMainFrameBindingCall,
  isTrustedHostContext,
  HOST_FSM_STATES,
  ENTRY_FSM_STATES,
  CHANNEL_FSM_STATES,
  AWAITING_DOM_MAX_ATTEMPTS,
  CHANNEL_CIRCUIT_FAIL_THRESHOLD,
  ConfigFingerprintTracker,
  computeConfigFingerprint,
  extractSignificantTargetUrl,
  evaluateTargetInfoChange,
} = daemonIndex;

if (isMainEntry(process.argv[1], __filename)) {
  runDaemonCli(process.argv);
}
