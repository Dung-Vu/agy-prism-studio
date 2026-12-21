import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

import {
  canonicalModelBase,
  detectRouteMismatch,
  extractCoreModelKey,
  trajectoryMetrics,
} from '../vendor/pulse-dashboard/sidecars/panel/metrics.mjs';
import {
  contextMetrics,
  formatModelName,
  modelContextCapacity,
} from '../vendor/pulse-dashboard/sidecars/panel/context.mjs';
import { normalizeApiProvider } from '../vendor/pulse-dashboard/sidecars/panel/renderer-rpc-normalizers.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const usageCore = require(path.join(ROOT, 'usage-core.js'));

const CID = '11111111-2222-4333-8444-555555555555';

test('-tiered 3-layer routing: same-core -tiered passes (incl. explicit High/Low), while cross-family, used_claude, and canary/exp/internal stay flagged', () => {
  assert.equal(detectRouteMismatch({ selectedModel: null, routedModel: 'gemini-4-neon-tiered' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', routedModel: 'gemini-4-neon-tiered' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', modelEnum: 'MODEL_GEMINI_4_NEON_TIERED' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Carbon (Default)', routedModel: 'gemini-4-carbon-tiered' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', routedModel: 'gemini-4-neon-tiered', customMetadata: [{ key: 'used_gemini', value: 'true' }] }), false);

  // Under the 3-layer methodology, same-core -tiered is NEVER a gray mismatch even when UI selects (High)/(Low).
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Carbon (High)', routedModel: 'gemini-4-carbon-tiered' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon (Low)', routedModel: 'gemini-4-neon-tiered' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Carbon (High)', routedModel: 'gemini-4-carbon-ab' }), false);

  // Cross-family, used_claude downgrade, and explicit experiment suffixes MUST still warn.
  assert.equal(detectRouteMismatch({ selectedModel: 'Claude Opus 4.6', routedModel: 'gemini-4-neon-tiered' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', routedModel: 'claude-sonnet-4-6', customMetadata: { used_claude: 'true' } }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', routedModel: '', customMetadata: { used_claude: 'true' } }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', routedModel: 'gemini-4-neon-canary' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', routedModel: 'gemini-4-neon-exp' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', routedModel: 'gemini-4-neon-experimental' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', routedModel: 'gemini-4-neon-preview' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', routedModel: 'gemini-4-neon-internal' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini 4 Neon', routedModel: 'rev19-uic3-internal' }), true);
  assert.equal(
    detectRouteMismatch({
      selectedModel: 'Gemini 4 Carbon (High)',
      routedModel: 'gemini-4-carbon',
      modelEnum: 'MODEL_GEMINI_4_CARBON_INTERNAL',
      knownModelEnums: new Map([['1035', 'MODEL_GEMINI_4_CARBON_HIGH']]),
    }),
    true
  );

  // Opaque custom responseModel without internal/experiment marker stays non-mismatch and preserves selected model
  const opaqueRes = trajectoryMetrics({
    trajectory: {
      steps: [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: '2026-12-07T01:00:00.000Z' } }],
      generatorMetadata: [{
        stepIndices: [0],
        chatModel: {
          selectedModel: 'Gemini 4 Argon (High)',
          responseModel: 'opaque-custom-v2',
          usage: { inputTokens: '5000', outputTokens: '200', cacheReadTokens: '45000', apiProvider: 24, responseId: 'op1' },
        },
      }],
    },
  });
  assert.equal(opaqueRes.routeMismatch, false);
  assert.equal(opaqueRes.routedModel, 'opaque-custom-v2');
  assert.equal(opaqueRes.selectedModel, 'Gemini 4 Argon (High)');
  assert.equal(opaqueRes.model, 'Gemini 4 Argon (High)');
  assert.equal(opaqueRes.context.maxTokens, 1048576);
});

test('Gemini Helium (2He) routing, 1M context capacity, RPC provider normalization, and rollup compatibility (with Argon legacy preserved)', () => {
  assert.equal(formatModelName('gemini-helium-low'), 'Gemini Helium (Low)');
  assert.equal(formatModelName('gemini-helium-medium'), 'Gemini Helium (Medium)');
  assert.equal(formatModelName('gemini-helium-high'), 'Gemini Helium (High)');
  assert.equal(formatModelName('gemini-helium-xhigh'), 'Gemini Helium (XHigh)');
  assert.equal(formatModelName('Gemini Helium (Extra High)'), 'Gemini Helium (Extra High)');
  assert.equal(formatModelName('gemini-4-argon-high'), 'Gemini Argon (High)');

  for (const m of ['gemini-helium-low', 'gemini-helium-medium', 'gemini-helium-high', 'gemini-helium-xhigh', 'Gemini Helium (Extra High)']) {
    assert.equal(modelContextCapacity(m), 1048576, `${m} must resolve 1M context capacity`);
  }
  assert.equal(canonicalModelBase('Gemini Helium (Extra High)'), 'gemini helium');
  assert.equal(canonicalModelBase('gemini-helium-xhigh'), 'gemini helium');

  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Helium (High)', routedModel: 'gemini-helium-xhigh' }), false);
  assert.equal(
    detectRouteMismatch({
      selectedModel: 'Gemini Helium (High)',
      routedModel: 'gemini-helium',
      modelEnum: 'MODEL_GEMINI_HELIUM_HIGH',
      knownModelEnums: new Map([['1040', 'MODEL_GEMINI_HELIUM_HIGH']]),
    }),
    false
  );
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Helium (High)', routedModel: 'gemini-4-neon' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Helium (High)', routedModel: 'claude-sonnet-4-6' }), true);

  assert.equal(normalizeApiProvider(undefined, { modelDisplayName: 'Gemini Helium (High)' }), 'API_PROVIDER_GOOGLE_GEMINI');
  assert.equal(normalizeApiProvider(0, { responseModel: 'gemini-helium-xhigh' }), 'API_PROVIDER_GOOGLE_GEMINI');

  const rollup = usageCore.aggregateUsageRollup(
    [
      {
        cascadeId: 'he-1',
        days: {
          '2026-12-18': {
            calls: 2,
            input: 200,
            output: 100,
            cacheRead: 0,
            cacheWrite: 0,
            total: 300,
            hours: new Array(24).fill(0),
            models: {
              'gemini-helium-high': { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150 },
              'Gemini Helium (High)': { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150 },
              'gemini-4-argon-high': { calls: 1, input: 50, output: 25, cacheRead: 0, cacheWrite: 0, total: 75 },
            },
          },
        },
      },
    ],
    'all',
    0.5,
    false,
    new Date('2026-12-18T12:00:00Z')
  );
  assert.equal(rollup.models.find((m) => m.id === 'Gemini Helium (High)')?.tokens, 300);
  assert.equal(rollup.models.find((m) => m.id === 'Gemini Argon (High)')?.tokens, 75);
});

test('3-layer zero-false-positive routing matrix: 2.42.0 label drop, authoritative modelId, bare elements, Orchestrator, single-char suffixes (-s/-b/-n/-r), 1M capacity & ironclad mismatches', () => {
  const known242 = new Map([
    ['1535', 'gemini-4-neon-xhigh'],
    ['MODEL_PLACEHOLDER_M535', 'gemini-4-neon-xhigh'],
    ['1427', 'gemini-4-carbon-high'],
    ['MODEL_PLACEHOLDER_M427', 'gemini-4-carbon-high'],
    ['1559', 'gemini-helium-xhigh'],
    ['MODEL_PLACEHOLDER_M559', 'gemini-helium-xhigh'],
    ['1537', 'gemini-pro-orchestrator-neon'],
  ]);

  // Core key extraction is generation-agnostic and neutral to effort, -tiered, bare elements & single-letter suffixes
  assert.equal(extractCoreModelKey('Gemini Neon (XHigh)'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon-tiered'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon-s'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon-b'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon-n'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon-r'), 'gemini:neon');
  assert.equal(extractCoreModelKey('neon'), 'gemini:neon');
  assert.equal(extractCoreModelKey('carbon'), 'gemini:carbon');
  assert.equal(extractCoreModelKey('hydrogen'), 'gemini:hydrogen');
  assert.equal(extractCoreModelKey('helium'), 'gemini:helium');
  assert.equal(extractCoreModelKey('gemini-pro-orchestrator-helium'), 'gemini:orchestrator');
  assert.equal(formatModelName('gemini-pro-orchestrator-helium'), 'Orchestrator (Helium)');
  assert.equal(formatModelName('gemini-4-neon-xhigh'), 'Gemini Neon (XHigh)');
  assert.equal(formatModelName('gemini-4-carbon-high'), 'Gemini Carbon (High)');
  assert.equal(formatModelName('gemini-4-hydrogen-tiered'), 'Gemini Hydrogen');

  // 1M reference capacity preserved for -tiered and single-letter suffixes (-s/-b/-n/-r)
  for (const m of ['gemini-4-neon-s', 'gemini-4-neon-b', 'gemini-4-neon-n', 'gemini-4-neon-r', 'gemini-4-neon-tiered', 'gemini-4-neon-high-s', 'gemini-4-neon-s-high', 'gemini-helium-s', 'gemini-pro-orchestrator-helium']) {
    assert.equal(modelContextCapacity(m), 1048576, `${m} must retain 1M context capacity`);
  }

  // Zero false positives across live 2.42.0 samples, renamed UI labels, bare names, -tiered, Orchestrator, and single-letter suffixes
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-neon', modelEnum: 'MODEL_PLACEHOLDER_M535', knownModelEnums: known242 }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Renamed Marketing Label (XHigh)', routedModel: 'gemini-4-neon', modelEnum: 'MODEL_PLACEHOLDER_M535', requestedEnum: '1535', knownModelEnums: known242 }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Carbon (High)', routedModel: 'gemini-4-carbon' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'neon', routedModel: 'gemini-4-neon' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'carbon', routedModel: 'gemini-4-carbon' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Hydrogen (High)', routedModel: 'gemini-4-hydrogen-tiered' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Helium (XHigh)', routedModel: 'gemini-helium' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Orchestrator (Neon)', routedModel: 'gemini-4-hydrogen' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Orchestrator (Helium)', routedModel: 'gemini-helium-xhigh' }), false);
  for (const suf of ['s', 'b', 'n', 'r']) {
    assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: `gemini-4-neon-${suf}`, modelEnum: 'MODEL_PLACEHOLDER_M535', knownModelEnums: known242 }), false);
  }

  // Ironclad true mismatches MUST still flag true
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-3.8-flash' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-carbon' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'claude-opus-5-5' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-neon-canary' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Orchestrator (Neon)', routedModel: 'gemini-4-neon-canary' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Orchestrator (Neon)', routedModel: 'claude-sonnet-5-5' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-neon-exp' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-neon-preview' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-neon-internal' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'rev19-uic3-internal' }), true);
});

test('T-11: static placeholder fallbacks map MODEL_PLACEHOLDER_M535/M427 cleanly across context.mjs and usage-core.js', () => {
  const ctxM535 = contextMetrics({ estimatedTokensUsed: 32000, maxContextTokens: 0 }, { model: 'MODEL_PLACEHOLDER_M535' });
  assert.equal(ctxM535.model, 'Gemini Neon (XHigh)');
  assert.equal(ctxM535.maxTokens, 1048576);
  assert.equal(modelContextCapacity('model_placeholder_m535'), 1048576);

  const ctxM427 = contextMetrics({ estimatedTokensUsed: 16000, maxContextTokens: 0 }, { model: 'MODEL_PLACEHOLDER_M427' });
  assert.equal(ctxM427.model, 'Gemini Carbon (High)');
  assert.equal(ctxM427.maxTokens, 1048576);

  const rec = usageCore.analyzeTrajectoryForUsage({
    trajectory: {
      steps: [{ metadata: { createdAt: '2026-12-16T10:00:00.000Z' } }],
      generatorMetadata: [{
        stepIndices: [0],
        chatModel: {
          model: 'MODEL_PLACEHOLDER_M535',
          chatStartMetadata: { createdAt: '2026-12-16T10:00:00.000Z' },
          usage: { inputTokens: '1200', outputTokens: '300' },
        },
      }],
    },
  }, null, CID);
  const rollup = usageCore.aggregateUsageRollup([rec], 'all', null, false, new Date('2026-12-16T12:00:00.000Z'));
  const modelIds = rollup.models.map((m) => m.id);
  assert.equal(modelIds.includes('Gemini Neon (XHigh)'), true);
  assert.equal(modelIds.includes('MODEL_PLACEHOLDER_M535'), false);
});
