// Pure context-window resolution & post-compaction calibration helpers.
// Extracted from metrics.mjs so both modules stay compact and single-responsibility.
import { contextMetrics, modelContextCapacity } from './context.mjs';

export function safeNonNegInt(value) {
  if (value === undefined || value === null || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export function firstValidIso(...values) {
  for (const v of values) {
    if (typeof v === 'string' && Number.isFinite(Date.parse(v))) {
      return new Date(v).toISOString();
    }
  }
  return null;
}

function positiveTokenCount(value, tokenCountFn) {
  const n = tokenCountFn(value);
  return n !== null && n > 0 ? n : null;
}

function estimateTextFieldTokens(val) {
  if (typeof val === 'number') return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
  if (typeof val === 'bigint') {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }
  if (val && typeof val === 'object' && typeof val.tokens === 'number' && Number.isFinite(val.tokens) && val.tokens > 0) {
    return Math.round(val.tokens);
  }
  if (typeof val !== 'string' || !val) return 0;
  let nonAscii = 0;
  for (let i = 0; i < val.length; i++) if (val.charCodeAt(i) > 127) nonAscii++;
  return Math.ceil((val.length - nonAscii) / 4 + nonAscii / 1.5);
}

function isStepInProgress(status) {
  if (status === undefined || status === null) return false;
  if (typeof status === 'number' || typeof status === 'bigint') {
    const n = Number(status);
    return n === 1 || n === 2 || n === 8 || n === 9 || n === 11;
  }
  return /PENDING|RUNNING|GENERATING|WAITING|QUEUED/i.test(String(status));
}

function isStepFailedOrCanceled(status) {
  if (status === undefined || status === null) return false;
  if (typeof status === 'number' || typeof status === 'bigint') {
    const n = Number(status);
    return n === 4 || n === 5 || n === 6 || n === 7 || n === 12;
  }
  return /INVALID|CLEARED|CANCEL|ERROR|INTERRUPT/i.test(String(status));
}

export function extractCheckpointPayload(step) {
  if (!step || typeof step !== 'object') return null;
  const typeStr = String(step.type || '');
  const stepCase = step.stepCase || step.step?.case || '';
  const hasCpObj = step.checkpoint && typeof step.checkpoint === 'object';
  if (!/CHECKPOINT|COMPACT/i.test(typeStr) && stepCase !== 'checkpoint' && !hasCpObj) return null;
  return (hasCpObj ? step.checkpoint : null) || (stepCase === 'checkpoint' && step.step?.value && typeof step.step.value === 'object' ? step.step.value : null) || {};
}

export function findPostChatCompaction(response, trajectory, steps, lastChatInfo, lastActiveAt) {
  const totalSteps = Number(steps?.length) || 0;
  let latestCp = null;
  if (totalSteps > 0) {
    const lowerBound =
      lastChatInfo?.anchorStepIndex !== null && lastChatInfo?.anchorStepIndex !== undefined
        ? Math.max(0, lastChatInfo.anchorStepIndex)
        : Math.max(0, totalSteps - 64);
    for (let i = totalSteps - 1; i >= lowerBound; i--) {
      const step = steps[i];
      const cp = extractCheckpointPayload(step);
      if (!cp) continue;
      if (cp.intentOnly === true) continue;
      if (cp.modelSummarizationFailed === true && cp.usedFallbackSummary !== true) continue;
      if (isStepInProgress(step.status) || isStepFailedOrCanceled(step.status)) continue;
      const cpTimeIso = firstValidIso(step.metadata?.completedAt, step.metadata?.startedAt, step.metadata?.createdAt);
      const cpMs = cpTimeIso ? Date.parse(cpTimeIso) : NaN;
      const cpIdx = safeNonNegInt(cp.checkpointIndex);
      let isAfter = false;
      const hasStrongAnchor = lastChatInfo && lastChatInfo.maxStepIndex !== null;
      const hasBothTimes = Boolean(lastChatInfo && Number.isFinite(cpMs) && Number.isFinite(lastChatInfo.createdMs));
      if (!lastChatInfo) {
        isAfter = true;
      } else if (hasStrongAnchor) {
        if (i > lastChatInfo.maxStepIndex) isAfter = true;
        else if (i === lastChatInfo.maxStepIndex) {
          isAfter =
            (cpIdx !== null && lastChatInfo.checkpointIndex !== null && lastChatInfo.checkpointIndex > 0 && cpIdx > lastChatInfo.checkpointIndex) ||
            (hasBothTimes && cpMs > lastChatInfo.createdMs);
        }
      } else if (hasBothTimes && cpMs < lastChatInfo.createdMs) {
        isAfter = false;
      } else if (lastChatInfo.anchorStepIndex !== null) {
        if (i > lastChatInfo.anchorStepIndex) isAfter = true;
        else if (i === lastChatInfo.anchorStepIndex) {
          isAfter =
            (cpIdx !== null && lastChatInfo.checkpointIndex !== null && lastChatInfo.checkpointIndex > 0 && cpIdx > lastChatInfo.checkpointIndex) ||
            (hasBothTimes && cpMs > lastChatInfo.createdMs);
        }
      } else if (cpIdx !== null && lastChatInfo.checkpointIndex !== null && lastChatInfo.checkpointIndex > 0 && cpIdx > lastChatInfo.checkpointIndex) {
        isAfter = true;
      } else if (hasBothTimes) {
        isAfter = cpMs > lastChatInfo.createdMs;
      } else if (lastChatInfo.checkpointIndex !== null && lastChatInfo.checkpointIndex > 0 && cpIdx !== null && cpIdx <= lastChatInfo.checkpointIndex) {
        isAfter = false;
      } else if (i >= totalSteps - 3) {
        isAfter = true;
      }
      if (isAfter) {
        latestCp = { stepIndex: i, checkpoint: cp, timeIso: cpTimeIso, ms: cpMs };
        break;
      }
    }
  }

  const rawIndices =
    response?.compactedAtStepIndices ??
    response?.compactionInfo?.compactedAtStepIndices ??
    trajectory?.compactedAtStepIndices ??
    trajectory?.compactionInfo?.compactedAtStepIndices;
  let maxCompactedIdx = null;
  if (Array.isArray(rawIndices)) {
    for (const v of rawIndices) {
      const n = safeNonNegInt(v);
      if (n !== null && (maxCompactedIdx === null || n > maxCompactedIdx)) maxCompactedIdx = n;
    }
  }

  if (maxCompactedIdx !== null) {
    const stepAt = maxCompactedIdx < totalSteps ? steps[maxCompactedIdx] : null;
    const stepTimeIso = firstValidIso(stepAt?.metadata?.completedAt, stepAt?.metadata?.startedAt, stepAt?.metadata?.createdAt, lastActiveAt);
    const stepMs = stepTimeIso ? Date.parse(stepTimeIso) : NaN;
    let idxAfter = false;
    const hasStrongAnchor = lastChatInfo && lastChatInfo.maxStepIndex !== null;
    const hasBothTimes = Boolean(lastChatInfo && Number.isFinite(stepMs) && Number.isFinite(lastChatInfo.createdMs));
    if (!lastChatInfo) {
      idxAfter = true;
    } else if (hasStrongAnchor) {
      idxAfter = maxCompactedIdx > lastChatInfo.maxStepIndex;
    } else if (hasBothTimes && stepMs < lastChatInfo.createdMs) {
      idxAfter = false;
    } else if (lastChatInfo.anchorStepIndex !== null) {
      idxAfter = maxCompactedIdx > lastChatInfo.anchorStepIndex;
    } else if (hasBothTimes) {
      idxAfter = stepMs > lastChatInfo.createdMs;
    } else if (maxCompactedIdx >= Math.max(0, totalSteps - 3)) {
      idxAfter = true;
    }
    if (idxAfter && (!latestCp || maxCompactedIdx > latestCp.stepIndex)) {
      return {
        stepIndex: maxCompactedIdx,
        checkpoint: extractCheckpointPayload(stepAt),
        timeIso: stepTimeIso,
        ms: stepMs,
        fromIndices: true,
      };
    }
  }

  return latestCp;
}

function estimatePostCompactionTokens(compaction, totalSteps, prevUsed, maxTokens) {
  const cp = compaction?.checkpoint || {};
  const explicitSum = safeNonNegInt(cp.summaryTokens);
  const summaryTokens =
    explicitSum !== null && explicitSum > 0
      ? explicitSum
      : estimateTextFieldTokens(cp.userIntent) +
        estimateTextFieldTokens(cp.sessionSummary) +
        estimateTextFieldTokens(cp.codeChangeSummary) +
        estimateTextFieldTokens(cp.memorySummary);
  const trailingSteps =
    Number.isSafeInteger(compaction?.stepIndex) && totalSteps > compaction.stepIndex + 1
      ? totalSteps - 1 - compaction.stepIndex
      : 0;
  const trailingTokens = Math.min(trailingSteps, 32) * 300;
  const maxCap = maxTokens > 0 ? maxTokens : 200000;
  let baseOverhead = Math.min(16000, Math.max(4000, Math.round(maxCap * 0.025)));
  if (prevUsed !== null && prevUsed > 0) {
    baseOverhead = Math.min(baseOverhead, Math.floor(prevUsed * 0.5));
  }
  let est =
    summaryTokens > 0
      ? baseOverhead + summaryTokens + trailingTokens
      : Math.max(4000, Math.round(maxCap * 0.04)) + trailingTokens;
  if (prevUsed !== null && prevUsed > 0) {
    const ceiling = Math.min(Math.max(1000, Math.floor(prevUsed * 0.35)), Math.floor(maxCap * 0.35));
    est = Math.min(est, ceiling);
  }
  if (maxTokens > 0) est = Math.min(est, maxTokens);
  return Math.max(0, Math.round(est));
}

function chatUsageContextTokens(chat, tokenCountFn) {
  const usage = chat?.usage;
  if (!usage || typeof usage !== 'object') return null;
  const input = tokenCountFn(usage.inputTokens);
  const read = tokenCountFn(usage.cacheReadTokens);
  const write = tokenCountFn(usage.cacheWriteTokens);
  if (input === null && read === null && write === null) return null;
  const output = tokenCountFn(usage.outputTokens);
  const visible = tokenCountFn(usage.responseOutputTokens);
  const thinking = tokenCountFn(usage.thinkingOutputTokens);
  const nonThinkingOutput = visible ?? (output !== null && thinking !== null ? Math.max(0, output - thinking) : output);
  const total = (input ?? 0) + (read ?? 0) + (write ?? 0) + (nonThinkingOutput ?? 0);
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

export function resolveContextMetrics(response, trajectory, steps, lastChatInfo, lastChatWithCw, lastActiveAt, tokenCountFn) {
  const lastChat = lastChatInfo?.chat || null;
  const rawLastChatCw = lastChat?.chatStartMetadata?.contextWindowMetadata || null;
  const lastChatCw = rawLastChatCw && typeof rawLastChatCw === 'object' ? rawLastChatCw : null;
  const fallbackCw = lastChatWithCw?.chat?.chatStartMetadata?.contextWindowMetadata || null;
  const model =
    lastChat?.modelDisplayName ||
    lastChat?.responseModel ||
    String(lastChat?.model || '') ||
    lastChatWithCw?.chat?.modelDisplayName ||
    lastChatWithCw?.chat?.responseModel ||
    String(lastChatWithCw?.chat?.model || '') ||
    '';
  const modelRefMax = modelContextCapacity(model);
  const hostFallbackMax =
    positiveTokenCount(lastChatCw?.maxContextTokens, tokenCountFn) ||
    positiveTokenCount(fallbackCw?.maxContextTokens, tokenCountFn) ||
    null;
  const fallbackMax = hostFallbackMax || modelRefMax || null;

  const latestCompaction = findPostChatCompaction(response, trajectory, steps, lastChatInfo, lastActiveAt);
  const usageChat =
    lastChatInfo && !lastChatInfo.isCheckpointOnly && (lastChatInfo.hasCw || lastChatInfo.hasPlanner)
      ? lastChatInfo.chat
      : (lastChatWithCw && !lastChatWithCw.isCheckpointOnly ? lastChatWithCw.chat : null);
  const rawUsageTokens = chatUsageContextTokens(usageChat, tokenCountFn);
  const capUsage = (limit) => {
    if (rawUsageTokens === null) return null;
    return limit > 0 ? Math.min(rawUsageTokens, limit) : rawUsageTokens;
  };

  // 1) Host-reported live ContextWindowUsage (supports same-step updates; rejects stale pre-compaction values)
  const rawCwu = response?.contextWindowUsage || trajectory?.contextWindowUsage || null;
  const cwuUsed = rawCwu && typeof rawCwu === 'object' ? tokenCountFn(rawCwu.estimatedTokensUsed) : null;
  if (cwuUsed !== null) {
    const hostCwuMax = positiveTokenCount(rawCwu.maxContextTokens, tokenCountFn) || hostFallbackMax;
    const cwuMax = hostCwuMax || modelRefMax || null;
    const cwuGmIdx = safeNonNegInt(rawCwu.generatorMetadataIndex);
    const cwuLastStepIdx = safeNonNegInt(rawCwu.lastStepIndex);
    const cwuAfterCompact = rawCwu.estimatedAfterCompaction === true;
    const chatNewerByGm = Boolean(lastChatInfo && cwuGmIdx !== null && lastChatInfo.index !== null && lastChatInfo.index > cwuGmIdx);
    const chatNewerByStep = Boolean(
      lastChatInfo &&
      lastChatInfo.anchorStepIndex !== null &&
      cwuLastStepIdx !== null &&
      lastChatInfo.anchorStepIndex > cwuLastStepIdx
    );
    const chatStrictlyNewer = Boolean(chatNewerByGm || chatNewerByStep);
    const prevChatUsed = tokenCountFn(lastChatCw?.estimatedTokensUsed) ?? tokenCountFn(fallbackCw?.estimatedTokensUsed);
    const lastChatHasCw = tokenCountFn(lastChatCw?.estimatedTokensUsed) !== null;
    const cwuNewerStep = Boolean(
      lastChatInfo &&
      lastChatInfo.anchorStepIndex !== null &&
      cwuLastStepIdx !== null &&
      cwuLastStepIdx > lastChatInfo.anchorStepIndex
    );
    const cwuSameStep = Boolean(
      lastChatInfo &&
      ((lastChatInfo.anchorStepIndex !== null &&
        cwuLastStepIdx !== null &&
        cwuLastStepIdx === lastChatInfo.anchorStepIndex &&
        !chatNewerByGm) ||
        (cwuLastStepIdx === null && cwuGmIdx !== null && lastChatInfo.index !== null && cwuGmIdx === lastChatInfo.index))
    );
    const cwuSharpDrop = Boolean(
      prevChatUsed !== null &&
      prevChatUsed >= 20000 &&
      cwuUsed < prevChatUsed * 0.65 &&
      prevChatUsed - cwuUsed >= 10000
    );
    const cwuBeforeCompaction = Boolean(
      latestCompaction &&
      !cwuAfterCompact &&
      !cwuSharpDrop &&
      (cwuLastStepIdx === null || cwuLastStepIdx < latestCompaction.stepIndex)
    );

    if (!chatStrictlyNewer && !cwuBeforeCompaction && (cwuAfterCompact || !lastChatHasCw || latestCompaction !== null || cwuNewerStep || cwuSameStep || cwuSharpDrop)) {
      const isCompacted = cwuAfterCompact || Boolean(latestCompaction) || cwuSharpDrop;
      const calibratedUsage = !isCompacted ? capUsage(cwuMax) : null;
      const boundedCwuUsed = cwuMax > 0 ? Math.min(cwuUsed, cwuMax) : cwuUsed;
      const used = calibratedUsage !== null ? Math.max(boundedCwuUsed, calibratedUsage) : boundedCwuUsed;
      return contextMetrics(
        { estimatedTokensUsed: used, maxContextTokens: hostCwuMax },
        {
          model,
          sampledAt: latestCompaction?.timeIso || lastActiveAt || lastChatInfo?.createdAt || null,
          compacted: isCompacted,
          estimatedAfterCompaction: isCompacted,
          source: 'Antigravity context window usage',
        }
      );
    }
  }

  // 2) Post-compaction checkpoint / compactedAtStepIndices fallback
  if (latestCompaction) {
    const cpCw = latestCompaction.checkpoint?.contextWindowMetadata;
    const cpCwUsed = cpCw && typeof cpCw === 'object' ? tokenCountFn(cpCw.estimatedTokensUsed) : null;
    const hostCpMax = (cpCw && typeof cpCw === 'object' ? positiveTokenCount(cpCw.maxContextTokens, tokenCountFn) : null) || hostFallbackMax;
    const cpCwMax = hostCpMax || modelRefMax || null;
    if (cpCwUsed !== null) {
      const boundedCpUsed = cpCwMax > 0 ? Math.min(cpCwUsed, cpCwMax) : cpCwUsed;
      return contextMetrics(
        { estimatedTokensUsed: boundedCpUsed, maxContextTokens: hostCpMax },
        {
          model,
          sampledAt: latestCompaction.timeIso || lastActiveAt || lastChatInfo?.createdAt || null,
          compacted: true,
          estimatedAfterCompaction: true,
          source: 'Antigravity context window usage',
        }
      );
    }
    const prevUsed = tokenCountFn(lastChatCw?.estimatedTokensUsed) ?? tokenCountFn(fallbackCw?.estimatedTokensUsed);
    const est = estimatePostCompactionTokens(latestCompaction, Number(steps?.length) || 0, prevUsed, fallbackMax);
    return contextMetrics(
      { estimatedTokensUsed: est, maxContextTokens: hostFallbackMax },
      {
        model,
        sampledAt: latestCompaction.timeIso || lastActiveAt || lastChatInfo?.createdAt || null,
        compacted: true,
        estimatedAfterCompaction: true,
        source: 'Antigravity post-compaction estimate',
      }
    );
  }

  // 3) Latest main chat chatStartMetadata.contextWindowMetadata (calibrated & bounded, clean fallback)
  const rawCwUsed = tokenCountFn(lastChatCw?.estimatedTokensUsed);
  const fallbackCwUsed = !lastChatInfo?.hasCw && rawUsageTokens === null ? tokenCountFn(fallbackCw?.estimatedTokensUsed) : null;
  const cwUsed = rawCwUsed ?? fallbackCwUsed;
  const hostCwMax = positiveTokenCount(lastChatCw?.maxContextTokens, tokenCountFn) || hostFallbackMax;
  const cwMax = hostCwMax || modelRefMax || null;
  const calibratedUsage = capUsage(cwMax);
  if (cwUsed !== null || calibratedUsage !== null) {
    const boundedCwUsed = cwUsed !== null && cwMax > 0 ? Math.min(cwUsed, cwMax) : cwUsed;
    const finalUsed =
      boundedCwUsed !== null && calibratedUsage !== null
        ? Math.max(boundedCwUsed, calibratedUsage)
        : (boundedCwUsed ?? calibratedUsage);
    return contextMetrics(
      { estimatedTokensUsed: finalUsed, maxContextTokens: hostCwMax },
      { model, sampledAt: lastChatInfo?.createdAt || lastChatWithCw?.createdAt || null }
    );
  }
  return null;
}
