#!/usr/bin/env node
// AGY Prism Studio Daemon Entrypoint (thin facade: enables V8 compile-cache BEFORE loading daemon graph)
import { fileURLToPath } from 'node:url';
import { tryEnableEarlyDaemonCompileCache } from '../../src/daemon/compile-cache-guard.mjs';

tryEnableEarlyDaemonCompileCache();

const daemonIndex = await import('../../src/daemon/index.mjs');
const __filename = fileURLToPath(import.meta.url);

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

export { runDaemonCli };

if (isMainEntry(process.argv[1], __filename)) {
  runDaemonCli(process.argv);
}
