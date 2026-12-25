import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildUsageDiskCacheSerialized } from '../src/daemon/telemetry-cache.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const usageCore = require(path.join(ROOT, 'usage-core.js'));
const homeStorage = require(path.join(ROOT, 'src', 'runtime', 'home-studio-storage.js'));

const mkGuid = (n) => `bbbb1111-2222-4333-8444-${String(n).padStart(12, '0')}`;

function makeRec(id, { total = 5000, calls = 1, lastModifiedSec = 1765000000, subagent = false, parentId = '', day = '2026-12-06' } = {}) {
  return {
    cascadeId: id,
    stepCount: 4,
    lastModifiedSec,
    gmCount: calls,
    subagent,
    workspace: 'agy-prism-studio',
    parentId,
    calls,
    days: {
      [day]: {
        calls,
        input: Math.floor(total * 0.7),
        output: Math.ceil(total * 0.3),
        cacheRead: 0,
        cacheWrite: 0,
        total,
        hours: new Array(24).fill(0),
        models: { 'Gemini Neon (High)': { calls, input: Math.floor(total * 0.7), output: Math.ceil(total * 0.3), cacheRead: 0, cacheWrite: 0, total } },
      },
    },
  };
}

test('#520: usage caches retain 4000 records per scope and 8000 overall within storage budgets', () => {
  const records = new Map();
  for (let i = 0; i <= 4000; i += 1) {
    records.set(mkGuid(i), { lastModifiedSec: i + 1, days: { '2026-12-06': { calls: 1, total: 10 } } });
  }
  const payload = homeStorage.buildTieredLocalPayload(records);
  assert.equal(payload.fullEntries.length, 4000);
  assert.deepEqual(payload.evictedIds, [mkGuid(0)]);
  assert.ok(payload.json.length <= homeStorage.LS_CHAR_BUDGET);

  const bucket = new Map([...records].map(([id, record]) => [id, { lastModifiedSec: record.lastModifiedSec, record }]));
  const scopes = new Map([
    ['local', bucket],
    ['ssh:one', bucket],
    ['ssh:two', new Map([[mkGuid(0), bucket.get(mkGuid(0))]])],
  ]);
  const serialized = buildUsageDiskCacheSerialized({ _usageDiskCache: scopes });
  assert.ok(Buffer.byteLength(serialized) <= 4 * 1024 * 1024);
  const saved = JSON.parse(serialized).scopes;
  assert.equal(Object.keys(saved.local).length, 4000);
  assert.equal(Object.keys(saved['ssh:one']).length, 4000);
  assert.equal(saved['ssh:two'], undefined);
});

test('#520: home-studio-storage retains all main sessions + subagent bursts under 4000 record cap and disk cache preserves 4000 records per scope', () => {
  const nowDate = new Date('2026-12-06T12:00:00Z');
  const baseSec = Math.floor(nowDate.getTime() / 1000);
  const inputMap = new Map();
  const mainIds = [];
  for (let i = 0; i < 10; i += 1) {
    const id = mkGuid(100 + i);
    mainIds.push(id);
    inputMap.set(id, makeRec(id, { total: 50000, calls: 3, lastModifiedSec: baseSec - 86400 * 30 - i, subagent: false, day: '2026-11-05' }));
  }
  for (let i = 0; i < 150; i += 1) {
    const id = mkGuid(500 + i);
    inputMap.set(id, makeRec(id, { total: 2000, calls: 1, lastModifiedSec: baseSec - i, subagent: true, parentId: mainIds[0], day: '2026-12-06' }));
  }

  const tiered = homeStorage.buildTieredLocalPayload(inputMap);
  assert.equal(tiered.fullEntries.length, 160);
  const keptRecs = tiered.fullEntries.map(([, r]) => r);
  const expectedKept = usageCore.aggregateUsageRollup(keptRecs, 'all', 0.07, 'en', nowDate, { includeArchived: true });
  const recovered = usageCore.aggregateUsageRollup(Object.values(JSON.parse(tiered.json)), 'all', 0.07, 'en', nowDate, { includeArchived: true });
  assert.equal(recovered.sessions, 10, 'All 10 main sessions must remain counted');
  assert.equal(recovered.tokens, expectedKept.tokens, 'Hot + cold folded payload must preserve 100% of kept tokens');

  // Backend disk cache trimming retains up to 4000 newest records per scope within 4MB budget
  const diskBucket = new Map();
  for (const id of mainIds) {
    const rec = inputMap.get(id);
    diskBucket.set(id, { stepCount: rec.stepCount, lastModifiedSec: baseSec + 100, record: rec });
  }
  for (let i = 0; i < 4050; i += 1) {
    const id = mkGuid(9000 + i);
    const rec = makeRec(id, { total: 4000, calls: 1, lastModifiedSec: baseSec - i, subagent: true, parentId: mainIds[0], day: '2026-12-06' });
    diskBucket.set(id, { stepCount: rec.stepCount, lastModifiedSec: rec.lastModifiedSec, record: rec });
  }

  const serialized = buildUsageDiskCacheSerialized({ _usageDiskCache: new Map([['local', diskBucket]]) });
  assert.ok(serialized, 'Serialized disk cache must fit within 4MB budget');
  const parsed = JSON.parse(serialized);
  const savedLocal = parsed.scopes.local;
  assert.equal(Object.keys(savedLocal).length, 4000);
  for (const id of mainIds) {
    assert.ok(savedLocal[id], `Disk cache trim must preserve active main session ${id}`);
  }
});
