import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const schema = require(path.join(ROOT, 'src', 'config', 'schema.cjs'));
const cdp = require(path.join(ROOT, 'cdp.js'));
const upstreamLib = require(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'));
const hostBridge = require(path.join(ROOT, 'vendor', 'periodic-picker', 'host-bridge.js'));

function createFakeDom() {
  const attrs = (el) => el._attrs;
  const makeEl = (tag) => ({
    tagName: String(tag || 'DIV').toUpperCase(),
    nodeType: 1,
    _attrs: new Map(),
    _listeners: new Map(),
    children: [],
    childNodes: [],
    parentElement: null,
    parentNode: null,
    isConnected: true,
    style: {},
    textContent: '',
    className: '',
    classList: {
      _set: new Set(),
      add(...cs) { cs.forEach((c) => this._set.add(c)); },
      remove(...cs) { cs.forEach((c) => this._set.delete(c)); },
      contains(c) { return this._set.has(c); },
      toggle(c, force) { const on = force !== undefined ? Boolean(force) : !this._set.has(c); on ? this._set.add(c) : this._set.delete(c); return on; },
    },
    getAttribute(k) { return attrs(this).has(k) ? attrs(this).get(k) : null; },
    setAttribute(k, v) { attrs(this).set(k, String(v)); },
    hasAttribute(k) { return attrs(this).has(k); },
    removeAttribute(k) { attrs(this).delete(k); },
    appendChild(c) { c.parentElement = this; c.parentNode = this; this.children.push(c); this.childNodes.push(c); return c; },
    addEventListener(t, fn) { if (!this._listeners.has(t)) this._listeners.set(t, []); this._listeners.get(t).push(fn); },
    removeEventListener(t, fn) { const arr = this._listeners.get(t); if (arr) this._listeners.set(t, arr.filter((x) => x !== fn)); },
    matches(sel) {
      return sel.split(',').some((part) => {
        const s = part.trim();
        const attrM = s.match(/^\[([^\]=]+)="([^"]*)"\]$/);
        if (attrM) return this.getAttribute(attrM[1]) === attrM[2];
        if (s.startsWith('.')) return this.classList.contains(s.slice(1));
        return this.tagName === s.toUpperCase();
      });
    },
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of n.children || []) {
          if (ch.matches && ch.matches(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    },
    getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 24, width: 100, height: 24 }; },
    contains(node) {
      if (node === this) return true;
      return this.children.some((c) => c === node || (c.contains && c.contains(node)));
    },
  });
  const docEl = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  docEl.appendChild(head);
  docEl.appendChild(body);
  const listeners = new Map();
  const doc = {
    documentElement: docEl,
    head,
    body,
    createElement: makeEl,
    createTextNode(t) { return { nodeType: 3, nodeValue: String(t), textContent: String(t) }; },
    getElementById(id) { return docEl.querySelectorAll('*').find((x) => x.getAttribute('id') === id) || null; },
    querySelector(sel) { return docEl.querySelector(sel); },
    querySelectorAll(sel) { return docEl.querySelectorAll(sel); },
    addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
    removeEventListener(t, fn) { const arr = listeners.get(t); if (arr) listeners.set(t, arr.filter((x) => x !== fn)); },
  };
  const lsMap = new Map();
  const win = {
    document: doc,
    localStorage: {
      getItem(k) { return lsMap.has(k) ? lsMap.get(k) : null; },
      setItem(k, v) { lsMap.set(k, String(v)); },
      removeItem(k) { lsMap.delete(k); },
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
      takeRecords() { return []; }
    },
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle() { return { display: 'block', visibility: 'visible', opacity: '1' }; },
  };
  doc.defaultView = win;
  return { doc, win, lsMap };
}

test('#523 effortMemoryMap schema enforces bounds, orch: keys, prototype-pollution guards, and Ch14 bootCfg forwarding', () => {
  assert.deepEqual(schema.DEFAULT_CONFIG.effortMemoryMap, {});
  assert.equal(schema.CONFIG_SCHEMA.effortMemoryMap.inValidators, false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', {}), true);
  assert.equal(
    schema.validateConfigEntry('effortMemoryMap', {
      'Gemini 4 Neon': 'high',
      'orch:Gemini 4 Neon': 'xhigh',
      'Claude (Sonnet 4.5)': 'max',
      'model-v1.2': 'medium',
      minimal: 'low',
    }),
    true
  );

  // Reject invalid effort level, non-object, prototype-pollution keys, control chars, long keys, >32 entries
  assert.equal(schema.validateConfigEntry('effortMemoryMap', { m1: 'ultra' }), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', { m1: 'off' }), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', { m1: 'minimal' }), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', []), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', null), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', 'high'), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', JSON.parse('{"__proto__":"high"}')), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', { constructor: 'high' }), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', { prototype: 'low' }), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', { '': 'low' }), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', { ['x'.repeat(121)]: 'low' }), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', { ['bad\nkey']: 'low' }), false);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', { ['bad\x7fkey']: 'low' }), false);

  const ok32 = {};
  for (let i = 0; i < 32; i++) ok32[`m${i}`] = 'high';
  assert.equal(schema.validateConfigEntry('effortMemoryMap', ok32), true);
  assert.equal(schema.validateConfigEntry('effortMemoryMap', { ...ok32, m32: 'low' }), false);

  const rec = schema.reconcileConfigAliases({ effortMemoryMap: { 'Gemini 4 Neon': 'xhigh' } });
  assert.deepEqual(rec.effortMemoryMap, { 'Gemini 4 Neon': 'xhigh' });

  const exampleCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
  assert.deepEqual(exampleCfg.effortMemoryMap, {});

  // Ch14 effortSlider channel declares effortMemoryMap in configKeys and forwards it in bootCfg
  const ch14 = cdp.findChannel('effortSlider');
  assert.ok(ch14.configKeys.includes('effortMemoryMap'), 'effortSlider channel configKeys must include effortMemoryMap');
  const ch14Expr = cdp.buildEffortSliderChannelExpression(
    { ...cdp.DEFAULT_CONFIG, effortSliderModule: 'on', effortMemoryMap: { 'Gemini 4 Neon': 'xhigh' } },
    { noDiskCache: true }
  );
  assert.ok(ch14Expr.includes('effortMemoryMap') && ch14Expr.includes('Gemini 4 Neon'), 'Ch14 bootCfg must forward effortMemoryMap');
});

test('#523 effortMemoryMap cross-port restore & cold-start overwrite guard across upstream-client and host-bridge', () => {
  // 1) upstream-client memOnly cold-start: empty localStorage + effortMemoryMap xhigh + host default High
  const e1 = createFakeDom();
  const savedPatches = [];
  const cfgObj = { effortMemoryMap: { 'Gemini 4 Neon': 'xhigh', 'orch:Gemini 4 Carbon': 'low' } };
  e1.win.__agPrism = {
    getState: () => ({ cfg: cfgObj }),
    saveSettingsBatch(patch) {
      savedPatches.push(patch);
      if (patch?.effortMemoryMap) cfgObj.effortMemoryMap = patch.effortMemoryMap;
    },
  };
  const neonHigh = { label: 'Gemini 4 Neon (High)', value: 1532 };
  const neonMed = { label: 'Gemini 4 Neon (Medium)', value: 1531 };
  const neonXHigh = { label: 'Gemini 4 Neon (Extra High)', value: 1535 };
  const fiberProps = {
    selectedModel: neonHigh,
    modelOptions: [neonMed, neonHigh, neonXHigh],
    effortIndex: new Map([['gemini-4-neon', new Map([['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])]]),
  };
  const trig = e1.doc.createElement('button');
  trig.setAttribute('data-testid', 'model-selector-trigger');
  trig.__reactFiber$test = { memoizedProps: { value: fiberProps }, return: null };
  e1.doc.body.appendChild(trig);

  const guard = upstreamLib.installEffortMemoryGuard({ document: e1.doc, window: e1.win, MutationObserver: e1.win.MutationObserver });
  assert.equal(guard.getMemory().models['Gemini 4 Neon'], 'xhigh', 'Cold-start default High must NOT overwrite memorized xhigh');
  assert.equal(guard.getMemory().orch['Gemini 4 Carbon'], 'low');
  assert.equal(savedPatches.length, 0, 'Cold-start scan must emit 0 saveSettingsBatch calls');

  // Genuine host change high -> medium MUST persist to both localStorage and effortMemoryMap
  fiberProps.selectedModel = neonMed;
  guard.rescan();
  assert.equal(guard.getMemory().models['Gemini 4 Neon'], 'medium');
  assert.equal(savedPatches.length, 1);
  assert.deepEqual(savedPatches[0].effortMemoryMap, { 'Gemini 4 Neon': 'medium', 'orch:Gemini 4 Carbon': 'low' });
  assert.equal(JSON.parse(e1.lsMap.get('ag.prism.effortMemory.v1')).models['Gemini 4 Neon'], 'medium');
  guard.stop();

  // 2) host-bridge cross-port read & write (sanitizes forbidden keys, filters off from config map)
  const e2 = createFakeDom();
  const hbSaves = [];
  const hbCfg = { effortMemoryMap: { 'Gemini 4 Neon': 'xhigh', 'orch:Gemini 4 Argon': 'medium', __proto__: 'low' } };
  e2.win.__agPrism = {
    getState: () => ({ cfg: hbCfg }),
    saveSettingsBatch(patch) { hbSaves.push(patch); },
  };
  const loaded = hostBridge.readSharedEffortMemory(e2.win, e2.doc);
  assert.equal(loaded.models['Gemini 4 Neon'], 'xhigh');
  assert.equal(loaded.orch['Gemini 4 Argon'], 'medium');
  assert.equal(Object.hasOwn(loaded.models, '__proto__'), false);

  assert.equal(hostBridge.writeSharedEffortMemory(e2.win, e2.doc, 'Gemini 4 Carbon (High)', 'max', false), true);
  assert.equal(hbSaves.length, 1);
  assert.equal(hbSaves[0].effortMemoryMap['Gemini 4 Carbon'], 'max');
  assert.equal(hbSaves[0].effortMemoryMap['Gemini 4 Neon'], 'xhigh');
  assert.equal(hbSaves[0].effortMemoryMap['orch:Gemini 4 Argon'], 'medium');

  // Writing 'off' keeps in localStorage but excludes from schema.cjs effortMemoryMap
  assert.equal(hostBridge.writeSharedEffortMemory(e2.win, e2.doc, 'Gemini 4 Hydrogen', 'off', false), true);
  assert.equal(JSON.parse(e2.lsMap.get('ag.prism.effortMemory.v1')).models['Gemini 4 Hydrogen'], 'off');
  assert.equal(hbSaves.length, 1, 'Excluding off from effortMemoryMap leaves flat map unchanged -> 0 redundant IPC');

  // Disabling via root attr blocks read/write
  e2.doc.documentElement.setAttribute('data-ag-cs-effort-memory', 'off');
  assert.equal(hostBridge.readSharedEffortMemory(e2.win, e2.doc).enabled, false);
  assert.equal(hostBridge.writeSharedEffortMemory(e2.win, e2.doc, 'Gemini 4 Carbon', 'low', false), false);
});

test('#523 Swift ConfigMapValidators.validateEffortMemoryMap matches schema.cjs bounds at runtime', { skip: process.platform !== 'darwin' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-swift-effmap-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const common = path.join(ROOT, 'installer', 'macos', 'Common');
  const sources = ['MiniJson', 'ConfigMapValidators', 'CdpClient', 'LaunchGuard', 'RuntimeChannels'].map((n) => path.join(common, `${n}.swift`));
  const driver = path.join(dir, 'main.swift');
  const bin = path.join(dir, 'check');
  fs.writeFileSync(driver, `
import Foundation
let ok = ConfigMapValidators.validateEffortMemoryMap(.object(["Gemini 4 Neon": .string("xhigh"), "orch:Carbon": .string("low")]))
precondition(ok != nil && ok?.count == 2)
precondition(ConfigMapValidators.validateEffortMemoryMap(.object(["__proto__": .string("high")])) == nil)
precondition(ConfigMapValidators.validateEffortMemoryMap(.object(["bad": .string("ultra")])) == nil)
precondition(ConfigMapValidators.validateEffortMemoryMap(.object(["bad\\nkey": .string("high")])) == nil)
precondition(ConfigMapValidators.validateEffortMemoryMap(.array([])) == nil)
var tooMany: [String: JsonValue] = [:]
for i in 0..<33 { tooMany["m\\(i)"] = .string("high") }
precondition(ConfigMapValidators.validateEffortMemoryMap(.object(tooMany)) == nil)
let def = CdpHelper.createDefaultConfig()
if case .object(let m) = def["effortMemoryMap"] { precondition(m.isEmpty) } else { preconditionFailure("missing default") }
print("SWIFT_OK")
`);
  execFileSync('xcrun', ['swiftc', '-swift-version', '5', ...sources, driver, '-o', bin]);
  const out = execFileSync(bin, { encoding: 'utf8', timeout: 15000 }).trim();
  assert.equal(out, 'SWIFT_OK');
});
