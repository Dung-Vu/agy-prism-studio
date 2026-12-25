import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  formatModelName,
  modelContextCapacity,
  modelContextReference,
} from '../vendor/pulse-dashboard/sidecars/panel/context.mjs';
import {
  fallbackQuotaFromUserStatus,
  MetricsStore,
} from '../vendor/pulse-dashboard/sidecars/panel/store.mjs';
import {
  collectQuotaAnchors,
} from '../vendor/pulse-dashboard/sidecars/panel/quota-fallback.mjs';
import { buildRendererRpcExpression } from '../vendor/pulse-dashboard/sidecars/panel/renderer-rpc-adapter.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const usageCore = require(path.join(ROOT, 'usage-core.js'));

test('#532: weekly quota <6h from reset stays weekly via known anchors & period fields and never overwrites real 5h', async (t) => {
  const now = Date.parse('2026-12-25T00:00:00.000Z');
  const atH = (h) => new Date(now + h * 3600 * 1000).toISOString();

  // Direct unit check with explicit period/windowDuration & anchor match
  const direct = fallbackQuotaFromUserStatus({
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: 0.12, resetTime: atH(2) } },
          { label: 'Gemini 4 Carbon', quotaInfo: { remainingFraction: 0.85, resetTime: atH(4) } },
          { label: 'Claude Sonnet 4.6', quotaInfo: { remainingFraction: 0.30, resetTime: atH(1.5), windowDuration: '604800s' } },
        ],
      },
    },
  }, now, { gemini: { '5h': [Date.parse(atH(4))], weekly: [Date.parse(atH(2))] } });
  const gem = direct.find((g) => g.id === 'gemini');
  const cl = direct.find((g) => g.id === 'claude');
  assert.equal(gem.windows.weekly.remaining, 0.12);
  assert.equal(gem.windows.weekly.resetAt, atH(2));
  assert.equal(gem.windows['5h'].remaining, 0.85);
  assert.equal(gem.windows['5h'].resetAt, atH(4));
  assert.equal(cl.windows.weekly.remaining, 0.30);

  // Explicit metadata fields (period, bucketId, durationSeconds) classify <6h reset accurately without anchors
  const byMeta = fallbackQuotaFromUserStatus({
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: 0.18, resetTime: atH(1), period: 'WEEKLY' } },
          { label: 'Gemini 4 Carbon', quotaInfo: { remainingFraction: 0.72, resetTime: atH(3), bucketId: 'gemini-5h-bucket' } },
          { label: 'Claude Opus 4.6', quotaInfo: { remainingFraction: 0.44, resetTime: atH(0.5), durationSeconds: 604800 } },
        ],
      },
    },
  }, now);
  assert.equal(byMeta.find((g) => g.id === 'gemini').windows.weekly.remaining, 0.18);
  assert.equal(byMeta.find((g) => g.id === 'gemini').windows['5h'].remaining, 0.72);
  assert.equal(byMeta.find((g) => g.id === 'claude').windows.weekly.remaining, 0.44);

  // collectQuotaAnchors extracts reset timestamps from both summary & existing group structures
  const anchors = collectQuotaAnchors([{
    id: 'gemini',
    windows: {
      '5h': { resetAt: atH(4) },
      weekly: { resetAt: atH(2) },
    },
  }]);
  assert.deepEqual(anchors.gemini['5h'], [Date.parse(atH(4))]);
  assert.deepEqual(anchors.gemini.weekly, [Date.parse(atH(2))]);

  // renderer-rpc-adapter preserves quotaInfo period/windowDuration/durationSeconds/bucketId metadata
  const userStatusExpr = buildRendererRpcExpression('GetUserStatus', {});
  assert.match(userStatusExpr, /bucketId:/);
  assert.match(userStatusExpr, /windowDuration:/);
  assert.match(userStatusExpr, /durationSeconds:/);

  // MetricsStore end-to-end: first poll has cached quotaSummary, second poll is userStatus-only
  let withSummary = true;
  const origNow = Date.now;
  Date.now = () => now;
  t.after(() => { Date.now = origNow; });
  const store = new MetricsStore({
    async discover() { return { pid: 1, mode: 'renderer-proxy' }; },
    async call() {
      return {
        userStatus: {
          email: 'q532@example.com',
          cascadeModelConfigData: {
            clientModelConfigs: [
              { label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: 0.10, resetTime: atH(2) } },
              { label: 'Gemini 4 Carbon', quotaInfo: { remainingFraction: 0.82, resetTime: atH(4) } },
            ],
          },
        },
        ...(withSummary ? {
          quotaSummaryAt: now - 60000,
          quotaSummary: {
            groups: [{
              displayName: 'Gemini',
              buckets: [
                { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.15, resetTime: atH(2) },
                { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.88, resetTime: atH(4) },
              ],
            }],
          },
        } : {}),
      };
    },
  }, { background: null, transcripts: null });
  t.after(() => store.dispose());

  await store.refreshQuota(true);
  assert.equal(store.quota[0].windows.weekly.remaining, 0.10);
  assert.equal(store.quota[0].windows['5h'].remaining, 0.82);

  withSummary = false;
  await store.refreshQuota(true);
  assert.equal(store.quota[0].windows.weekly.remaining, 0.10, 'this.quota weekly anchor keeps <6h item in weekly');
  assert.equal(store.quota[0].windows['5h'].remaining, 0.82, 'real 5h window must not be overwritten');
});

test('#532: 2.43.1 bare model enum alias model_placeholder_m381 & MODEL_GEMINI_4_NEON_XHIGH fallback', () => {
  assert.equal(formatModelName('model_placeholder_m381'), 'Gemini Flash Next');
  assert.equal(formatModelName('MODEL_PLACEHOLDER_M381'), 'Gemini Flash Next');
  assert.equal(modelContextCapacity('model_placeholder_m381'), 1048576);
  assert.equal(modelContextReference('MODEL_PLACEHOLDER_M381')?.tokens, 1048576);
  assert.equal(formatModelName('MODEL_GEMINI_4_NEON_XHIGH'), 'Gemini Neon (XHigh)');

  const ts = Math.floor(new Date('2026-12-24T10:00:00Z').getTime() / 1000);
  const rec = usageCore.analyzeTrajectoryForUsage({
    trajectory: {
      steps: [{ metadata: { createdAt: { seconds: String(ts) } } }],
      generatorMetadata: [{ stepIndices: [0], chatModel: { model: 'model_placeholder_m381', usage: { inputTokens: '500', outputTokens: '50' } } }],
    },
  }, null, 'cid-m381');
  const roll = usageCore.aggregateUsageRollup([rec], 'all', 0, false, new Date('2026-12-24T12:00:00Z'));
  assert.equal(roll.models[0]?.id, 'Gemini Flash Next');
});
