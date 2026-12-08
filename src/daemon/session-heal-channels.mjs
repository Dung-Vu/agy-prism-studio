// AGY Prism Studio page health probe (derived from CHANNEL_REGISTRY) and table-driven secondary channel self-healing engine
import { createRequire } from 'node:module';
import { isChannelInCooldown } from './session-fsm.mjs';
import { CHANNEL_STATIC_SPECS } from './channel-coordinator.mjs';

const require = createRequire(import.meta.url);
const { buildPageHealthProbeExpression } = require('../channels/registry.cjs');

// Full-page health probe auto-assembled from SSOT CHANNEL_REGISTRY (zero parallel manual fields)
export const PAGE_HEALTH_PROBE_EXPRESSION = buildPageHealthProbeExpression();

function isProbeChannelHealthy(spec, probe) {
  if (!probe || !spec?.probeKey) return true;
  if (spec.id === 'suggester') {
    return probe.hasSuggester !== false && probe.hasSuggesterUi !== false;
  }
  if (!probe[spec.probeKey]) return false;
  for (const extraKey of spec.probeExtraKeys || []) {
    if (extraKey === 'needsSettingsChannel' || extraKey === 'needsHomeStudioChannel') continue;
    if (!probe[extraKey]) return false;
  }
  return true;
}

function hasProbeChannelResidue(spec, probe) {
  if (!probe || !spec?.probeKey) return false;
  if (probe[spec.probeKey]) return true;
  for (const extraKey of spec.probeExtraKeys || []) {
    if (extraKey === 'hasOmniBridge' || extraKey === 'hasOmniServerMeta' || extraKey === 'hasSidebarBridge') continue;
    if (extraKey === 'needsSettingsChannel' || extraKey === 'needsHomeStudioChannel') continue;
    if (probe[extraKey]) return true;
  }
  return false;
}

export function planChannelsForHeal(orch, entry, cfg, probe, now) {
  const items = [];

  for (const spec of CHANNEL_STATIC_SPECS) {
    const f = spec.fields;
    const id = spec.id;

    // On-demand RPC channel (Ch9 settings): reuse cached 8-byte hash after eviction without re-pinning ~141 KB expr on 45s ticks
    if (spec.injectMode === 'on-demand-rpc') {
      let expectedHash = orch.getChannelHash(id);
      if (!expectedHash && (probe.needsSettingsChannel || probe.hasSettingsPanel || probe.settingsCodeHash)) {
        const hadExpr = Boolean(orch.getChannelExpr(id));
        const expr = hadExpr ? orch.getChannelExpr(id) : orch.ensureSettingsExpr();
        expectedHash = expr ? orch.getChannelExprHash(spec, expr) : '';
        if (!hadExpr && expr && !probe.needsSettingsChannel && probe.settingsCodeHash === expectedHash) {
          const slot = orch._channelStore?.get?.(id);
          if (slot) {
            slot.expr = '';
            slot.hashSrc = '';
          }
        }
      }
      const hashMismatch = Boolean(expectedHash && (probe.hasSettingsPanel || probe.settingsCodeHash) && probe.settingsCodeHash !== expectedHash);
      items.push({
        spec,
        enabled: true,
        hasOnDisk: true,
        needsHeal: Boolean(probe.needsSettingsChannel || hashMismatch),
        needsCleanup: false,
        hashMismatch,
      });
      continue;
    }

    // Ch2 Omni (paired with live page omniMode)
    if (id === 'omni') {
      const enabled = orch.isChannelEnabled(spec, cfg) && probe.omniMode !== 'off';
      const hasClientOnDisk = enabled && orch.hasChannelFile(spec);
      const needsHeal =
        enabled &&
        !isChannelInCooldown(entry, 'omni', now) &&
        (!probe.hasOmniBridge || !probe.hasOmniServerMeta || (hasClientOnDisk && !probe.hasOmni));
      const needsCleanup = !enabled && Boolean(probe.hasOmni || entry.omniScriptId || entry.lastOmniExpr);
      items.push({ spec, enabled, hasOnDisk: hasClientOnDisk, needsHeal, needsCleanup, hashMismatch: false });
      continue;
    }

    // Ch3 Sidebar Studio (paired with v2 security check)
    if (id === 'sidebar') {
      const enabled = orch.isChannelEnabled(spec, cfg);
      const hasSafeOnDisk = enabled && orch.hasChannelFile(spec);
      const needsHeal =
        enabled &&
        !isChannelInCooldown(entry, 'sidebar', now) &&
        (!probe.hasSidebarBridge || (hasSafeOnDisk && !probe.hasSidebar));
      const needsCleanup =
        !enabled && Boolean(probe.hasSidebar || entry.sidebarScriptId || entry.sidebarMounted || entry.sidebarBindingAdded);
      items.push({ spec, enabled, hasOnDisk: hasSafeOnDisk, needsHeal, needsCleanup, hashMismatch: false });
      continue;
    }

    // Generic table-driven channels: Ch6 inlineDiff / Ch7 wallpaper / Ch8 periodicPicker /
    // Ch10 mascot / Ch11 suggester / Ch12 homeStudio / Ch13~Ch17 runtime & addons
    const cfgEnabled = orch.isChannelEnabled(spec, cfg);
    const hasFile = orch.hasChannelFile(spec);
    const exprNow = orch.getChannelExpr(id);
    const isAlwaysOnTrackable = Boolean(spec.tracksSkippedNonHost && !f.cdpShouldFn);
    const available = cfgEnabled && (isAlwaysOnTrackable ? Boolean(exprNow || hasFile) : hasFile);
    const skipped = Boolean(spec.tracksSkippedNonHost && f.skippedField && entry[f.skippedField]);

    if (available && !skipped && !exprNow && spec.probeHashKey) {
      orch.buildChannelExpr(spec, cfg);
    }
    const latestExpr = orch.getChannelExpr(id);
    const expectedHash = available && latestExpr ? orch.getChannelExprHash(spec, latestExpr) : '';
    const expectedSig = available && latestExpr ? orch.getChannelCfgSig(spec, cfg, latestExpr) : '';

    let hashMismatch = false;
    if (spec.probeHashKey && expectedHash) {
      hashMismatch =
        id === 'wallpaper'
          ? Boolean(probe[spec.probeHashKey] && probe[spec.probeHashKey] !== expectedHash)
          : probe[spec.probeHashKey] !== expectedHash;
    }

    const scriptStale = Boolean(
      !entry[f.scriptField] ||
        (expectedSig && !isAlwaysOnTrackable && f.scriptSigField && entry[f.scriptSigField] !== expectedSig)
    );
    const missingMount = !isProbeChannelHealthy(spec, probe) || (spec.tracksSkippedNonHost ? !entry[f.mountedField] : false);
    const sigStale = Boolean((id === 'hostPerf' || id === 'contextGuard') && expectedSig && f.sigField && entry[f.sigField] !== expectedSig);
    const extraNeed = id === 'homeStudio' && Boolean(probe.needsHomeStudioChannel);
    const needsHeal =
      available &&
      !skipped &&
      !isChannelInCooldown(entry, id, now) &&
      (missingMount || hashMismatch || scriptStale || sigStale || extraNeed);
    const needsCleanup =
      !available &&
      Boolean(hasProbeChannelResidue(spec, probe) || entry[f.scriptField] || entry[f.mountedField]);

    items.push({
      spec,
      enabled: available,
      hasOnDisk: available,
      needsHeal,
      needsCleanup,
      hashMismatch,
      forceEval: extraNeed,
    });
  }

  return { items };
}

async function healOneSecondaryItem(orch, entry, cfg, probe, item, { afterCh1Heal, now }) {
  if (!entry || entry.session?.closed) return false;
  const { spec } = item;
  const id = spec.id;
  const f = spec.fields;
  let itemHealed = false;

  // 1) On-demand RPC channel (Ch9 settings)
  if (spec.injectMode === 'on-demand-rpc') {
    if (item.needsHeal && !isChannelInCooldown(entry, id, now)) {
      if (!afterCh1Heal) itemHealed = true;
      await orch.deliverSettingsChannelToEntry(entry);
    }
    return itemHealed;
  }

  // 2) All remaining standard persistent channels (Ch2/3/6/7/8/10/11/12/13/14/15/16/17/18) table-driven concurrent heal & teardown
  const docSkip = entry?.channelStates?.[id];
  const isSkipped = Boolean(
    item.skipped ||
      (spec.tracksSkippedNonHost && f.skippedField && entry[f.skippedField]) ||
      (docSkip?.status === 'skipped' && docSkip.skippedDocGen === (typeof entry.sidebarDocument === 'number' ? entry.sidebarDocument : 0))
  );
  const shouldMount = isSkipped
    ? false
    : afterCh1Heal
      ? item.enabled && item.hasOnDisk && (spec.tier === 'runtime' || id === 'omni' || id === 'sidebar' || spec.tracksSkippedNonHost || item.needsHeal)
      : item.enabled && item.needsHeal;

  if (shouldMount) {
    if (isChannelInCooldown(entry, id, now)) return false;
    if (!afterCh1Heal) itemHealed = true;
    await orch.healSingleChannelOnEntry(entry, spec, cfg, probe, {
      afterCh1Heal,
      hashMismatch: item.hashMismatch,
      forceEval: Boolean(item.forceEval || (afterCh1Heal && spec.tier === 'runtime')),
      now,
    });
  } else if (!item.enabled && item.needsCleanup) {
    itemHealed = true;
    await orch.cleanupChannelOnEntry(entry, spec, { forceSidebarCleanup: id === 'sidebar', timeoutMs: 3500 });
  }
  return itemHealed;
}

export async function healSecondaryChannels(orch, entry, cfg, probe, plan, { afterCh1Heal, now }) {
  let healed = afterCh1Heal;
  const items = plan.items || [];
  const isTier2 = (it) =>
    it.spec.tier === 'core' ||
    it.spec.id === 'telemetry' ||
    it.spec.id === 'homeStudio';
  const tier2 = items.filter(isTier2);
  const tier3 = items.filter((it) => !isTier2(it) && it.spec.id !== 'settings');
  const deferredSettings = items.filter((it) => it.spec.id === 'settings');
  const mergeHealed = (results) => {
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) healed = true;
    }
  };

  if (tier2.length > 0 && !entry.session?.closed) {
    mergeHealed(await Promise.allSettled(tier2.map((item) => healOneSecondaryItem(orch, entry, cfg, probe, item, { afterCh1Heal, now }))));
  }
  for (let i = 0; i < tier3.length && !entry.session?.closed; i += 4) {
    mergeHealed(
      await Promise.allSettled(tier3.slice(i, i + 4).map((item) => healOneSecondaryItem(orch, entry, cfg, probe, item, { afterCh1Heal, now })))
    );
  }
  if (deferredSettings.length > 0 && !entry.session?.closed) {
    mergeHealed(
      await Promise.allSettled(deferredSettings.map((item) => healOneSecondaryItem(orch, entry, cfg, probe, item, { afterCh1Heal, now })))
    );
  }

  if (!afterCh1Heal && probe.needsDashboardSync && !entry.session?.closed) {
    healed = true;
    await entry.session
      .evaluate(
        '(() => { const cfg = window.__agPrism?.getState?.()?.cfg || {}; window.__agPrismTelemetry?.sync?.(cfg); window.__agPrism?.sync?.(); return true; })()',
        false,
        2200
      )
      .catch(() => {});
  }

  return healed;
}
