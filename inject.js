// Inject AGY Prism Studio into Antigravity windows over CDP (--watch for daemon hot-reload).
const fs = require('fs'), path = require('path');
const cdpMod = require('./cdp');
const ensurePartBind = (...a) => (typeof cdpMod.ensurePartitionsBinding === 'function' ? cdpMod.ensurePartitionsBinding(...a) : Promise.resolve(false));
const rmPartBind = (...a) => (typeof cdpMod.removePartitionsBinding === 'function' ? cdpMod.removePartitionsBinding(...a) : Promise.resolve());
const handlePartitionsBindingCall = (...a) => (typeof cdpMod.handlePartitionsBindingCall === 'function' ? cdpMod.handlePartitionsBindingCall(...a) : Promise.resolve(false));
const {
  PORT_FILE,
  PID_FILE,
  CONFIG_FILE,
  SETTING_BINDING,
  LEGACY_SETTING_BINDING,
  OMNI_BINDING,
  SIDEBAR_BINDING,
  INLINE_DIFF_BINDING,
  PARTITIONS_BINDING,
  validateConfigEntry,
  reconcileConfigAliases,
  isEligibleTarget,
  readConfig,
  writeConfig,
  readProjectPartitionsData,
  writeProjectPartitionsData,
  readPidFromLockFile,
  isExpectedDaemonProcess,
  readPort,
  listPages,
  CdpSession,
  buildInjectExpression,
  buildConfigRefreshExpression,
  buildOmniClientExpression,
  buildSidebarStudioExpression,
  buildInlineDiffInjectExpression,
  INLINE_DIFF_REMOVE_EXPRESSION,
  shouldEnablePeriodicPicker,
  buildPeriodicPickerExpression,
  PERIODIC_PICKER_REMOVE_EXPRESSION,
  buildSettingsChannelExpression,
  shouldEnableMascot,
  buildMascotChannelExpression,
  MASCOT_REMOVE_EXPRESSION,
} = cdpMod;

const FALLBACK_INLINE_DIFF_REMOVE_EXPRESSION =
  "(() => { try { window.__agPrismInlineDiff?.destroy?.(); } catch {} try { document.getElementById('ag-prism-inline-diff-css')?.remove(); } catch {} try { document.querySelectorAll('.ag-cs-inline-diff-box, .ag-cs-diff-ctx-menu').forEach((n) => n.remove()); } catch {} for (const k of ['__agPrismInlineDiff','__agPrismInlineDiffFactory','__agPrismInlineDiffResolve','__agPrismResolveInlineDiff']) { try { delete window[k]; } catch {} try { delete globalThis[k]; } catch {} } return { ok: true, status: 'off' }; })()";
const INLINE_DIFF_MAX_PAYLOAD_BYTES = 16384;
const INLINE_DIFF_MAX_URI_LENGTH = 2048;

// All deferred registry channels not handled explicitly above (Ch7, Ch11-Ch17) derive from cdp.CHANNEL_REGISTRY SSOT
function getRuntimeRegistryChannels(mod) {
  return Array.isArray(mod?.CHANNEL_REGISTRY)
    ? mod.CHANNEL_REGISTRY.filter(
        (ch) =>
          ch &&
          (ch.tier === 'runtime' ||
            ch.id === 'wallpaper' ||
            ch.id === 'suggester' ||
            ch.id === 'homeStudio' ||
            ch.id === 'projectPartitions')
      )
    : [];
}
function buildRuntimeChannelBundleMap(mod, cfg, cacheOpts = null) {
  return getRuntimeRegistryChannels(mod).map((ch) => {
    const f = ch.fields || {};
    const enabled = typeof ch.shouldEnable === 'function' ? Boolean(ch.shouldEnable(cfg)) : false;
    const expr = enabled && typeof ch.build === 'function' ? (cacheOpts ? ch.build(cfg, cacheOpts) : ch.build(cfg)) : '';
    const mountGlobal = typeof ch.mountGlobal === 'string' ? ch.mountGlobal : '';
    return { id: ch.id, scriptKey: f.scriptField, mountedKey: f.mountedField, mountGlobal, enabled, expr: expr || '', removeExpr: ch.teardown || '' };
  });
}
function buildChannelProbeCheck(id, mg) {
  const c = [];
  if (mg && /^[A-Za-z_$][\w$]*$/.test(mg)) c.push(`w.${mg}||g.${mg}`);
  if (id === 'projectPartitions') c.push('d?.getElementById?.("ag-prism-project-partitions-css")||d?.getElementById?.("ag-prism-partitions-css")');
  else if (id === 'periodicPicker') c.push('w.__agPrismPeriodicStub||g.__agPrismPeriodicStub');
  return c.length ? `Boolean(${c.join('||')})` : 'true';
}
async function evalBatchProbe(session, checks) {
  if (!checks.length) return null;
  const b = checks.map(([i, m]) => `${JSON.stringify(String(i))}:${buildChannelProbeCheck(i, m)}`).join(',');
  const p = await session.evaluate(`(()=>{const w=typeof window!=="undefined"?window:{},g=typeof globalThis!=="undefined"?globalThis:{},d=typeof document!=="undefined"?document:null;return{__probe:true,active:{${b}}};})()`).catch(() => null);
  return p && p.__probe === true && p.active && typeof p.active === 'object' ? p.active : null;
}
async function applyRuntimeChannelsOnce(session, mod, cfg, cacheOpts = null, extraChecks = null) {
  const disabled = [];
  for (const item of buildRuntimeChannelBundleMap(mod, cfg, cacheOpts)) {
    if (item.expr) await session.evaluate(item.expr).catch(() => {});
    else if (!item.enabled && item.removeExpr) disabled.push(item);
  }
  const checks = disabled.map((it) => [it.id, it.mountGlobal]);
  if (Array.isArray(extraChecks)) for (const x of extraChecks) checks.push(x);
  const active = await evalBatchProbe(session, checks);
  for (const item of disabled) if (!active || active[item.id] === true) await session.evaluate(item.removeExpr).catch(() => {});
  return active;
}
async function evalRuntimeChannelsOnEntry(entry, items, probe = null) {
  for (const item of items) {
    if (item.expr && item.enabled) {
      const res = await entry.session.evaluate(item.expr).catch(() => null);
      if (res && res.ok) entry[item.mountedKey] = !res.skippedByLiveCfg;
    } else if (!item.enabled && (entry[item.scriptKey] || entry[item.mountedKey] || (probe && (!probe.ok || probe.active[item.id] === true)))) {
      const rm = item.removeExpr ? await entry.session.evaluate(item.removeExpr).catch(() => null) : { ok: true };
      if (rm) entry[item.mountedKey] = false;
    }
  }
}
async function syncEntryNewDocScript(entry, prop, source) {
  if (entry[prop]) {
    const rmOk = await entry.session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: entry[prop] }).then(() => true, () => false);
    if (!rmOk && !source) return entry[prop];
    if (rmOk) entry[prop] = null;
  }
  if (!source) return null;
  const add = await entry.session.send('Page.addScriptToEvaluateOnNewDocument', { source }).catch(() => null);
  if (add && add.identifier) entry[prop] = add.identifier;
  return entry[prop];
}
async function syncRuntimeChannelScriptsOnEntry(entry, items) {
  for (const item of items) {
    await syncEntryNewDocScript(entry, item.scriptKey, item.expr && item.enabled ? item.expr : '');
  }
}
async function clearAllEntryScripts(entry, mod = cdpMod) {
  const regKeys = Array.isArray(mod?.CHANNEL_REGISTRY)
    ? mod.CHANNEL_REGISTRY.map((c) => c?.fields?.scriptField).filter(Boolean)
    : ['omniScriptId', 'sidebarScriptId', 'inlineDiffScriptId', 'periodicPickerScriptId', 'mascotScriptId'];
  for (const key of ['scriptId', ...regKeys]) {
    if (entry[key]) {
      await entry.session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: entry[key] }).catch(() => {});
      entry[key] = null;
    }
  }
  for (const ch of getRuntimeRegistryChannels(mod)) {
    if (ch.fields?.mountedField) entry[ch.fields.mountedField] = false;
  }
}

async function removePrivilegedBindings(entry, sidebarBinding = SIDEBAR_BINDING, partitionsBinding = PARTITIONS_BINDING, forceInlineDiff = false) {
  for (const [flag, bName] of [
    ['settingBindingAdded', SETTING_BINDING],
    ['legacySettingBindingAdded', LEGACY_SETTING_BINDING],
    ['omniBindingAdded', OMNI_BINDING],
    ['sidebarBindingAdded', sidebarBinding],
    ['inlineDiffBindingAdded', INLINE_DIFF_BINDING],
  ]) {
    if (bName && (entry[flag] || (forceInlineDiff && bName === INLINE_DIFF_BINDING))) {
      await entry.session.send('Runtime.removeBinding', { name: bName }).catch(() => {});
      entry[flag] = false;
    }
  }
  await rmPartBind(entry.session, entry, partitionsBinding);
}
async function syncInlineDiffOnEntry(entry, expr, hash, removeExpr, { skipIfFresh = false, hadPrev = false, resetOnFail = false } = {}) {
  if (expr) {
    if (INLINE_DIFF_BINDING && !entry.inlineDiffBindingAdded) {
      await entry.session.send('Runtime.addBinding', { name: INLINE_DIFF_BINDING }).catch(() => {});
      entry.inlineDiffBindingAdded = true;
    }
    if (skipIfFresh && (entry.inlineDiffSkipped || (entry.inlineDiffMounted && entry.inlineDiffScriptId && entry.lastInlineDiffHash === hash))) return;
    const idRes = await entry.session.evaluate(expr).catch(() => null);
    const idSkipped = Boolean(idRes && typeof idRes.status === 'string' && idRes.status.startsWith('skipped-'));
    if (idRes && idRes.ok) {
      entry.inlineDiffMounted = true;
      entry.inlineDiffSkipped = false;
      entry.lastInlineDiffHash = hash;
    } else if (idSkipped) {
      entry.inlineDiffMounted = false;
      entry.inlineDiffSkipped = true;
      entry.lastInlineDiffHash = hash;
      if (idRes.status === 'skipped-non-host' && INLINE_DIFF_BINDING) {
        await entry.session.send('Runtime.removeBinding', { name: INLINE_DIFF_BINDING }).catch(() => {});
        entry.inlineDiffBindingAdded = false;
      }
    } else if (resetOnFail) {
      entry.inlineDiffMounted = false;
      entry.inlineDiffSkipped = false;
      entry.lastInlineDiffHash = '';
    }
    return;
  }
  if (entry.inlineDiffBindingAdded && INLINE_DIFF_BINDING) {
    await entry.session.send('Runtime.removeBinding', { name: INLINE_DIFF_BINDING }).catch(() => {});
    entry.inlineDiffBindingAdded = false;
  }
  if (hadPrev || entry.inlineDiffScriptId || entry.inlineDiffMounted) {
    if (removeExpr) await entry.session.evaluate(removeExpr).catch(() => {});
    entry.inlineDiffMounted = false;
    entry.inlineDiffSkipped = false;
    entry.lastInlineDiffHash = '';
  }
}
const isInlineDiffEnabledForConfig = (cfg) => cfg?.inlineDiffModule !== 'off' && cfg?.inlineDiffModule !== false;
const WATCH = process.argv.includes('--watch'), LOG_FILE = path.join(__dirname, 'watch.log'), NO_REPO_CACHE = !!process?.env?.NODE_TEST_CONTEXT || !!fs?.existsSync?.(path.join(__dirname, '.git')), PERIODIC_PICKER_CACHE_OPTS = Object.freeze(NO_REPO_CACHE ? { noDiskCache: true } : { cachePath: path.join(__dirname, '.bundle-cache.json') });

const SECRET_TOKEN_RE =
  /(sk-[A-Za-z0-9_\-]{6,}|AIza[A-Za-z0-9_\-]{12,}|xai-[A-Za-z0-9_\-]{8,}|ghp_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|Bearer\s+[A-Za-z0-9._\-]{8,})/gi;
const URL_SECRET_QUERY_RE = /([?&](?:token|auth|signature|key|secret)=)[^&\s#"']+/gi;

function sanitizeSecretText(t) {
  let o = String(t || '').replace(/https?:\/\/[^/\s:@]+:[^/\s@]+@/gi, 'https://***@').replace(URL_SECRET_QUERY_RE, '$1<REDACTED>').replace(SECRET_TOKEN_RE, '***REDACTED***');
  const h = String(process.env?.USERPROFILE || process.env?.HOME || '').replace(/[\\/]+$/, '');
  if (h.length > 3) o = o.replace(new RegExp([...new Set([h.replace(/\//g, '\\'), h.replace(/\\/g, '/')])].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), process.platform === 'win32' ? 'gi' : 'g'), '<USER_HOME>');
  return o;
}
function writeFileAtomicExclusiveNoSymlinkSync(targetPath, content, mode = 0o600) {
  if (typeof fs.lstatSync !== 'function' || typeof fs.renameSync !== 'function') {
    fs.writeFileSync(targetPath, content, { encoding: 'utf8', mode });
    return;
  }
  const resolved = path.resolve(targetPath);
  const dir = path.dirname(resolved);
  const dirSt = fs.lstatSync(dir);
  if (dirSt.isSymbolicLink() || !dirSt.isDirectory()) throw new Error('Refusing symlink parent directory');
  try {
    const curSt = fs.lstatSync(resolved);
    if (curSt.isSymbolicLink()) throw new Error('Refusing symlink target');
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  const nonce =
    globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const tmp = path.join(dir, `.${path.basename(resolved)}.${process.pid}.${nonce}.tmp`);
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', mode, flag: 'wx' });
    fs.renameSync(tmp, resolved);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}
function log(...a) {
  const l = sanitizeSecretText(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  console.log(l);
  if (WATCH) {
    try {
      const st = typeof fs.existsSync === 'function' && typeof fs.lstatSync === 'function' && fs.existsSync(LOG_FILE)
        ? fs.lstatSync(LOG_FILE)
        : null;
      if (!st || (!st.isSymbolicLink() && st.isFile())) {
        fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${l}\n`, { encoding: 'utf8', mode: 0o600 });
      }
    } catch {}
  }
}

const shortTitle = (p) => { const t = sanitizeSecretText(p.title || p.url || ''); return t.length > 60 ? t.slice(0, 57) + '...' : t; };
const serializeJsonForEval = (v) => String(JSON.stringify(v === undefined ? null : v)).replace(/[<>/\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
// Route large payloads (>4 KiB) via V8 C++ JSON.parse fast path to avoid parsing huge object literals on renderer main thread
const formatJsonArgForEval = (v) => {
  const safeJson = serializeJsonForEval(v);
  return safeJson.length > 4096 ? `JSON.parse(${serializeJsonForEval(safeJson)})` : safeJson;
};

function updateConfigBatch(entriesObj) {
  if (!entriesObj || typeof entriesObj !== 'object' || Array.isArray(entriesObj)) return false;
  const patch = {};
  let count = 0;
  for (const [k, v] of Object.entries(entriesObj)) {
    if (validateConfigEntry(k, v)) {
      patch[k] = v;
      count += 1;
    }
  }
  if (count === 0) return false;
  const reconciledPatch = typeof reconcileConfigAliases === 'function' ? reconcileConfigAliases(patch) : patch;
  const next = { ...readConfig(), ...reconciledPatch };
  writeConfig(next);
  return true;
}

function updateConfigSetting(key, value) {
  return updateConfigBatch({ [key]: value });
}

function createFastConfigRefreshBroadcaster({
  attached,
  readConfig: readCfg = readConfig,
  buildInjectExpression: buildInj = buildInjectExpression,
  buildConfigRefreshExpression: buildRefresh = buildConfigRefreshExpression,
  buildOmniClientExpression: buildOmni = buildOmniClientExpression,
  buildSidebarStudioExpression: buildSidebar = buildSidebarStudioExpression,
  getInlineDiffHooks = () => ({
    buildExpression: buildInlineDiffInjectExpression,
    removeExpression: INLINE_DIFF_REMOVE_EXPRESSION || FALLBACK_INLINE_DIFF_REMOVE_EXPRESSION,
  }),
  shouldEnablePeriodicPicker: shouldPeriodicPicker = shouldEnablePeriodicPicker,
  buildPeriodicPickerExpression: buildPeriodicPicker = (cfg) =>
    buildPeriodicPickerExpression(cfg, PERIODIC_PICKER_CACHE_OPTS),
  periodicPickerRemoveExpression = PERIODIC_PICKER_REMOVE_EXPRESSION,
  shouldEnableMascot: shouldMascot = undefined,
  buildMascotChannelExpression: buildMascot = undefined,
  mascotRemoveExpression = MASCOT_REMOVE_EXPRESSION,
  getOmniServerInfo = () => null,
  getSidebarServiceReady = () => false,
  sidebarBinding = SIDEBAR_BINDING,
  ensureSidebarBinding = async () => false,
  partitionsBinding = PARTITIONS_BINDING,
  ensurePartitionsBinding = async () => false,
  getRuntimeChannelCdp = undefined,
  onExpressionsUpdated = null,
} = {}) {
  const useDefaultMascot = buildInj === buildInjectExpression && shouldMascot === undefined && buildMascot === undefined;
  const resolveRuntimeCdp = typeof getRuntimeChannelCdp === 'function' ? getRuntimeChannelCdp : (buildInj === buildInjectExpression ? () => cdpMod : null);
  const resolveShouldMascot =
    typeof shouldMascot === 'function'
      ? shouldMascot
      : useDefaultMascot || typeof buildMascot === 'function'
        ? shouldEnableMascot
        : null;
  const resolveBuildMascot =
    typeof buildMascot === 'function'
      ? buildMascot
      : useDefaultMascot || typeof shouldMascot === 'function'
        ? (cfg) => buildMascotChannelExpression(cfg, PERIODIC_PICKER_CACHE_OPTS)
        : null;
  return async function broadcastFastConfigRefresh() {
    const perEntryAck = new Map();
    for (const entry of attached.values()) {
      if (!entry || entry.session.closed) continue;
      const ack = Number.isSafeInteger(entry.pendingAckEpoch) && entry.pendingAckEpoch > 0 ? entry.pendingAckEpoch : 0;
      entry.pendingAckEpoch = 0;
      perEntryAck.set(entry, ack);
    }
    const cfgNow = typeof readCfg === 'function' ? readCfg() : {};
    const omniEnabled = cfgNow?.omniModule !== 'off';
    const sidebarEnabled = cfgNow?.sidebarStudio === 'on';
    const expr = buildInj();
    const omniExpr =
      omniEnabled && typeof buildOmni === 'function'
        ? buildOmni(getOmniServerInfo())
        : '';
    const sidebarExpr =
      sidebarEnabled && typeof buildSidebar === 'function'
        ? buildSidebar({ binding: sidebarBinding, serviceReady: Boolean(getSidebarServiceReady()) })
        : '';
    const inlineDiffHooks = getInlineDiffHooks() || {};
    const inlineDiffEnabled = isInlineDiffEnabledForConfig(cfgNow);
    const inlineDiffExpr =
      inlineDiffEnabled && typeof inlineDiffHooks.buildExpression === 'function'
        ? inlineDiffHooks.buildExpression(cfgNow)
        : '';
    const inlineDiffHashMatch = inlineDiffExpr ? /const targetHash = "([^"]+)"/.exec(inlineDiffExpr) : null;
    const inlineDiffHash = inlineDiffHashMatch ? inlineDiffHashMatch[1] : inlineDiffExpr;
    const inlineDiffRemoveExpr = inlineDiffHooks.removeExpression || FALLBACK_INLINE_DIFF_REMOVE_EXPRESSION;
    const periodicPickerEnabled = typeof shouldPeriodicPicker === 'function' ? shouldPeriodicPicker(cfgNow) : false;
    const periodicPickerExpr =
      periodicPickerEnabled && typeof buildPeriodicPicker === 'function'
        ? buildPeriodicPicker(cfgNow)
        : '';
    const mascotEnabled = typeof resolveShouldMascot === 'function' ? Boolean(resolveShouldMascot(cfgNow)) : false;
    const mascotExpr =
      mascotEnabled && typeof resolveBuildMascot === 'function'
        ? resolveBuildMascot(cfgNow)
        : '';
    const rtCdp = typeof resolveRuntimeCdp === 'function' ? resolveRuntimeCdp() : null;
    const runtimeChannelItems = rtCdp ? buildRuntimeChannelBundleMap(rtCdp, cfgNow, PERIODIC_PICKER_CACHE_OPTS) : [];
    if (typeof onExpressionsUpdated === 'function') {
      onExpressionsUpdated({ expr, omniExpr, sidebarExpr, inlineDiffExpr, periodicPickerExpr, mascotExpr });
    }
    const canFastRefresh = typeof buildRefresh === 'function';
    const baseRefreshExpr = canFastRefresh ? buildRefresh() : null;
    for (const entry of attached.values()) {
      if (!entry || entry.session.closed) continue;
      try {
        await ensureSidebarBinding(entry.session, entry, cfgNow);
        await ensurePartitionsBinding(entry.session, entry, cfgNow);
        const entryAck = perEntryAck.get(entry) || 0;
        const refreshExpr =
          canFastRefresh && entryAck > 0
            ? buildRefresh(null, { __ackEpoch: entryAck })
            : baseRefreshExpr;
        if (refreshExpr) {
          const fast = await entry.session.evaluate(refreshExpr).catch(() => null);
          if (fast && fast.refreshed) {
            if (omniEnabled && omniExpr && !fast.skippedStale) await entry.session.evaluate(omniExpr).catch(() => {});
            if (sidebarEnabled && sidebarExpr && !fast.skippedStale) await entry.session.evaluate(sidebarExpr).catch(() => {});
            if (!fast.skippedStale) {
              await syncInlineDiffOnEntry(entry, inlineDiffExpr, inlineDiffHash, inlineDiffRemoveExpr, { skipIfFresh: true });
              if (periodicPickerExpr && periodicPickerEnabled) {
                const ppRes = await entry.session.evaluate(periodicPickerExpr).catch(() => null);
                if (ppRes && ppRes.ok) entry.periodicPickerMounted = true;
              } else if (!periodicPickerEnabled && (entry.periodicPickerScriptId || entry.periodicPickerMounted)) {
                if (periodicPickerRemoveExpression) await entry.session.evaluate(periodicPickerRemoveExpression).catch(() => {});
                entry.periodicPickerMounted = false;
              }
              if (mascotExpr && mascotEnabled) {
                const mRes = await entry.session.evaluate(mascotExpr).catch(() => null);
                if (mRes && mRes.ok) entry.mascotMounted = true;
              } else if (!mascotEnabled && (entry.mascotScriptId || entry.mascotMounted)) {
                if (mascotRemoveExpression) await entry.session.evaluate(mascotRemoveExpression).catch(() => {});
                entry.mascotMounted = false;
              }
              if (runtimeChannelItems.length) await evalRuntimeChannelsOnEntry(entry, runtimeChannelItems);
            }
          } else {
            const reRes = await entry.session.evaluate(expr).catch(() => null);
            entry.sidebarHostVerified = Boolean(reRes && reRes.status === 'ok');
            if (reRes && reRes.status === 'skipped-non-host') {
              await removePrivilegedBindings(entry, sidebarBinding, partitionsBinding, true);
              entry.inlineDiffMounted = false;
              entry.inlineDiffSkipped = true;
              continue;
            }
            await ensurePartitionsBinding(entry.session, entry, cfgNow);
            if (omniEnabled && omniExpr) await entry.session.evaluate(omniExpr).catch(() => {});
            if (sidebarEnabled && sidebarExpr) await entry.session.evaluate(sidebarExpr).catch(() => {});
            await syncInlineDiffOnEntry(entry, inlineDiffExpr, inlineDiffHash, inlineDiffRemoveExpr);
            if (periodicPickerExpr && periodicPickerEnabled) {
              const ppRes = await entry.session.evaluate(periodicPickerExpr).catch(() => null);
              if (ppRes && ppRes.ok) entry.periodicPickerMounted = true;
            } else if (!periodicPickerEnabled && (entry.periodicPickerScriptId || entry.periodicPickerMounted)) {
              if (periodicPickerRemoveExpression) await entry.session.evaluate(periodicPickerRemoveExpression).catch(() => {});
              entry.periodicPickerMounted = false;
            }
            if (mascotExpr && mascotEnabled) {
              const mRes = await entry.session.evaluate(mascotExpr).catch(() => null);
              if (mRes && mRes.ok) entry.mascotMounted = true;
            } else if (!mascotEnabled && (entry.mascotScriptId || entry.mascotMounted)) {
              if (mascotRemoveExpression) await entry.session.evaluate(mascotRemoveExpression).catch(() => {});
              entry.mascotMounted = false;
            }
            if (runtimeChannelItems.length) await evalRuntimeChannelsOnEntry(entry, runtimeChannelItems);
          }
        }
        await syncEntryNewDocScript(entry, 'scriptId', expr);
        await syncEntryNewDocScript(entry, 'omniScriptId', omniEnabled && omniExpr ? omniExpr : '');
        await syncEntryNewDocScript(entry, 'sidebarScriptId', sidebarEnabled && sidebarExpr ? sidebarExpr : '');
        if (await syncEntryNewDocScript(entry, 'inlineDiffScriptId', inlineDiffExpr || '')) {
          entry.lastInlineDiffHash = inlineDiffHash;
        }
        await syncEntryNewDocScript(entry, 'periodicPickerScriptId', periodicPickerExpr && periodicPickerEnabled ? periodicPickerExpr : '');
        await syncEntryNewDocScript(entry, 'mascotScriptId', mascotExpr && mascotEnabled ? mascotExpr : '');
        if (runtimeChannelItems.length) await syncRuntimeChannelScriptsOnEntry(entry, runtimeChannelItems);
      } catch {}
    }
  };
}

async function injectOnce() {
  const port = readPort();
  if (!port) {
    throw new Error(`Không tìm thấy tệp cổng gỡ lỗi, Antigravity có thể chưa chạy: ${PORT_FILE}`);
  }
  let pages;
  try {
    pages = await listPages(port);
  } catch {
    throw new Error(`Cổng ${port} không phản hồi: hãy bảo đảm Antigravity đang chạy`);
  }
  const targets = pages.filter(isEligibleTarget);
  if (targets.length === 0) throw new Error('Không tìm thấy trang cửa sổ Antigravity');

  log(`[+] Cổng gỡ lỗi ${port}, phát hiện ${targets.length} cửa sổ`);
  const cfgNow = typeof readConfig === 'function' ? readConfig() : {};
  const omniEnabled = cfgNow?.omniModule !== 'off';
  const sidebarEnabled = cfgNow?.sidebarStudio === 'on';
  const expr = buildInjectExpression();
  const omniExpr = omniEnabled && typeof buildOmniClientExpression === 'function' ? buildOmniClientExpression(null) : '';
  const sidebarExpr =
    sidebarEnabled && typeof buildSidebarStudioExpression === 'function'
      ? buildSidebarStudioExpression({ binding: SIDEBAR_BINDING })
      : '';
  const inlineDiffEnabled = isInlineDiffEnabledForConfig(cfgNow);
  const inlineDiffExpr =
    inlineDiffEnabled && typeof buildInlineDiffInjectExpression === 'function'
      ? buildInlineDiffInjectExpression(cfgNow)
      : '';
  const periodicPickerEnabled =
    typeof shouldEnablePeriodicPicker === 'function' ? shouldEnablePeriodicPicker(cfgNow) : true;
  const periodicPickerExpr =
    periodicPickerEnabled && typeof buildPeriodicPickerExpression === 'function'
      ? buildPeriodicPickerExpression(cfgNow, PERIODIC_PICKER_CACHE_OPTS)
      : '';
  const settingsExpr =
    typeof buildSettingsChannelExpression === 'function'
      ? buildSettingsChannelExpression(cfgNow, PERIODIC_PICKER_CACHE_OPTS)
      : '';
  const mascotEnabled =
    typeof shouldEnableMascot === 'function' ? shouldEnableMascot(cfgNow) : cfgNow?.mascot !== 'off';
  const mascotExpr =
    mascotEnabled && typeof buildMascotChannelExpression === 'function'
      ? buildMascotChannelExpression(cfgNow, PERIODIC_PICKER_CACHE_OPTS)
      : '';
  for (const page of targets) {
    let session = null;
    try {
      session = await CdpSession.connect(page.webSocketDebuggerUrl);
      const res = await session.evaluate(expr);
      await applyRuntimeChannelsOnce(session, cdpMod, cfgNow, PERIODIC_PICKER_CACHE_OPTS);
      if (settingsExpr) {
        await session.evaluate(settingsExpr).catch(() => {});
      }
      if (mascotExpr) {
        await session.evaluate(mascotExpr).catch(() => {});
      } else if (!mascotEnabled && MASCOT_REMOVE_EXPRESSION) {
        await session.evaluate(MASCOT_REMOVE_EXPRESSION).catch(() => {});
      }
      if (omniExpr) {
        await session.evaluate(omniExpr).catch(() => {});
      }
      if (sidebarExpr) {
        await session.evaluate(sidebarExpr).catch(() => {});
      }
      if (inlineDiffExpr) {
        await session.evaluate(inlineDiffExpr).catch(() => {});
      } else if (!inlineDiffEnabled && INLINE_DIFF_REMOVE_EXPRESSION) {
        await session.evaluate(INLINE_DIFF_REMOVE_EXPRESSION).catch(() => {});
      }
      if (periodicPickerExpr) {
        await session.evaluate(periodicPickerExpr).catch(() => {});
      } else if (!periodicPickerEnabled && PERIODIC_PICKER_REMOVE_EXPRESSION) {
        await session.evaluate(PERIODIC_PICKER_REMOVE_EXPRESSION).catch(() => {});
      }
      log(`[✓] ${shortTitle(page)} (agy-prism-studio ${res.version} · Trạng thái: ${res.status})`);
    } catch (err) {
      log(`[!] Bỏ qua cửa sổ lỗi ${shortTitle(page)}: ${err.message}`);
    } finally {
      if (session) session.close();
    }
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function acquireLock(onSignal) {
  try {
    const pid =
      typeof readPidFromLockFile === 'function'
        ? readPidFromLockFile(PID_FILE)
        : parseInt(fs.readFileSync(PID_FILE, 'utf8'), 10);
    if (pid && pid !== process.pid && isAlive(pid)) {
      const isDaemon = typeof isExpectedDaemonProcess === 'function' ? isExpectedDaemonProcess(pid) : true;
      if (isDaemon) {
        console.error(`[!] Daemon đang chạy (PID ${pid}). Để khởi động lại, hãy chạy remove.js trước`);
        process.exit(1);
      }
    }
  } catch {}
  writeFileAtomicExclusiveNoSymlinkSync(PID_FILE, String(process.pid), 0o600);
  const release = () => {
    try {
      if (readPidFromLockFile(PID_FILE) === process.pid) {
        fs.unlinkSync(PID_FILE);
      }
    } catch {}
  };
  process.on('exit', release);
  const sigHandler = typeof onSignal === 'function' ? onSignal : () => process.exit(0);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
    process.on(sig, sigHandler);
  }
}

async function watch() {
  let omniServer = null;
  let sidebarService = null;
  let shuttingDown = false;
  const shutdownWatch = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try { sidebarService?.dispose?.(); } catch {}
    const timer = setTimeout(() => process.exit(0), 1500);
    timer.unref?.();
    Promise.resolve()
      .then(() => (omniServer ? omniServer.stop() : null))
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer);
        process.exit(0);
      });
  };
  acquireLock(shutdownWatch);
  try {
    writeFileAtomicExclusiveNoSymlinkSync(LOG_FILE, '', 0o600);
  } catch {}
  log(`[*] Đã khởi động chế độ daemon AGY Prism Studio (PID ${process.pid}), kiểm tra cửa sổ mỗi 2 giây`);

  const attached = new Map();
  try {
    const omniMod = await import('./vendor/omni-viewer/omni-server.mjs');
    if (omniMod && typeof omniMod.OmniServer === 'function') {
      omniServer = new omniMod.OmniServer({ rootDir: __dirname });
      await omniServer.start();
    }
  } catch (err) {
    log(`[!] Đã bỏ qua khởi động cổng streaming Omni: ${err.message}`);
  }

  try {
    const sidebarMod = await import('./vendor/sidebar-studio/sidebar-service.mjs');
    const Ctor = sidebarMod && (sidebarMod.SidebarStudioService || sidebarMod.default);
    if (typeof Ctor === 'function') {
      let hostAdapter = null;
      try {
        const adapterMod = await import('./vendor/sidebar-studio/live-host-adapter.mjs');
        if (typeof adapterMod?.createLiveHostAdapter === 'function') {
          hostAdapter = adapterMod.createLiveHostAdapter({
            logger: (m) => log(m),
            evaluateInHost: async (evalExpr, timeoutMs = 4500) => {
              for (const ent of attached.values()) {
                if (ent && ent.session && !ent.session.closed && ent.sidebarHostVerified === true) {
                  return ent.session.evaluate(evalExpr, true, timeoutMs);
                }
              }
              return { ok: false, error: 'no-verified-host-window' };
            },
          });
        }
      } catch {}
      sidebarService = new Ctor({ logger: (m) => log(m), hostAdapter });
      process.on('exit', () => {
        if (shuttingDown) return;
        try {
          if (typeof sidebarService?.dispose === 'function') sidebarService.dispose();
        } catch {}
      });
    }
  } catch (err) {
    log(`[!] Đã bỏ qua khởi động dịch vụ backend Sidebar Studio: ${err.message}`);
  }

  const initCfg = readConfig();
  let activeRuntimeCdp = cdpMod;
  let expr = buildInjectExpression();
  let omniExpr =
    initCfg?.omniModule !== 'off' && typeof buildOmniClientExpression === 'function'
      ? buildOmniClientExpression(omniServer ? omniServer.getServerInfo() : null)
      : '';
  let sidebarExpr =
    initCfg?.sidebarStudio === 'on' && typeof buildSidebarStudioExpression === 'function'
      ? buildSidebarStudioExpression({ binding: SIDEBAR_BINDING, serviceReady: Boolean(sidebarService) })
      : '';
  let activeBuildInlineDiffExpression = buildInlineDiffInjectExpression;
  let activeInlineDiffRemoveExpression = INLINE_DIFF_REMOVE_EXPRESSION || FALLBACK_INLINE_DIFF_REMOVE_EXPRESSION;
  let inlineDiffExpr =
    isInlineDiffEnabledForConfig(initCfg) && typeof activeBuildInlineDiffExpression === 'function'
      ? activeBuildInlineDiffExpression(initCfg)
      : '';
  let periodicPickerExpr =
    typeof buildPeriodicPickerExpression === 'function'
      ? buildPeriodicPickerExpression(initCfg, PERIODIC_PICKER_CACHE_OPTS)
      : '';
  let _lazyReadSafeInlineDiff = null;
  async function loadReadSafeInlineDiff() {
    if (typeof _lazyReadSafeInlineDiff === 'function') return _lazyReadSafeInlineDiff;
    try {
      const daemonMod = await import('./sidecars/daemon/main.mjs');
      if (typeof daemonMod?.readSafeInlineDiff === 'function') {
        _lazyReadSafeInlineDiff = daemonMod.readSafeInlineDiff;
        return _lazyReadSafeInlineDiff;
      }
    } catch {}
    return null;
  }

  let selfConfigWriteUntil = 0;

  function isTrustedMainFrameContext(entry, executionContextId) {
    if (!entry || typeof executionContextId !== 'number') return false;
    if (!entry.hasFrameTree || !entry.mainFrameId || !entry.contextFrames || !entry.contextFrames.has(executionContextId)) {
      return false;
    }
    const meta = entry.contextFrames.get(executionContextId);
    if (!meta || !meta.isDefault || (meta.type && meta.type !== 'default')) return false;
    if (!meta.frameId || meta.frameId !== entry.mainFrameId) return false;
    return true;
  }

  async function ensureSidebarBinding(session, entry, cfg = readConfig()) {
    if (!SIDEBAR_BINDING || !session || session.closed || !entry) return false;
    if (cfg?.sidebarStudio !== 'on') return false;
    if (entry.sidebarBindingAdded) return true;
    if (entry.sidebarBindingPending) return entry.sidebarBindingPending;
    const pending = session
      .send('Runtime.addBinding', { name: SIDEBAR_BINDING })
      .then(() => {
        entry.sidebarBindingAdded = true;
        return true;
      })
      .catch(() => false)
      .finally(() => {
        if (entry.sidebarBindingPending === pending) entry.sidebarBindingPending = null;
      });
    entry.sidebarBindingPending = pending;
    return pending;
  }

  const ensurePartitionsBinding = (session, entry, cfg = readConfig()) => ensurePartBind(session, entry, cfg, PARTITIONS_BINDING);

  const broadcastFastConfigRefresh = createFastConfigRefreshBroadcaster({
    attached,
    readConfig,
    buildInjectExpression,
    buildConfigRefreshExpression,
    buildOmniClientExpression,
    buildSidebarStudioExpression,
    getInlineDiffHooks: () => ({
      buildExpression: activeBuildInlineDiffExpression,
      removeExpression: activeInlineDiffRemoveExpression,
    }),
    shouldEnablePeriodicPicker,
    buildPeriodicPickerExpression: (cfg) => buildPeriodicPickerExpression(cfg, PERIODIC_PICKER_CACHE_OPTS),
    periodicPickerRemoveExpression: PERIODIC_PICKER_REMOVE_EXPRESSION,
    shouldEnableMascot,
    buildMascotChannelExpression: (cfg) => buildMascotChannelExpression(cfg, PERIODIC_PICKER_CACHE_OPTS),
    mascotRemoveExpression: MASCOT_REMOVE_EXPRESSION,
    getOmniServerInfo: () => (omniServer ? omniServer.getServerInfo() : null),
    getSidebarServiceReady: () => Boolean(sidebarService),
    sidebarBinding: SIDEBAR_BINDING,
    ensureSidebarBinding,
    partitionsBinding: PARTITIONS_BINDING,
    ensurePartitionsBinding,
    getRuntimeChannelCdp: () => activeRuntimeCdp,
    onExpressionsUpdated: (next) => {
      expr = next.expr;
      omniExpr = next.omniExpr;
      sidebarExpr = next.sidebarExpr;
      inlineDiffExpr = next.inlineDiffExpr;
      periodicPickerExpr = next.periodicPickerExpr;
    },
  });

  async function ensureCoreHostBindings(session, entry, cfg = readConfig()) {
    if (!session || session.closed || !entry || entry.sidebarHostVerified !== true) return false;
    if (SETTING_BINDING && !entry.settingBindingAdded) {
      await session.send('Runtime.addBinding', { name: SETTING_BINDING }).catch(() => {});
      entry.settingBindingAdded = true;
    }
    if (LEGACY_SETTING_BINDING && !entry.legacySettingBindingAdded) {
      await session.send('Runtime.addBinding', { name: LEGACY_SETTING_BINDING }).catch(() => {});
      entry.legacySettingBindingAdded = true;
    }
    if (OMNI_BINDING) {
      if (cfg?.omniModule !== 'off') {
        if (!entry.omniBindingAdded) {
          await session.send('Runtime.addBinding', { name: OMNI_BINDING }).catch(() => {});
          entry.omniBindingAdded = true;
        }
      } else if (entry.omniBindingAdded) {
        await session.send('Runtime.removeBinding', { name: OMNI_BINDING }).catch(() => {});
        entry.omniBindingAdded = false;
      }
    }
    return true;
  }

  async function apply(entry) {
    if (entry.scriptId) {
      await entry.session
        .send('Page.removeScriptToEvaluateOnNewDocument', { identifier: entry.scriptId })
        .catch(() => {});
      entry.scriptId = null;
    }
    const { identifier } = await entry.session.send('Page.addScriptToEvaluateOnNewDocument', {
      source: expr,
    });
    entry.scriptId = identifier;
    const res = await entry.session.evaluate(expr);
    entry.sidebarHostVerified = Boolean(res && res.status === 'ok');
    if (res && res.status === 'skipped-non-host') {
      await clearAllEntryScripts(entry);
      await removePrivilegedBindings(entry, SIDEBAR_BINDING, PARTITIONS_BINDING, false);
      entry.inlineDiffMounted = false;
      entry.inlineDiffSkipped = true;
      entry.lastInlineDiffHash = '';
      return res;
    }

    const cfgNow = readConfig();
    await ensureCoreHostBindings(entry.session, entry, cfgNow);
    const omniEnabled = cfgNow?.omniModule !== 'off';
    const sidebarEnabled = cfgNow?.sidebarStudio === 'on';
    await syncEntryNewDocScript(entry, 'omniScriptId', omniEnabled && omniExpr ? omniExpr : '');
    if (omniEnabled && omniExpr) await entry.session.evaluate(omniExpr).catch(() => {});

    await ensureSidebarBinding(entry.session, entry, cfgNow);
    await syncEntryNewDocScript(entry, 'sidebarScriptId', sidebarEnabled && sidebarExpr ? sidebarExpr : '');
    if (sidebarEnabled && sidebarExpr) await entry.session.evaluate(sidebarExpr).catch(() => {});

    const hadInlineDiff = Boolean(entry.inlineDiffScriptId || entry.inlineDiffMounted);
    await syncEntryNewDocScript(entry, 'inlineDiffScriptId', inlineDiffExpr || '');
    const idHashMatch = inlineDiffExpr ? /const targetHash = "([^"]+)"/.exec(inlineDiffExpr) : null;
    await syncInlineDiffOnEntry(entry, inlineDiffExpr, idHashMatch ? idHashMatch[1] : inlineDiffExpr, activeInlineDiffRemoveExpression, { hadPrev: hadInlineDiff, resetOnFail: true });

    const hadPeriodicPicker = Boolean(entry.periodicPickerScriptId || entry.periodicPickerMounted);
    await syncEntryNewDocScript(entry, 'periodicPickerScriptId', periodicPickerExpr || '');
    if (periodicPickerExpr) {
      const ppEvalRes = await entry.session.evaluate(periodicPickerExpr).catch(() => null);
      if (ppEvalRes && ppEvalRes.ok) entry.periodicPickerMounted = true;
    } else if (
      hadPeriodicPicker &&
      (typeof shouldEnablePeriodicPicker !== 'function' || !shouldEnablePeriodicPicker(cfgNow)) &&
      PERIODIC_PICKER_REMOVE_EXPRESSION
    ) {
      await entry.session.evaluate(PERIODIC_PICKER_REMOVE_EXPRESSION).catch(() => {});
      entry.periodicPickerMounted = false;
    } else if (!periodicPickerExpr) {
      entry.periodicPickerMounted = false;
    }

    const hadMascot = Boolean(entry.mascotScriptId || entry.mascotMounted);
    const mascotEnabledNow = typeof shouldEnableMascot === 'function' ? shouldEnableMascot(cfgNow) : cfgNow?.mascot !== 'off';
    const mascotExprNow =
      mascotEnabledNow && typeof buildMascotChannelExpression === 'function'
        ? buildMascotChannelExpression(cfgNow, PERIODIC_PICKER_CACHE_OPTS)
        : '';
    await syncEntryNewDocScript(entry, 'mascotScriptId', mascotExprNow || '');
    if (mascotExprNow) {
      const mEval = await entry.session.evaluate(mascotExprNow).catch(() => null);
      if (mEval && mEval.ok) entry.mascotMounted = true;
    } else if (!mascotEnabledNow && hadMascot && MASCOT_REMOVE_EXPRESSION) {
      await entry.session.evaluate(MASCOT_REMOVE_EXPRESSION).catch(() => {});
      entry.mascotMounted = false;
    }
    await ensurePartitionsBinding(entry.session, entry, cfgNow);
    const rtItems = buildRuntimeChannelBundleMap(activeRuntimeCdp, cfgNow, PERIODIC_PICKER_CACHE_OPTS);
    await syncRuntimeChannelScriptsOnEntry(entry, rtItems);
    await evalRuntimeChannelsOnEntry(entry, rtItems);
    return res;
  }

  async function attach(page) {
    if (!isEligibleTarget(page)) return;
    attached.set(page.id, null);
    try {
      const session = await CdpSession.connect(page.webSocketDebuggerUrl);
      const entry = {
        session,
        scriptId: null,
        settingBindingAdded: false,
        legacySettingBindingAdded: false,
        omniBindingAdded: false,
        omniScriptId: null,
        sidebarScriptId: null,
        sidebarBindingAdded: false,
        sidebarBindingPending: null,
        inlineDiffScriptId: null,
        inlineDiffBindingAdded: false,
        inlineDiffMounted: false,
        inlineDiffSkipped: false,
        lastInlineDiffHash: '',
        periodicPickerScriptId: null,
        periodicPickerMounted: false,
        mascotScriptId: null,
        mascotMounted: false,
        projectPartitionsScriptId: null,
        projectPartitionsMounted: false,
        projectPartitionsBindingAdded: false,
        projectPartitionsBindingPending: null,
        docGen: 0,
        mainFrameId: null,
        hasFrameTree: false,
        sidebarHostVerified: false,
        contextFrames: new Map(),
        pendingAckEpoch: 0,
      };
      attached.set(page.id, entry);
      session.onClose = () => {
        attached.delete(page.id);
        log(`[-] Cửa sổ đã đóng: ${shortTitle(page)}`);
      };
      session.on('Runtime.executionContextCreated', (params) => {
        const ctx = params?.context;
        if (!ctx || typeof ctx.id !== 'number') return;
        const aux = ctx.auxData && typeof ctx.auxData === 'object' ? ctx.auxData : {};
        entry.contextFrames.set(ctx.id, {
          frameId: typeof aux.frameId === 'string' ? aux.frameId : '',
          isDefault: aux.isDefault === true,
          type: typeof aux.type === 'string' ? aux.type : 'default',
          docGen: entry.docGen,
        });
      });
      session.on('Runtime.executionContextDestroyed', (params) => {
        if (typeof params?.executionContextId === 'number') entry.contextFrames.delete(params.executionContextId);
      });
      session.on('Runtime.executionContextsCleared', () => {
        entry.contextFrames.clear();
        entry.docGen += 1;
        entry.pendingAckEpoch = 0;
        entry.sidebarHostVerified = false;
        entry.inlineDiffSkipped = false;
      });
      session.on('Page.frameNavigated', (params) => {
        const frame = params?.frame;
        if (frame && !frame.parentId && typeof frame.id === 'string' && frame.id) {
          entry.mainFrameId = frame.id;
          entry.hasFrameTree = true;
          entry.docGen += 1;
          entry.pendingAckEpoch = 0;
          entry.sidebarHostVerified = false;
          entry.inlineDiffSkipped = false;
        }
      });
      await session.send('Page.enable');
      const ft = await session.send('Page.getFrameTree', {}, 2000).catch(() => null);
      const topFrameId = ft?.frameTree?.frame?.id;
      if (typeof topFrameId === 'string' && topFrameId) {
        entry.mainFrameId = topFrameId;
        entry.hasFrameTree = true;
      }
      session.on('Runtime.bindingCalled', async ({ name, payload, executionContextId }) => {
        if (!isTrustedMainFrameContext(entry, executionContextId) || entry.sidebarHostVerified !== true) return;
        if (name === OMNI_BINDING && omniServer) {
          if (typeof payload !== 'string' || Buffer.byteLength(payload, 'utf8') > 65536) return;
          let parsed;
          try {
            parsed = JSON.parse(payload);
          } catch {
            return;
          }
          const reqId = parsed && Number.isSafeInteger(parsed.id) ? parsed.id : null;
          if (reqId === null) return;
          const reqDocGen = entry.docGen;
          const reqContext = entry.contextFrames?.get(executionContextId);
          const action = typeof parsed.action === 'string' ? parsed.action : '';
          const mergedParams = {
            ...parsed,
            ...(parsed.params && typeof parsed.params === 'object' ? parsed.params : {}),
            ...(parsed.input && typeof parsed.input === 'object' ? parsed.input : {}),
            ...(parsed.payload && typeof parsed.payload === 'object' ? parsed.payload : {}),
          };
          let result;
          try {
            result = await omniServer.handleRpcAction(action, mergedParams);
          } catch (err) {
            result = { ok: false, error: sanitizeSecretText(err && err.message ? err.message : err) };
          }
          if (
            !session.closed &&
            entry.docGen === reqDocGen &&
            entry.sidebarHostVerified === true &&
            isTrustedMainFrameContext(entry, executionContextId) &&
            (!reqContext || entry.contextFrames?.get(executionContextId) === reqContext)
          ) {
            const safeId = Number(reqId) | 0;
            const jsonRes = formatJsonArgForEval(result);
            const resolveExpr = `(() => { const r = ${jsonRes}; const b = window.__agPrismOmniBridge; if (b && typeof b.resolve === 'function') b.resolve(${safeId}, r); if (typeof window.__agPrismOmniResolve === 'function' && (!b || window.__agPrismOmniResolve !== b.resolve)) window.__agPrismOmniResolve(${safeId}, r); })()`;
            const evalParams = { expression: resolveExpr, returnByValue: true };
            if (executionContextId) evalParams.contextId = executionContextId;
            await session.send('Runtime.evaluate', evalParams).catch(() => {});
          }
          return;
        }
        if (name === SIDEBAR_BINDING) {
          const context = entry.contextFrames?.get(executionContextId);
          const isCurrentHost = () =>
            !session.closed &&
            entry.sidebarHostVerified === true &&
            context?.isDefault === true &&
            context.type === 'default' &&
            Boolean(entry.mainFrameId) &&
            context.frameId === entry.mainFrameId &&
            entry.contextFrames.get(executionContextId) === context;
          const MAX_RPC_BYTES = 131072;
          const MAX_SPARK_IMPORT_BYTES = 12 * 1024 * 1024;
          const payloadBytes = typeof payload === 'string' ? Buffer.byteLength(payload, 'utf8') : Infinity;
          if (!isCurrentHost() || typeof payload !== 'string' || payloadBytes > MAX_SPARK_IMPORT_BYTES) return;
          let parsed;
          try {
            parsed = JSON.parse(payload);
          } catch {
            return;
          }
          const reqId = parsed && Number.isSafeInteger(parsed.id) && parsed.id >= 1 ? parsed.id : null;
          if (reqId === null) return;
          if (parsed.action !== 'import-spark-file' && payloadBytes > MAX_RPC_BYTES) return;
          const { id: _transportId, input: _transportCopy, ...request } = parsed;
          let result;
          if (readConfig()?.sidebarStudio !== 'on') {
            result = { ok: false, error: 'Chat Beta is disabled' };
          } else {
            try {
              if (!sidebarService) {
                result = { ok: false, error: { code: 'CAPABILITY_UNAVAILABLE', message: 'SidebarStudioService unavailable', retryable: true } };
              } else if (typeof sidebarService.handleRpc === 'function') {
                result = await sidebarService.handleRpc(request);
              } else {
                result = { ok: false, error: { code: 'CAPABILITY_UNAVAILABLE', message: 'SidebarStudioService missing v2 handleRpc' } };
              }
            } catch {
              result = { ok: false, error: { code: 'CAPABILITY_UNAVAILABLE', message: 'Sidebar Studio service unavailable', retryable: true } };
            }
          }
          if (isCurrentHost()) {
            const jsonRes = formatJsonArgForEval(result);
            const resolveExpr = `(() => { const r = ${jsonRes}; const b = window.__agPrismSidebarBridge; if (b && typeof b.resolve === 'function') b.resolve(${reqId}, r); if (typeof window.__agPrismSidebarResolve === 'function' && (!b || window.__agPrismSidebarResolve !== b.resolve)) window.__agPrismSidebarResolve(${reqId}, r); })()`;
            const evalParams = { expression: resolveExpr, returnByValue: true };
            if (executionContextId) evalParams.contextId = executionContextId;
            await session.send('Runtime.evaluate', evalParams).catch(() => {});
          }
          return;
        }
        if (name === INLINE_DIFF_BINDING) {
          const context = typeof executionContextId === 'number' ? entry.contextFrames?.get(executionContextId) : undefined;
          const expectedDocGen = entry.docGen;
          const isCurrentContext = () =>
            !session.closed &&
            entry.sidebarHostVerified === true &&
            isTrustedMainFrameContext(entry, executionContextId) &&
            Boolean(context) &&
            entry.contextFrames.get(executionContextId) === context &&
            entry.docGen === expectedDocGen &&
            context.docGen === entry.docGen;
          if (!isCurrentContext()) return;
          if (typeof payload !== 'string') return;
          if (payload.length > INLINE_DIFF_MAX_PAYLOAD_BYTES) return;
          if (Buffer.byteLength(payload, 'utf8') > INLINE_DIFF_MAX_PAYLOAD_BYTES) return;
          let parsed;
          try {
            parsed = JSON.parse(payload);
          } catch {
            return;
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
          if (!Number.isSafeInteger(parsed.id) || parsed.id < 0) return;
          if (parsed.action !== 'readInlineDiff') return;
          if (typeof parsed.uri !== 'string' || parsed.uri.length > INLINE_DIFF_MAX_URI_LENGTH) return;
          const reqId = serializeJsonForEval(Math.trunc(Number(parsed.id)));
          const hints =
            parsed.hints && typeof parsed.hints === 'object' && !Array.isArray(parsed.hints)
              ? {
                  additions: Number.isSafeInteger(parsed.hints.additions) && parsed.hints.additions >= 0 ? parsed.hints.additions : 0,
                  deletions: Number.isSafeInteger(parsed.hints.deletions) && parsed.hints.deletions >= 0 ? parsed.hints.deletions : 0,
                }
              : undefined;
          let resp;
          try {
            const reader = await loadReadSafeInlineDiff();
            resp = reader ? await reader(parsed.uri, hints ? { hints } : {}) : { ok: false, error: 'unavailable' };
          } catch {
            resp = { ok: false, error: 'internal_error' };
          }
          if (isCurrentContext()) {
            const resolveExpr = `window.__agPrismInlineDiffResolve?.(${reqId}, ${formatJsonArgForEval(resp)})`;
            await session
              .send('Runtime.evaluate', {
                expression: resolveExpr,
                contextId: executionContextId,
                returnByValue: true,
              })
              .catch(() => {});
          }
          return;
        }
        if (PARTITIONS_BINDING && name === PARTITIONS_BINDING) {
          await handlePartitionsBindingCall({ session, entry, payload, executionContextId, attached, isTrustedMainFrameContext, readConfig, readProjectPartitionsData, writeProjectPartitionsData });
          return;
        }
        if (name !== SETTING_BINDING && name !== LEGACY_SETTING_BINDING) return;
        try {
          const parsed = JSON.parse(payload);
          if (parsed && parsed.action === 'request-settings-panel') {
            if (typeof buildSettingsChannelExpression === 'function') {
              const sExpr = buildSettingsChannelExpression(null, PERIODIC_PICKER_CACHE_OPTS);
              if (sExpr) {
                const evalParams = { expression: sExpr, returnByValue: true };
                if (typeof executionContextId === 'number' && executionContextId > 0) evalParams.contextId = executionContextId;
                await entry.session.send('Runtime.evaluate', evalParams).catch(() => {});
              }
            }
            return;
          }
          if (parsed && parsed.action === 'request-mascot-stage') {
            const buildStage = activeRuntimeCdp?.buildMascotStageChannelExpression || cdpMod.buildMascotStageChannelExpression;
            if (typeof buildStage === 'function') {
              const msExpr = buildStage();
              if (msExpr) {
                const evalParams = { expression: msExpr, returnByValue: true };
                if (typeof executionContextId === 'number' && executionContextId > 0) evalParams.contextId = executionContextId;
                await entry.session.send('Runtime.evaluate', evalParams).catch(() => {});
              }
            }
            return;
          }
          let changed = false;
          if (parsed && parsed.action === 'patch-batch' && parsed.entries && typeof parsed.entries === 'object') {
            selfConfigWriteUntil = Date.now() + 650;
            if (updateConfigBatch(parsed.entries)) {
              changed = true;
              log(`[⚙] Đã lưu hàng loạt cài đặt: ${Object.keys(parsed.entries).join(', ')}`);
            }
          } else if (parsed) {
            selfConfigWriteUntil = Date.now() + 650;
            if (updateConfigSetting(parsed.key, parsed.value)) {
              changed = true;
              log(`[⚙] Đã lưu cài đặt: ${parsed.key} = ${JSON.stringify(parsed.value)}`);
            }
          }
          if (changed) {
            if (parsed && Number.isSafeInteger(parsed.clientEpoch) && parsed.clientEpoch > 0) {
              entry.pendingAckEpoch = parsed.clientEpoch;
            }
            await broadcastFastConfigRefresh();
          }
        } catch {}
      });
      await session.send('Runtime.enable');
      const res = await apply(entry);
      log(`[✓] Đã nạp agy-prism-studio: ${shortTitle(page)} (${res.status})`);
    } catch (err) {
      const entry = attached.get(page.id);
      if (entry) {
        try { await clearAllEntryScripts(entry); } catch {}
        entry.session.close();
      }
      attached.delete(page.id);
      log(`[!] Nạp thất bại, sẽ thử lại sau: ${shortTitle(page)} — ${err.message}`);
    }
  }

  let busy = false;
  let lastPort = null;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const port = readPort();
      if (!port) return;
      let pages;
      try {
        pages = await listPages(port);
      } catch {
        return;
      }
      if (port !== lastPort) {
        log(`[+] Đã kết nối tới cổng gỡ lỗi ${port}`);
        lastPort = port;
      }
      await Promise.all(pages.filter((p) => !attached.has(p.id)).map(attach));
    } finally {
      busy = false;
    }
  }

  let reloadTimer = null;
  fs.watch(__dirname, { recursive: true }, (_, filename) => {
    const base = filename ? path.basename(filename) : '';
    if (!base || base.startsWith('.') || base === 'watch.log' || base === 'daemon.log' || !/\.(css|c?js|mjs|json)$/i.test(base)) return;
    if (base === 'config.json' && Date.now() < selfConfigWriteUntil) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => {
      try {
        const cdpEntryPath = require.resolve('./cdp');
        const srcDirPrefix = path.join(__dirname, 'src') + path.sep;
        for (const cacheKey of Object.keys(require.cache)) {
          if (cacheKey === cdpEntryPath || (cacheKey.startsWith(srcDirPrefix) && cacheKey.endsWith('.cjs'))) {
            delete require.cache[cacheKey];
          }
        }
        const freshCdp = require('./cdp');
        activeRuntimeCdp = freshCdp;
        const freshCfg = typeof freshCdp.readConfig === 'function' ? freshCdp.readConfig() : readConfig();
        expr = freshCdp.buildInjectExpression();
        omniExpr =
          freshCfg?.omniModule !== 'off' && typeof freshCdp.buildOmniClientExpression === 'function'
            ? freshCdp.buildOmniClientExpression(omniServer ? omniServer.getServerInfo() : null)
            : '';
        sidebarExpr =
          freshCfg?.sidebarStudio === 'on' && typeof freshCdp.buildSidebarStudioExpression === 'function'
            ? freshCdp.buildSidebarStudioExpression({ binding: SIDEBAR_BINDING, serviceReady: Boolean(sidebarService) })
            : '';
        activeBuildInlineDiffExpression = freshCdp.buildInlineDiffInjectExpression;
        activeInlineDiffRemoveExpression = freshCdp.INLINE_DIFF_REMOVE_EXPRESSION || FALLBACK_INLINE_DIFF_REMOVE_EXPRESSION;
        inlineDiffExpr =
          isInlineDiffEnabledForConfig(freshCfg) && typeof activeBuildInlineDiffExpression === 'function'
            ? activeBuildInlineDiffExpression(freshCfg)
            : '';
        periodicPickerExpr =
          typeof freshCdp.buildPeriodicPickerExpression === 'function'
            ? freshCdp.buildPeriodicPickerExpression(freshCfg, PERIODIC_PICKER_CACHE_OPTS)
            : '';
      } catch (err) {
        log(`[!] Đọc tệp thất bại: ${err.message}`);
        return;
      }
      let n = 0;
      for (const entry of attached.values()) {
        if (!entry) continue;
        try {
          await apply(entry);
          n++;
        } catch {}
      }
      log(`[↻] ${filename} đã thay đổi, đã nạp nóng ${n} cửa sổ`);
    }, 180);
  });

  if (WATCH) {
    process.on('uncaughtException', (err) => {
      log(`[!] Ngoại lệ chưa được bắt: ${err && err.stack ? err.stack : err}`);
    });
    process.on('unhandledRejection', (err) => {
      log(`[!] Promise bị từ chối chưa được xử lý: ${err && err.stack ? err.stack : err}`);
    });
  }

  await tick();
  setInterval(tick, 2000);
}

module.exports = {
  injectOnce,
  watch,
  updateConfigBatch,
  updateConfigSetting,
  _applyRuntimeChannelsOnce: applyRuntimeChannelsOnce,
  _createFastConfigRefreshBroadcaster: createFastConfigRefreshBroadcaster,
};

if (require.main === module) {
  (WATCH ? watch() : injectOnce()).catch((err) => {
    console.error(`[✗] ${err.message}`);
    process.exit(1);
  });
}
