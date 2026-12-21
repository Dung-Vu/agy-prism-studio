// AGY Prism Studio unified install manifest (schemaVersion: 2, layoutVersion: 2) & atomic upgrade engine (pure CJS, Node 22+)
// Zero external dependencies (Node.js >= 22 built-ins only); SSOT for protected user paths and purge allowlists.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { readBoundedRegularFileSync } = require('../utils/fs-safe.cjs');
const {
  DEFAULT_SYNC_SUBDIRS,
  SYNC_SRC_ALLOWED_EXTS,
  isSafeManagedRelPath,
  shouldExcludeSyncRelPath,
  normalizeSyncSubdirs,
  collectManagedSubdirFiles,
} = require('../utils/sync-manifest.cjs');

const INSTALL_MANIFEST_FILENAME = 'install-manifest.json';
const MAX_INSTALL_MANIFEST_BYTES = 4 * 1024 * 1024;
const INSTALL_MANIFEST_SCHEMA_VERSION = 2;
const INSTALL_MANIFEST_LAYOUT_VERSION = 2;
const VALID_SCOPES = Object.freeze(['install', 'plugin', 'both']);

const PROTECTED_USER_PATHS = Object.freeze([
  'config.json', 'project-partitions.json', 'custom.css', '.bundle-cache.json', '.bundle-cache/', '.daemon.pid', '.watch.pid',
  '.relaunch-prompt-state.json', '.pending-restore-run-in-bg.json', 'repo-meta.json',
  'wallpapers/', 'backups/',
]);
const USER_OWNED_ASSET_PATHS = Object.freeze(['custom.css', 'wallpapers/', 'backups/']);
const PURGE_DATA_FILES = Object.freeze([
  'agy-prism-studio-config.backup.json',
  'agy-prism-studio-ai-profiles.json',
  'agy-prism-studio-thought.json',
  'agy-prism-studio-thought-cache.json',
  'agy-prism-studio-usage-rollup-cache.json',
  'agy-prism-studio-storage-guard-state.json',
  'agy-prism-studio-sidebar.json',
  'agy-prism-studio-sidebar.json.lock',
  'agy-prism-studio-wallpaper.json',
  'agy-prism-studio-suggester.json',
  'agy-prism-studio-drafts.json',
]);
const DEFAULT_OBSOLETE_PATHS = Object.freeze([
  // Retired legacy modules (10 items: standalone Swarm bundle and old Wallpaper Studio/HUD/procedural scripts)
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
  // Retired legacy app.asar patcher and old multi-channel injector
  'tools/patch-asar.cjs',
  'src/channels/inject-runtime-channels.cjs',
  // Retired root/docs files cleaned from legacy plugin installs
  'CONTRIBUTORS.md',
  'README.en.md',
  'THIRD_PARTY_NOTICES.md',
  'workbench/app.js',
  // Retired tr / zh-CN locale packs, reverse-patterns, periodic-i18n-9loc, and legacy vi split (safe cleanup during hot-sync)
  'src/runtime/i18n-tr-locale.js',
  'src/runtime/i18n-vi-locale.js',
  'vendor/host-i18n/reverse-patterns.js',
  'vendor/periodic-picker/periodic-i18n-9loc.js',
  'vendor/host-i18n/zh-CN.json',
  'vendor/host-i18n/tr.json',
  'vendor/host-i18n/swarm-zh-CN.json',
  'vendor/host-i18n/swarm-tr.json',
  'vendor/sidebar-studio/greetings-tr.mjs',
  'vendor/omni-viewer/workbench-i18n-tr.mjs',
  // Retired Host Localization (Ch4 / Ch4.5) and Thought Translator (Ch5)
  'src/channels/builders-i18n.cjs',
  'src/daemon/swarm-session-manager.mjs',
  'vendor/host-i18n/host-i18n-runtime.js',
  'vendor/host-i18n/swarm-i18n-runtime.js',
  'vendor/host-i18n/vi.json',
  'vendor/host-i18n/swarm-vi.json',
  'vendor/thought-translator/machine-translate-client.mjs',
  'vendor/thought-translator/sse-delta-scanner.mjs',
  'vendor/thought-translator/thought-client.js',
  'vendor/thought-translator/thought-settings-ui.js',
  'vendor/thought-translator/tool-step-verbs.js',
  'vendor/thought-translator/translator-service.mjs',
  // Retired Add-on Store registry, daemon compat mixin, custom font overrides, and auto-updater
  'sidecars/daemon/addon-registry.mjs',
  'sidecars/daemon/update-service.mjs',
  'src/daemon/daemon-compat-props.mjs',
  'src/daemon/repo-update-coordinator.mjs',
  'src/runtime/font-customizer.js',
  'vendor/effort-slider/effort-i18n.js',
  'vendor/prompt-suggester/suggester-settings-ui.js',
]);
const ATOMIC_UPGRADE_RETRY_BACKOFFS_MS = Object.freeze([100, 250, 500]);

function computeBufferSha256(buf) {
  const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf ?? ''), 'utf8');
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function hashBoundedInstallFile(filePath, expectedBytes) {
  try {
    const bytes = readBoundedRegularFileSync(filePath, expectedBytes);
    return bytes.length === expectedBytes ? computeBufferSha256(bytes) : 'unexpected size';
  } catch {
    return 'unreadable';
  }
}

function computeFileSha256(filePath) {
  return computeBufferSha256(fs.readFileSync(filePath));
}

function normalizeProtectedRule(rule) {
  if (typeof rule !== 'string' || !rule.trim()) return null;
  const unified = rule.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  const isDir = unified.endsWith('/');
  const core = unified.replace(/\/+$/, '');
  if (!core || !isSafeManagedRelPath(core)) return null;
  return { canonical: isDir ? `${core}/` : core, lower: core.toLowerCase() };
}

function isProtectedUserPath(relPath, protectedPaths = PROTECTED_USER_PATHS) {
  if (typeof relPath !== 'string' || !relPath.trim()) return false;
  const clean = relPath.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!clean) return false;
  const lowerRel = clean.toLowerCase();
  const rules = Array.isArray(protectedPaths) ? protectedPaths : PROTECTED_USER_PATHS;
  for (const raw of rules) {
    const parsed = normalizeProtectedRule(raw);
    if (parsed && (lowerRel === parsed.lower || lowerRel.startsWith(`${parsed.lower}/`))) return true;
  }
  return false;
}

function mergeProtectedUserPaths(extraProtectedPaths = []) {
  const seen = new Set();
  const out = [];
  for (const raw of [...PROTECTED_USER_PATHS, ...(Array.isArray(extraProtectedPaths) ? extraProtectedPaths : [])]) {
    const parsed = normalizeProtectedRule(raw);
    if (!parsed || seen.has(parsed.lower)) continue;
    seen.add(parsed.lower);
    out.push(parsed.canonical);
  }
  return out;
}

function classifyObsoleteCandidate(relPath, protectedPaths = PROTECTED_USER_PATHS) {
  if (!isSafeManagedRelPath(relPath)) return { allowed: false, reason: 'unsafe_path' };
  if (isProtectedUserPath(relPath, mergeProtectedUserPaths(protectedPaths))) {
    return { allowed: false, reason: 'protected_user_path' };
  }
  return { allowed: true, reason: 'ok', normalizedPath: relPath.replace(/\\/g, '/') };
}

function buildInstallManifest({
  version = '0.0.0',
  entries = [],
  obsoletePaths = [],
  extraProtectedPaths = [],
} = {}) {
  const protectedUserPaths = mergeProtectedUserPaths(extraProtectedPaths);
  const fileMap = new Map();
  for (const item of Array.isArray(entries) ? entries : []) {
    if (!item || typeof item !== 'object') continue;
    const rawPath = String(item.path ?? item.name ?? '').replace(/\\/g, '/');
    if (!isSafeManagedRelPath(rawPath)) throw new Error(`Unsafe managed entry path in manifest: "${rawPath}"`);
    const scope = VALID_SCOPES.includes(item.scope) ? item.scope : 'plugin';
    let sha256 = typeof item.sha256 === 'string' ? item.sha256.trim().toLowerCase() : '';
    let size = Number.isInteger(item.size) && item.size >= 0 ? item.size : -1;
    if (item.data !== undefined && item.data !== null) {
      const buf = Buffer.isBuffer(item.data) ? item.data : Buffer.from(String(item.data), 'utf8');
      sha256 = computeBufferSha256(buf);
      size = buf.length;
    }
    if (!/^[0-9a-f]{64}$/.test(sha256) || size < 0) {
      throw new Error(`Manifest entry "${rawPath}" requires valid data or sha256/size`);
    }
    const prev = fileMap.get(rawPath);
    fileMap.set(rawPath, {
      path: rawPath,
      scope: prev ? (prev.scope === scope ? scope : 'both') : scope,
      sha256,
      size,
      required: item.required !== false && (prev ? prev.required !== false : true),
    });
  }

  const safeObsolete = [];
  const seenObs = new Set();
  for (const obs of [...DEFAULT_OBSOLETE_PATHS, ...(Array.isArray(obsoletePaths) ? obsoletePaths : [])]) {
    const check = classifyObsoleteCandidate(obs, protectedUserPaths);
    if (!check.allowed) continue;
    const key = check.normalizedPath.toLowerCase();
    if (!seenObs.has(key)) { seenObs.add(key); safeObsolete.push(check.normalizedPath); }
  }

  return {
    schemaVersion: INSTALL_MANIFEST_SCHEMA_VERSION,
    layoutVersion: INSTALL_MANIFEST_LAYOUT_VERSION,
    version: String(version || '0.0.0'),
    protectedUserPaths,
    purgeDataFiles: [...PURGE_DATA_FILES],
    obsoletePaths: safeObsolete.sort((a, b) => a.localeCompare(b)),
    files: [...fileMap.values()].sort((a, b) => a.path.localeCompare(b.path)),
  };
}

function readInstallManifestFromDir(dirPath, { requireSafeRead = false } = {}) {
  if (!dirPath) return null;
  const manifestPath = path.join(dirPath, INSTALL_MANIFEST_FILENAME);
  let bytes;
  try {
    bytes = readBoundedRegularFileSync(manifestPath, MAX_INSTALL_MANIFEST_BYTES);
  } catch (err) {
    if (requireSafeRead && err.code !== 'ENOENT') throw err;
    return null;
  }
  try {
    const parsed = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function defaultSleepSync(ms) {
  const duration = Math.max(1, Number(ms) || 1);
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, duration); }
  catch { const end = Date.now() + duration; while (Date.now() < end) {} }
}

function retryFsOp(fn, { backoffs = ATOMIC_UPGRADE_RETRY_BACKOFFS_MS, sleepFn = defaultSleepSync } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= backoffs.length; attempt++) {
    try { return fn(attempt); }
    catch (err) {
      const code = err && err.code;
      if ((code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') || attempt >= backoffs.length) throw err;
      lastErr = err;
      sleepFn(backoffs[attempt]);
    }
  }
  throw lastErr;
}

function assertNoSymlinkRelative(rootDir, relPath) {
  let cur = path.resolve(rootDir);
  for (const seg of relPath.replace(/\\/g, '/').split('/').filter(Boolean)) {
    cur = path.join(cur, seg);
    try { if (fs.lstatSync(cur).isSymbolicLink()) throw new Error(`Refusing symbolic link segment: ${cur}`); }
    catch (err) { if (err && err.code === 'ENOENT') break; throw err; }
  }
}

function clearReadOnlyRegularFile(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) return;
    if (process.platform === 'win32') fs.chmodSync(filePath, 0o666);
    else if ((st.mode & 0o200) === 0) fs.chmodSync(filePath, (st.mode & 0o777) | 0o200);
  } catch {}
}

function resolveUnderRootStrict(rootDir, relPath) {
  if (!isSafeManagedRelPath(relPath)) throw new Error(`Unsafe managed relative path: "${relPath}"`);
  const absRoot = path.resolve(rootDir);
  const absTarget = path.resolve(absRoot, ...relPath.replace(/\\/g, '/').split('/'));
  const cmpRoot = process.platform === 'win32' ? absRoot.toLowerCase() : absRoot;
  const cmpTarget = process.platform === 'win32' ? absTarget.toLowerCase() : absTarget;
  const prefix = cmpRoot.endsWith(path.sep) ? cmpRoot : cmpRoot + path.sep;
  if (!cmpTarget.startsWith(prefix)) throw new Error(`Path escapes target root: "${relPath}"`);
  return absTarget;
}

function normalizeStagedFilesInput(stagedFiles) {
  const map = new Map();
  const add = (rawPath, spec) => {
    const rel = String(rawPath ?? '').replace(/\\/g, '/');
    if (!isSafeManagedRelPath(rel)) throw new Error(`Unsafe staged file path: "${rel}"`);
    if (Buffer.isBuffer(spec)) return void map.set(rel, spec);
    if (typeof spec === 'string') return void map.set(rel, Buffer.from(spec, 'utf8'));
    if (spec && typeof spec === 'object') {
      if (spec.data !== undefined && spec.data !== null) {
        return void map.set(rel, Buffer.isBuffer(spec.data) ? spec.data : Buffer.from(String(spec.data), 'utf8'));
      }
      if (typeof spec.srcPath === 'string' && spec.srcPath) {
        const st = fs.lstatSync(spec.srcPath);
        if (st.isSymbolicLink() || !st.isFile()) throw new Error(`Refusing non-regular staged source: ${spec.srcPath}`);
        return void map.set(rel, fs.readFileSync(spec.srcPath));
      }
    }
    throw new Error(`Unsupported staged entry for "${rel}"`);
  };
  if (stagedFiles instanceof Map) {
    for (const [k, v] of stagedFiles.entries()) add(k, v);
  } else if (Array.isArray(stagedFiles)) {
    for (const item of stagedFiles) {
      if (!item || typeof item !== 'object') throw new Error('Invalid staged file entry');
      add(item.path ?? item.name, item);
    }
  } else if (stagedFiles && typeof stagedFiles === 'object') {
    for (const [k, v] of Object.entries(stagedFiles)) add(k, v);
  }
  return map;
}

function pruneEmptyParentDirs(filePath, stopRoot) {
  const absStop = path.resolve(stopRoot);
  const cmpStop = process.platform === 'win32' ? absStop.toLowerCase() : absStop;
  const prefix = cmpStop.endsWith(path.sep) ? cmpStop : cmpStop + path.sep;
  let cur = path.dirname(path.resolve(filePath));
  for (let depth = 0; depth < 32; depth++) {
    const cmpCur = process.platform === 'win32' ? cur.toLowerCase() : cur;
    if (cmpCur === cmpStop || !cmpCur.startsWith(prefix)) break;
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink() || !st.isDirectory()) break;
      fs.rmdirSync(cur);
      cur = path.dirname(cur);
    } catch { break; }
  }
}

/**
 * 4-stage pure-Node atomic transactional upgrade engine:
 * 1) Stage on same volume in .staging-<token> and verify all SHA-256 digests;
 * 2) Snapshot overwritten managed files and obsolete targets to .rollback-<token> (never touch protectedUserPaths);
 * 3) Atomically swap files into place (100/250/500ms retry backoff on Windows locks) and clean obsoletePaths;
 * 4) Verify integrity and auto-rollback in reverse order on any failure; keep .rollback-<token> intact if any restore fails.
 */
function applyManifestAtomicUpgrade({
  targetDir,
  stagedFiles,
  manifest,
  backupDir = null,
  scope = null,
  allowSeedProtected = false,
  _testHooks = null,
} = {}) {
  if (!targetDir || typeof targetDir !== 'string') throw new Error('targetDir is required');
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.files)) {
    throw new Error('Valid manifest with files array is required');
  }
  const hooks = _testHooks && typeof _testHooks === 'object' ? _testHooks : {};
  const retryOpts = {
    backoffs: ATOMIC_UPGRADE_RETRY_BACKOFFS_MS,
    sleepFn: typeof hooks.sleepSync === 'function' ? hooks.sleepSync : defaultSleepSync,
  };
  const renameFn = typeof hooks.renameSync === 'function' ? hooks.renameSync : fs.renameSync;
  const unlinkFn = typeof hooks.unlinkSync === 'function' ? hooks.unlinkSync : fs.unlinkSync;
  const rollbackRenameFn = typeof hooks.rollbackRenameSync === 'function' ? hooks.rollbackRenameSync : fs.renameSync;
  const rollbackCopyFn = typeof hooks.rollbackCopyFileSync === 'function' ? hooks.rollbackCopyFileSync : fs.copyFileSync;
  const rollbackUnlinkFn = typeof hooks.rollbackUnlinkSync === 'function' ? hooks.rollbackUnlinkSync : fs.unlinkSync;

  const absTarget = path.resolve(targetDir);
  try {
    const st = fs.lstatSync(absTarget);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`Refusing symlink or non-directory targetDir: ${absTarget}`);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
    fs.mkdirSync(absTarget, { recursive: true });
  }

  const protectedPaths = mergeProtectedUserPaths(manifest.protectedUserPaths);
  const stagedMap = normalizeStagedFilesInput(stagedFiles);
  const preservedProtected = [];
  const deployPlan = [];

  for (const rawEntry of manifest.files) {
    if (!rawEntry || typeof rawEntry !== 'object') continue;
    const rel = String(rawEntry.path || '').replace(/\\/g, '/');
    if (!isSafeManagedRelPath(rel)) throw new Error(`Unsafe managed file path in manifest: "${rel}"`);
    if (scope && rawEntry.scope && rawEntry.scope !== 'both' && rawEntry.scope !== scope) continue;
    const entry = {
      path: rel,
      sha256: String(rawEntry.sha256 || '').trim().toLowerCase(),
      size: Number(rawEntry.size),
      required: rawEntry.required !== false,
    };
    const destAbs = resolveUnderRootStrict(absTarget, rel);
    if (isProtectedUserPath(rel, protectedPaths) && (fs.existsSync(destAbs) || !allowSeedProtected)) {
      preservedProtected.push(rel);
      continue;
    }
    const buf = stagedMap.get(rel);
    if (!buf) {
      if (entry.required) throw new Error(`Missing required staged file for manifest entry: "${rel}"`);
      continue;
    }
    deployPlan.push({ entry, destAbs, buf });
  }

  const plannedSet = new Set(deployPlan.map((d) => d.entry.path));
  for (const rel of stagedMap.keys()) {
    if (!plannedSet.has(rel) && isProtectedUserPath(rel, protectedPaths) && !preservedProtected.includes(rel)) {
      preservedProtected.push(rel);
    }
  }

  const obsoletePlan = [];
  const rejectedObsolete = [];
  for (const rawObs of Array.isArray(manifest.obsoletePaths) ? manifest.obsoletePaths : []) {
    const cls = classifyObsoleteCandidate(rawObs, protectedPaths);
    if (!cls.allowed) { rejectedObsolete.push({ path: String(rawObs ?? ''), reason: cls.reason }); continue; }
    if (!plannedSet.has(cls.normalizedPath)) {
      obsoletePlan.push({ relPath: cls.normalizedPath, absPath: resolveUnderRootStrict(absTarget, cls.normalizedPath) });
    }
  }

  const token = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const stagingDir = path.join(absTarget, `.staging-${token}`);
  const rollbackDir = backupDir ? path.join(path.resolve(backupDir), `.rollback-${token}`) : path.join(absTarget, `.rollback-${token}`);
  const committedOps = [];
  const removedObsolete = [];

  const cleanupTemps = ({ keepRollback = false } = {}) => {
    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
    if (!keepRollback) {
      try { fs.rmSync(rollbackDir, { recursive: true, force: true }); } catch {}
    }
  };

  const rollbackCommitted = () => {
    const failedFiles = [];
    for (let i = committedOps.length - 1; i >= 0; i--) {
      const op = committedOps[i];
      try {
        if (op.existed) {
          if (!op.backupAbs || !fs.existsSync(op.backupAbs)) {
            throw new Error(`Missing rollback snapshot for "${op.relPath || op.destAbs}"`);
          }
          fs.mkdirSync(path.dirname(op.destAbs), { recursive: true });
          clearReadOnlyRegularFile(op.destAbs);
          retryFsOp(() => {
            try {
              rollbackRenameFn(op.backupAbs, op.destAbs);
            } catch (renErr) {
              if (hooks.rollbackRenameSync && !hooks.rollbackCopyFileSync && renErr && renErr._noCopyFallback) {
                throw renErr;
              }
              rollbackCopyFn(op.backupAbs, op.destAbs);
            }
          }, retryOpts);
        } else {
          clearReadOnlyRegularFile(op.destAbs);
          if (fs.existsSync(op.destAbs)) retryFsOp(() => rollbackUnlinkFn(op.destAbs), retryOpts);
          pruneEmptyParentDirs(op.destAbs, absTarget);
        }
      } catch (rbErr) {
        failedFiles.push({
          path: op.relPath || op.destAbs,
          destAbs: op.destAbs,
          backupAbs: op.backupAbs || null,
          error: String(rbErr && rbErr.message ? rbErr.message : rbErr),
        });
      }
    }
    return { ok: failedFiles.length === 0, failedFiles };
  };

  try {
    // Stage 1: write same-volume .staging-<token> and verify all SHA-256 digests
    fs.mkdirSync(stagingDir, { recursive: true });
    for (const item of deployPlan) {
      item.stageAbs = resolveUnderRootStrict(stagingDir, item.entry.path);
      fs.mkdirSync(path.dirname(item.stageAbs), { recursive: true });
      fs.writeFileSync(item.stageAbs, item.buf);
    }
    if (typeof hooks.afterStage === 'function') hooks.afterStage({ stagingDir, deployPlan });
    for (const item of deployPlan) {
      const actualSha = hashBoundedInstallFile(item.stageAbs, item.buf.length);
      if (item.buf.length !== item.entry.size || actualSha !== item.entry.sha256) {
        const err = new Error(`SHA256_MISMATCH for "${item.entry.path}": expected ${item.entry.sha256}, got ${actualSha}`);
        err.code = 'SHA256_MISMATCH';
        throw err;
      }
    }

    // Stage 2: snapshot overwritten managed files and obsolete targets to .rollback-<token>
    fs.mkdirSync(rollbackDir, { recursive: true });
    for (const item of deployPlan) {
      assertNoSymlinkRelative(absTarget, item.entry.path);
      let existing = null;
      try { existing = fs.lstatSync(item.destAbs); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; }
      if (existing) {
        if (existing.isSymbolicLink() || !existing.isFile()) throw new Error(`Refusing non-regular target: ${item.destAbs}`);
        item.backupAbs = resolveUnderRootStrict(rollbackDir, item.entry.path);
        fs.mkdirSync(path.dirname(item.backupAbs), { recursive: true });
        fs.copyFileSync(item.destAbs, item.backupAbs);
        item.existed = true;
      } else { item.existed = false; item.backupAbs = null; }
    }
    for (const obs of obsoletePlan) {
      try {
        assertNoSymlinkRelative(absTarget, obs.relPath);
        const st = fs.lstatSync(obs.absPath);
        if (st.isSymbolicLink() || !st.isFile()) {
          rejectedObsolete.push({ path: obs.relPath, reason: st.isSymbolicLink() ? 'symlink' : 'not_regular_file' });
          obs.skip = true;
          continue;
        }
        obs.backupAbs = resolveUnderRootStrict(rollbackDir, obs.relPath);
        fs.mkdirSync(path.dirname(obs.backupAbs), { recursive: true });
        fs.copyFileSync(obs.absPath, obs.backupAbs);
      } catch (e) {
        if (!e || e.code !== 'ENOENT') rejectedObsolete.push({ path: obs.relPath, reason: 'symlink' });
        obs.skip = true;
      }
    }

    // Stage 3: atomic swap into place (with retry backoff) + clean obsoletePaths
    // Publish the daemon version only after its runtime has landed.
    const versionRank = (item) => (item.entry.path === 'package.json' ? 2 : (item.entry.path === 'plugin.json' || item.entry.path === INSTALL_MANIFEST_FILENAME) ? 1 : 0);
    deployPlan.sort((a, b) => versionRank(a) - versionRank(b));
    for (let idx = 0; idx < deployPlan.length; idx++) {
      const item = deployPlan[idx];
      if (typeof hooks.beforeCommitFile === 'function') hooks.beforeCommitFile(item.entry.path, idx, item);
      assertNoSymlinkRelative(absTarget, item.entry.path);
      fs.mkdirSync(path.dirname(item.destAbs), { recursive: true });
      clearReadOnlyRegularFile(item.destAbs);
      retryFsOp(() => renameFn(item.stageAbs, item.destAbs), retryOpts);
      committedOps.push({ relPath: item.entry.path, destAbs: item.destAbs, existed: item.existed, backupAbs: item.backupAbs });
    }
    for (const obs of obsoletePlan) {
      if (obs.skip) continue;
      if (isProtectedUserPath(obs.relPath, protectedPaths)) {
        rejectedObsolete.push({ path: obs.relPath, reason: 'protected_user_path' });
        continue;
      }
      assertNoSymlinkRelative(absTarget, obs.relPath);
      const cur = fs.lstatSync(obs.absPath);
      if (cur.isSymbolicLink() || !cur.isFile()) {
        rejectedObsolete.push({ path: obs.relPath, reason: 'symlink' });
        continue;
      }
      clearReadOnlyRegularFile(obs.absPath);
      retryFsOp(() => unlinkFn(obs.absPath), retryOpts);
      committedOps.push({ relPath: obs.relPath, destAbs: obs.absPath, existed: true, backupAbs: obs.backupAbs });
      removedObsolete.push(obs.relPath);
      pruneEmptyParentDirs(obs.absPath, absTarget);
    }

    // Stage 4: integrity verification
    if (typeof hooks.beforeVerify === 'function') hooks.beforeVerify({ targetDir: absTarget, deployPlan });
    for (const item of deployPlan) {
      const diskSha = hashBoundedInstallFile(item.destAbs, item.buf.length);
      if (diskSha !== item.entry.sha256) {
        const err = new Error(`POST_COMMIT_VERIFY_FAILED for "${item.entry.path}": expected ${item.entry.sha256}, got ${diskSha}`);
        err.code = 'POST_COMMIT_VERIFY_FAILED';
        throw err;
      }
    }

    cleanupTemps({ keepRollback: false });
    return {
      ok: true,
      appliedFiles: deployPlan.map((d) => d.entry.path),
      preservedProtected,
      removedObsolete,
      rejectedObsolete,
      verifiedCount: deployPlan.length,
    };
  } catch (err) {
    const rollbackResult = rollbackCommitted();
    const rollbackOk = rollbackResult.ok;
    // Never delete .rollback-<token> if any file failed to restore, preserving forensic/manual recovery state
    cleanupTemps({ keepRollback: !rollbackOk });
    if (err && typeof err === 'object') {
      err.rolledBack = rollbackOk;
      err.rollbackResult = rollbackResult;
      if (!rollbackOk) {
        err.rollbackBackupDir = rollbackDir;
        const failedNames = rollbackResult.failedFiles.map((f) => f.path).join(', ');
        err.message = `${err.message} [ROLLBACK INCOMPLETE: failed to restore ${failedNames}; backup preserved at ${rollbackDir}]`;
      }
    }
    throw err;
  }
}

module.exports = {
  INSTALL_MANIFEST_FILENAME,
  INSTALL_MANIFEST_SCHEMA_VERSION,
  INSTALL_MANIFEST_LAYOUT_VERSION,
  VALID_SCOPES,
  PROTECTED_USER_PATHS,
  USER_OWNED_ASSET_PATHS,
  PURGE_DATA_FILES,
  DEFAULT_OBSOLETE_PATHS,
  DEFAULT_SYNC_SUBDIRS,
  SYNC_SUBDIRS: DEFAULT_SYNC_SUBDIRS,
  SYNC_SRC_ALLOWED_EXTS,
  ATOMIC_UPGRADE_RETRY_BACKOFFS_MS,
  computeBufferSha256,
  computeFileSha256,
  isSafeManagedRelPath,
  shouldExcludeSyncRelPath,
  normalizeSyncSubdirs,
  collectManagedSubdirFiles,
  isProtectedUserPath,
  mergeProtectedUserPaths,
  classifyObsoleteCandidate,
  buildInstallManifest,
  readInstallManifestFromDir,
  applyManifestAtomicUpgrade,
};
