import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const skinMod = require(path.join(ROOT, 'vendor', 'pulse-dashboard', 'capsule-skin.js'));
const layoutMod = require(path.join(ROOT, 'vendor', 'pulse-dashboard', 'telemetry-popover-layout.js'));
const usageCore = require(path.join(ROOT, 'usage-core.js'));

function createMockUiEnv() {
  const lsMem = new Map();
  const makeNode = (tag) => {
    const attrs = new Map();
    const styles = new Map();
    const listeners = new Map();
    const children = [];
    const node = {
      nodeType: 1,
      tagName: String(tag || 'div').toUpperCase(),
      children,
      childNodes: children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      hidden: false,
      textContent: '',
      shadowRoot: null,
      style: {
        width: '',
        order: '',
        transition: '',
        transform: '',
        setProperty(k, v) { styles.set(String(k), String(v)); },
        getPropertyValue(k) { return styles.get(String(k)) || ''; },
        removeProperty(k) { styles.delete(String(k)); },
      },
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v || '')); },
      get className() { return attrs.get('class') || ''; },
      set className(v) { attrs.set('class', String(v || '')); },
      get nextSibling() {
        const sibs = this.parentNode?.children || [];
        const i = sibs.indexOf(this);
        return i >= 0 ? (sibs[i + 1] || null) : null;
      },
      setAttribute(k, v) {
        const ks = String(k);
        attrs.set(ks, String(v));
        if (ks === 'hidden') this.hidden = true;
      },
      getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
      hasAttribute(k) { return attrs.has(String(k)); },
      removeAttribute(k) {
        const ks = String(k);
        attrs.delete(ks);
        if (ks === 'hidden') this.hidden = false;
      },
      appendChild(ch) {
        if (!ch) return ch;
        if (ch.parentNode && ch.parentNode.children) {
          const i = ch.parentNode.children.indexOf(ch);
          if (i >= 0) ch.parentNode.children.splice(i, 1);
        }
        ch.parentNode = this;
        ch.parentElement = this;
        children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        const i = children.indexOf(ref);
        if (i < 0) return this.appendChild(ch);
        if (ch.parentNode && ch.parentNode.children) {
          const oi = ch.parentNode.children.indexOf(ch);
          if (oi >= 0) ch.parentNode.children.splice(oi, 1);
        }
        ch.parentNode = this;
        ch.parentElement = this;
        children.splice(i, 0, ch);
        return ch;
      },
      remove() {
        if (this.parentNode && this.parentNode.children) {
          const i = this.parentNode.children.indexOf(this);
          if (i >= 0) this.parentNode.children.splice(i, 1);
        }
        this.parentNode = null;
        this.parentElement = null;
      },
      addEventListener(t, fn) {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t).push(fn);
      },
      removeEventListener(t, fn) {
        const arr = listeners.get(t);
        if (!arr) return;
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      },
      matches(sel) {
        return String(sel || '').split(',').some((part) => {
          let s = part.trim();
          if (!s) return false;
          const attrMatches = [...s.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
          s = s.replace(/\[[^\]]*\]/g, '');
          const idMatches = [...s.matchAll(/#([a-zA-Z0-9_-]+)/g)];
          s = s.replace(/#[a-zA-Z0-9_-]+/g, '');
          const clsMatches = [...s.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
          s = s.replace(/\.[a-zA-Z0-9_-]+/g, '').trim();
          if (s && s !== '*' && this.tagName !== s.toUpperCase()) return false;
          for (const [, id] of idMatches) if (this.id !== id) return false;
          for (const [, c] of clsMatches) if (!this.className.split(/\s+/).includes(c)) return false;
          for (const [, k, v] of attrMatches) {
            if (!this.hasAttribute(k)) return false;
            if (v !== undefined && this.getAttribute(k) !== v) return false;
          }
          return true;
        });
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (c.matches?.(sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      getElementById(id) { return this.querySelector(`#${id}`); },
      attachShadow() {
        const sr = makeNode('#shadow-root');
        sr.host = this;
        this.shadowRoot = sr;
        return sr;
      },
    };
    return node;
  };

  const doc = {
    documentElement: makeNode('html'),
    createElement: (t) => makeNode(t),
    createElementNS: (_ns, t) => makeNode(t),
  };
  const win = {
    document: doc,
    __agCsUsageCore: usageCore,
    localStorage: {
      getItem: (k) => (lsMem.has(k) ? lsMem.get(k) : null),
      setItem: (k, v) => lsMem.set(k, String(v)),
    },
  };
  const buildFallbackBar = ({ openCard = false } = {}) => {
    const parts = skinMod.createFallbackDom(doc, { 'data-ag-prism-fallback': '1' }, skinMod.FB_I18N.en);
    if (openCard && parts.xD) parts.xD.hidden = false;
    return { parts };
  };
  return { win, doc, buildFallbackBar };
}

test('Issue #533 frontend guard: capsule-skin & telemetry-popover-layout never render raw MODEL_PLACEHOLDER_* (or lightning badge), keep raw code in title, and preserve real mismatches', () => {
  const { win, doc, buildFallbackBar } = createMockUiEnv();
  const { parts } = buildFallbackBar({ openCard: true });
  const sr = parts.sr;

  const groups = [
    { id: 'gemini-pro', name: 'Gemini', windows: { '5h': { available: true, remaining: 0.77 } } },
    { id: 'claude-pool', name: 'Claude', windows: { '5h': { available: true, remaining: 0.33 } } },
  ];

  // 1) capsule-skin: unmapped MODEL_PLACEHOLDER_M999 in routedModel + routeMismatch=true falls back to selectedModel/model, hides lightning, preserves raw code in title
  skinMod.paintFallbackDom(parts, {
    groups,
    speed: {
      model: 'MODEL_PLACEHOLDER_M999',
      routedModel: 'MODEL_PLACEHOLDER_M999',
      selectedModel: 'Gemini Neon (XHigh)',
      modelEnum: 'MODEL_PLACEHOLDER_M999',
      routeMismatch: true,
      context: {
        model: 'MODEL_PLACEHOLDER_M999',
        routedModel: 'MODEL_PLACEHOLDER_M999',
        selectedModel: 'Gemini Neon (XHigh)',
        modelEnum: 'MODEL_PLACEHOLDER_M999',
        routeMismatch: true,
        usedTokens: 48000,
        maxTokens: 1048576,
        usedFraction: 0.046,
      },
    },
  }, 0, { win, str: skinMod.FB_I18N.en, mSet: null, qm: 'compact', isLe: false, cardOpen: false });

  const mEl = sr.getElementById('context-model');
  const mmEl = sr.getElementById('context-route-mm');
  assert.equal(mEl.textContent, 'Gemini Neon (XHigh)', 'capsule-skin must fall back to selectedModel instead of rendering raw MODEL_PLACEHOLDER_*');
  assert.equal(mEl.textContent.includes('MODEL_PLACEHOLDER'), false);
  assert.equal(mEl.textContent.includes('\u26a1'), false);
  assert.equal(mEl.hasAttribute('data-mismatch'), false, 'raw placeholder must not mark data-mismatch="1"');
  assert.equal(mmEl.hidden, true, 'raw placeholder must keep #context-route-mm hidden');
  assert.equal(parts.xC.hasAttribute('data-route-mismatch'), false);
  assert.ok(mEl.getAttribute('title').includes('MODEL_PLACEHOLDER_M999'), 'raw placeholder code must remain in title tooltip');
  assert.equal(sr.getElementById('five-balance').textContent, '77%', 'quota group must still resolve to Gemini via friendly selectedModel');

  // Extreme case: every model field is a raw placeholder -> falls back to em-dash (never leaks raw placeholder text)
  skinMod.paintFallbackDom(parts, {
    groups,
    speed: {
      model: 'MODEL_PLACEHOLDER_M998',
      routedModel: 'MODEL_PLACEHOLDER_M998',
      selectedModel: 'MODEL_PLACEHOLDER_M998',
      routeMismatch: true,
      context: { model: 'MODEL_PLACEHOLDER_M998', routedModel: 'MODEL_PLACEHOLDER_M998', routeMismatch: true, usedTokens: 1000, maxTokens: 512000 },
    },
  }, 0, { win, str: skinMod.FB_I18N.en, mSet: null, qm: 'compact', isLe: false, cardOpen: false });
  assert.equal(mEl.textContent, '—');
  assert.ok(mEl.getAttribute('title').includes('MODEL_PLACEHOLDER_M998'));

  // 2) telemetry-popover-layout: unmapped MODEL_PLACEHOLDER_M999 falls back to sm || m, hides lightning & arrow, preserves title
  const bw = doc.createElement('div');
  const qE = doc.createElement('div');
  parts.xD.appendChild(bw);
  parts.xD.appendChild(qE);
  const h = layoutMod.attach({
    sr, cd: parts.xD, hd: sr.querySelector('.heading'), bw, qE, doc, win, storage: win.localStorage,
    st: {
      f: 0.2, u: 200000, mx: 1048576,
      m: 'Gemini Neon (XHigh)',
      rm: 'MODEL_PLACEHOLDER_M999',
      sm: 'Gemini Neon (XHigh)',
      me: 'MODEL_PLACEHOLDER_M999',
      mm: true,
    },
  });
  assert.ok(h);
  assert.equal(h.M.hidden, false);
  assert.equal(h.N.textContent, 'Gemini Neon (XHigh)');
  assert.equal(h.N.textContent.includes('MODEL_PLACEHOLDER'), false);
  assert.equal(h.MB.hidden, true, 'popover layout must hide lightning badge for raw unmapped placeholder');
  assert.equal(h.MS.hidden, true, 'popover layout must hide selected-> arrow for raw unmapped placeholder');
  assert.equal(h.M.hasAttribute('data-mismatch'), false);
  assert.ok(h.M.getAttribute('title').includes('MODEL_PLACEHOLDER_M999'), 'popover layout title must retain raw placeholder code');

  // Fallback to st.m when sm is absent
  layoutMod.sync({
    sr, win,
    st: { f: 0.2, u: 200000, mx: 1048576, m: 'Gemini Carbon (High)', rm: 'MODEL_PLACEHOLDER_M997', mm: true },
  });
  assert.equal(h.N.textContent, 'Gemini Carbon (High)');
  assert.equal(h.MB.hidden, true);
  assert.ok(h.M.getAttribute('title').includes('MODEL_PLACEHOLDER_M997'));

  // Real cross-model mismatch still displays lightning badge & arrow cleanly
  layoutMod.sync({
    sr, win,
    st: { f: 0.3, u: 60000, mx: 200000, m: 'Claude Sonnet 4.6', sm: 'Claude Sonnet 4.6', rm: 'gemini-4-carbon', me: 'MODEL_PLACEHOLDER_M530', mm: true },
  });
  assert.equal(h.N.textContent, 'gemini-4-carbon');
  assert.equal(h.MB.hidden, false, 'real cross-model mismatch must still show lightning badge');
  assert.equal(h.MS.hidden, false);
  assert.equal(h.MS.textContent, 'Claude Sonnet 4.6 \u2192');
  assert.equal(h.M.getAttribute('data-mismatch'), '1');
  layoutMod.detach(sr);
});

test('Issue #533 usage-core: syncs all 23 verified 2.43.1 MODEL_PLACEHOLDER_* aliases, coalesces Orchestrator/Helium/Claude 5.5, and falls back unknown placeholders to friendly modelDisplayName/selectedModel', () => {
  const expected2431 = [
    ['MODEL_PLACEHOLDER_M532', 'Gemini Neon (High)'],
    ['MODEL_PLACEHOLDER_M533', 'Gemini Neon (Medium)'],
    ['MODEL_PLACEHOLDER_M534', 'Gemini Neon (Low)'],
    ['MODEL_PLACEHOLDER_M535', 'Gemini Neon (XHigh)'],
    ['MODEL_PLACEHOLDER_M427', 'Gemini Carbon (High)'],
    ['MODEL_PLACEHOLDER_M437', 'Gemini Carbon (Medium)'],
    ['MODEL_PLACEHOLDER_M438', 'Gemini Carbon (Low)'],
    ['MODEL_PLACEHOLDER_M556', 'Gemini Helium (High)'],
    ['MODEL_PLACEHOLDER_M557', 'Gemini Helium (Medium)'],
    ['MODEL_PLACEHOLDER_M558', 'Gemini Helium (Low)'],
    ['MODEL_PLACEHOLDER_M559', 'Gemini Helium (XHigh)'],
    ['MODEL_PLACEHOLDER_M525', 'Gemini Hydrogen (High)'],
    ['MODEL_PLACEHOLDER_M526', 'Gemini Hydrogen (Medium)'],
    ['MODEL_PLACEHOLDER_M527', 'Gemini Hydrogen (Low)'],
    ['MODEL_PLACEHOLDER_M528', 'Gemini Hydrogen (XHigh)'],
    ['MODEL_PLACEHOLDER_M537', 'Orchestrator (Neon)'],
    ['MODEL_PLACEHOLDER_M667', 'Orchestrator (Carbon)'],
    ['MODEL_PLACEHOLDER_M400', 'Claude Opus 5.5 (Low)'],
    ['MODEL_PLACEHOLDER_M401', 'Claude Opus 5.5 (Medium)'],
    ['MODEL_PLACEHOLDER_M402', 'Claude Opus 5.5 (High)'],
    ['MODEL_PLACEHOLDER_M403', 'Claude Sonnet 5.5 (Low)'],
    ['MODEL_PLACEHOLDER_M404', 'Claude Sonnet 5.5 (Medium)'],
    ['MODEL_PLACEHOLDER_M405', 'Claude Sonnet 5.5 (High)'],
    ['MODEL_PLACEHOLDER_M318', 'Gemini 3.8 Flash (High)'],
    ['MODEL_PLACEHOLDER_M381', 'Gemini Flash Next'],
    ['MODEL_PLACEHOLDER_M35', 'Claude Sonnet 4.6 (Thinking)'],
    ['MODEL_PLACEHOLDER_M26', 'Claude Opus 4.6 (Thinking)'],
    ['model_openai_gpt_oss_120b_medium', 'GPT-OSS 120B (Medium)'],
  ];

  const modelsMap = {};
  for (const [raw] of expected2431) {
    modelsMap[raw] = { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150 };
  }
  modelsMap['gemini-pro-orchestrator-neon'] = { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150 };
  modelsMap['gemini-helium-xhigh'] = { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150 };
  modelsMap['claude-sonnet-5-5-high'] = { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150 };

  const roll = usageCore.aggregateUsageRollup(
    [{ cascadeId: 'alias-2431', days: { '2026-12-25': { calls: 31, input: 3100, output: 1550, cacheRead: 0, cacheWrite: 0, total: 4650, hours: new Array(24).fill(0), models: modelsMap } } }],
    'all', 0, false, new Date('2026-12-25T12:00:00Z')
  );
  const byId = new Map(roll.models.map((m) => [m.id, m]));
  for (const [raw, label] of expected2431) {
    assert.ok(byId.has(label), `Missing normalized rollup entry for ${raw} -> ${label}`);
    assert.equal(byId.has(raw), false, `Raw alias ${raw} must not leak into rollup models`);
  }
  assert.equal(byId.get('Orchestrator (Neon)').tokens, 300, 'MODEL_PLACEHOLDER_M537 must coalesce with gemini-pro-orchestrator-neon');
  assert.equal(byId.get('Gemini Helium (XHigh)').tokens, 300, 'MODEL_PLACEHOLDER_M559 must coalesce with gemini-helium-xhigh');
  assert.equal(byId.get('Claude Sonnet 5.5 (High)').tokens, 300, 'MODEL_PLACEHOLDER_M405 must coalesce with claude-sonnet-5-5-high');

  // cleanM: unknown MODEL_PLACEHOLDER_M999 falls back to friendly modelDisplayName / selectedModel
  const rec = usageCore.analyzeTrajectoryForUsage({
    trajectory: {
      cascadeId: 'ph-fallback',
      steps: [
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: '2026-12-25T01:00:00Z' } },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: '2026-12-25T01:01:00Z' } },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: '2026-12-25T01:02:00Z' } },
      ],
      generatorMetadata: [
        { stepIndices: [0], chatModel: { responseModel: 'MODEL_PLACEHOLDER_M999', modelDisplayName: 'Gemini Future (High)', usage: { inputTokens: 100, outputTokens: 20 } } },
        { stepIndices: [1], chatModel: { model: 'MODEL_PLACEHOLDER_M998', selectedModel: 'Claude Future (Max)', usage: { inputTokens: 200, outputTokens: 40 } } },
        { stepIndices: [2], chatModel: { responseModel: 'MODEL_PLACEHOLDER_M997', usage: { inputTokens: 50, outputTokens: 10 } } },
      ],
    },
  }, null, 'ph-fallback');
  const dayModels = rec.days['2026-12-25'].models;
  assert.ok(dayModels['Gemini Future (High)'], 'unknown placeholder with modelDisplayName must prefer modelDisplayName');
  assert.equal(dayModels['MODEL_PLACEHOLDER_M999'], undefined);
  assert.ok(dayModels['Claude Future (Max)'], 'unknown placeholder with selectedModel must prefer selectedModel');
  assert.equal(dayModels['MODEL_PLACEHOLDER_M998'], undefined);
  assert.ok(dayModels['MODEL_PLACEHOLDER_M997'], 'unknown placeholder with zero friendly fields falls back to raw string without dropping usage');
});
