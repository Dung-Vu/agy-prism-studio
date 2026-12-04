#!/usr/bin/env node
// AGY Prism Studio Daemon Entrypoint (thin facade preserving plugin.json CLI and exports)
import module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  resolveDefaultCompileCacheDir,
  shouldEnableDaemonCompileCache,
} from '../../src/daemon/compile-cache-guard.mjs';
import {
  sanitizeSecretText,
  sanitizeLogLine,
  copyUpdatedRuntimeFromRepo,
  METRICS_BINDING,
  REPO_BINDING,
  THOUGHT_BINDING,
  USAGE_BINDING,
  INLINE_DIFF_BINDING,
  SIDEBAR_BINDING,
  WALLPAPER_BINDING,
  SUGGESTER_BINDING,
  OmniServer,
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
  isMainEntry as isMainEntryBase,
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
  runDaemonCli,
} from '../../src/daemon/index.mjs';

const __filename = fileURLToPath(import.meta.url);

// Enable Node compile-cache only for the long-lived daemon main entry to avoid fragment churn from short-lived CLI/test runs
try {
  if (
    typeof module.enableCompileCache === 'function' &&
    shouldEnableDaemonCompileCache({
      argv: process.argv,
      execArgv: process.execArgv,
      env: process.env,
      isMain: isMainEntryBase(process.argv[1], __filename),
    })
  ) {
    const compileCacheDir =
      resolveDefaultCompileCacheDir(os.homedir()) ||
      path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'agy-prism-studio', 'compile-cache');
    module.enableCompileCache(compileCacheDir);
  }
} catch {}

/**
 * Keep default argument pointing to this entry file for CLI and unit-test compatibility.
 */
export function isMainEntry(argv1, moduleFilename = __filename) {
  return isMainEntryBase(argv1, moduleFilename);
}

export {
  sanitizeSecretText,
  sanitizeLogLine,
  copyUpdatedRuntimeFromRepo,
  METRICS_BINDING,
  REPO_BINDING,
  THOUGHT_BINDING,
  USAGE_BINDING,
  INLINE_DIFF_BINDING,
  SIDEBAR_BINDING,
  WALLPAPER_BINDING,
  SUGGESTER_BINDING,
  OmniServer,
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
};

if (isMainEntry(process.argv[1], __filename)) {
  runDaemonCli(process.argv);
}
