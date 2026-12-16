// Ch26 hostPerf (accelerator + non-destructive media guardian + snow/frost rAF quiesce) & Ch15 workbench helpers regression suite
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const hostPerf = require(path.join(ROOT, 'src', 'runtime', 'host-perf-accelerator.js'));
const mediaReclaim = require(path.join(ROOT, 'src', 'runtime', 'host-media-reclaim.js'));
const ch26Builder = require(path.join(ROOT, 'src', 'channels', 'builders-ch26.cjs'));
const clipMod = require(path.join(ROOT, 'vendor', 'workbench', 'overlay-scrollbar-clip.js'));
const styleIndex = require(path.join(ROOT, 'src', 'runtime', 'host-style-index.js'));
const sidebarMotion = require(path.join(ROOT, 'src', 'runtime', 'sidebar-motion.js'));

const CJK_RE = /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
const HTML_SINK_RE = new RegExp(['inner', 'HTML|outer', 'HTML|insertAdjacent', 'HTML'].join(''));
const EVAL_FN_RE = new RegExp(['\\bev', 'al\\s*\\(|new\\s+Func', 'tion\\b'].join(''));
const FORBIDDEN_HAS = [':', 'has('].join('');
const FORBIDDEN_CV = ['content-visibility', ':auto'].join('');

function createMiniDom() {
  const observerRecords = { ioOpts: null, ioCalls: 0, ioUnobserved: [], ioDisconnected: false, moInstances: [] };
  const makeStyle = () => {
    const map = new Map();
    const s = {
      setProperty(k, v, p = '') { map.set(k, { val: String(v), prio: String(p || '') }); s[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v); },
      removeProperty(k) { map.delete(k); s[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = ''; },
      getPropertyValue: (k) => map.get(k)?.val || '',
      getPropertyPriority: (k) => map.get(k)?.prio || '',
      minWidth: '', minHeight: '', aspectRatio: '', backgroundColor: '', clipPath: '',
    };
    return s;
  };
  const matchSimple = (el, sel) => {
    let rest = sel.trim();
    if (!rest) return false;
    if (rest.includes(':not(.ag-cs-snow-shed-cv)')) {
      if (el.classList?.contains('ag-cs-snow-shed-cv')) return false;
      rest = rest.replace(':not(.ag-cs-snow-shed-cv)', '');
    }
    if (rest.startsWith('#')) return el.id === rest.slice(1);
    if (rest.startsWith('.')) return el.classList.contains(rest.slice(1));
    const tm = rest.match(/^[a-zA-Z0-9-]+/);
    if (tm) { if (el.tagName !== tm[0].toUpperCase()) return false; rest = rest.slice(tm[0].length); }
    for (const m of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) if (!el.classList.contains(m[1])) return false;
    for (const m of rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)) {
      const actual = el.getAttribute(m[1]);
      if (actual === null || (m[2] !== undefined && actual !== m[2])) return false;
    }
    return true;
  };
  const matchSelector = (el, rawSel) => String(rawSel || '').split(',').some((raw) => {
    const segs = raw.trim().split(/\s+/).filter(Boolean);
    if (!segs.length || !matchSimple(el, segs[segs.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = segs.length - 2; i >= 0; i--) {
      while (cur && !matchSimple(cur, segs[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  });
  const walkAll = (root, sel) => {
    const out = [];
    const visit = (n) => {
      for (const ch of n.children || []) {
        if (matchSelector(ch, sel) && !out.includes(ch)) out.push(ch);
        visit(ch);
      }
    };
    visit(root);
    return out;
  };
  const makeEl = (tagName) => {
    const attrs = new Map(), children = [];
    const el = {
      nodeType: 1, tagName: String(tagName || 'div').toUpperCase(),
      id: '', className: '', textContent: '', src: '', srcset: '',
      complete: true, naturalWidth: 0, naturalHeight: 0, clientWidth: 0, clientHeight: 0, width: 0, height: 0,
      parentNode: null, parentElement: null, children, childNodes: children, isConnected: true,
      style: makeStyle(),
      classList: { contains: (cls) => String(el.className || '').split(/\s+/).filter(Boolean).includes(cls) },
      setAttribute(k, v) {
        const val = String(v);
        attrs.set(k, val);
        if (k === 'id') el.id = val;
        if (k === 'class') el.className = val;
        if (k === 'src') el.src = val;
        if (k === 'srcset') el.srcset = val;
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'id') el.id = '';
        if (k === 'class') el.className = '';
        if (k === 'src') el.src = '';
        if (k === 'srcset') el.srcset = '';
      },
      appendChild(child) {
        if (!child) return child;
        if (child.parentNode && typeof child.remove === 'function') child.remove();
        child.parentNode = el; child.parentElement = el;
        const setConn = (n, val) => { n.isConnected = val; for (const c of n.children || []) setConn(c, val); };
        setConn(child, el.isConnected);
        children.push(child);
        return child;
      },
      remove() {
        if (el.parentNode) { const i = el.parentNode.children.indexOf(el); if (i >= 0) el.parentNode.children.splice(i, 1); }
        el.parentNode = el.parentElement = null;
        const setDis = (n) => { n.isConnected = false; for (const c of n.children || []) setDis(c); };
        setDis(el);
      },
      closest(sel) { for (let cur = el; cur; cur = cur.parentElement) if (matchSelector(cur, sel)) return cur; return null; },
      querySelector: (sel) => walkAll(el, sel)[0] || null,
      querySelectorAll: (sel) => walkAll(el, sel),
      getBoundingClientRect: () => ({ width: el.clientWidth || el.naturalWidth || 512, height: el.clientHeight || el.naturalHeight || 512, top: 0, left: 0 }),
    };
    return el;
  };
  const docLs = new Map();
  const html = makeEl('html'), head = makeEl('head'), body = makeEl('body');
  html.appendChild(head); html.appendChild(body);
  const doc = {
    readyState: 'complete', title: 'Antigravity', hidden: false,
    documentElement: html, head, body, createElement: makeEl,
    getElementById: (id) => walkAll(html, '#' + id)[0] || null,
    querySelector: (sel) => walkAll(html, sel)[0] || null,
    querySelectorAll: (sel) => walkAll(html, sel),
    addEventListener: (t, fn) => { if (!docLs.has(t)) docLs.set(t, new Set()); docLs.get(t).add(fn); },
    removeEventListener: (t, fn) => docLs.get(t)?.delete(fn),
    dispatchEvent: () => true,
    dispatch: (t, ev = {}) => { for (const fn of [...(docLs.get(t) || [])]) fn({ type: t, ...ev }); },
  };
  class MockIO {
    constructor(cb, opts) { this.cb = cb; this.targets = new Set(); observerRecords.ioOpts = opts; }
    observe(el) { observerRecords.ioCalls += 1; this.targets.add(el); }
    unobserve(el) { observerRecords.ioUnobserved.push(el); this.targets.delete(el); }
    disconnect() { observerRecords.ioDisconnected = true; this.targets.clear(); }
  }
  class MockMO {
    constructor(cb) { this.cb = cb; this.disconnected = false; observerRecords.moInstances.push(this); }
    observe(t, o) { this.target = t; this.opts = o; }
    disconnect() { this.disconnected = true; }
    trigger(recs = []) { this.cb(recs); }
  }
  return { doc, html, head, body, makeEl, MockIO, MockMO, observerRecords, docLs };
}

test('Hygiene audit: all 6 new modules obey Law 2 (<= 800 L / 40 KB), Law 6b, Law 9c (0 CJK), LF, 0 BOM, safe CSS', () => {
  const files = [
    'src/runtime/host-perf-accelerator.js',
    'src/runtime/host-media-reclaim.js',
    'src/channels/builders-ch26.cjs',
    'vendor/workbench/overlay-scrollbar-clip.js',
    'src/runtime/host-style-index.js',
    'src/runtime/sidebar-motion.js',
  ];
  for (const rel of files) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    const src = buf.toString('utf8');
    assert.equal(src.charCodeAt(0) === 0xfeff, false, `${rel} must have 0 BOM`);
    assert.equal(src.includes('\r\n'), false, `${rel} must use LF line endings`);
    assert.ok(src.split('\n').length <= 800, `${rel} must be <= 800 lines`);
    assert.ok(buf.length <= 40960, `${rel} must be <= 40,960 B`);
    assert.equal(CJK_RE.test(src), false, `${rel} must contain 0 CJK chars`);
    assert.equal(HTML_SINK_RE.test(src), false, `${rel} must have 0 HTML sink writes`);
    assert.equal(src.includes(FORBIDDEN_HAS), false, `${rel} must have 0 forbidden selector`);
    assert.equal(src.includes(FORBIDDEN_CV), false, `${rel} must have 0 forbidden content-visibility rule`);
    assert.equal(EVAL_FN_RE.test(src), false, `${rel} must not use dynamic code eval`);
  }
  const mediaSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'host-media-reclaim.js'), 'utf8');
  assert.equal(/\.src\s*=(?!=)|setAttribute\s*\(\s*['"]src['"]/.test(mediaSrc), false, 'host-media-reclaim must NEVER mutate img.src');
});

test('host-perf-accelerator: safe containment CSS, offscreen IO pause with exemptions, streaming hist offload, and balanced blur safety', () => {
  const css = hostPerf.HOST_PERF_CSS;
  assert.equal(/[^\x00-\x7F]/.test(css), false);
  assert.equal(css.includes(FORBIDDEN_HAS), false);
  assert.equal(/contain\s*:\s*(?:paint|strict)/i.test(css), false);
  assert.equal(/content-visibility\s*:/i.test(css), false);
  assert.equal(/backdrop-filter/i.test(css), false);
  assert.ok(css.includes('contain:layout style'));
  assert.ok(css.includes('animation-play-state:paused!important'));

  const { doc, html, body, makeEl, MockIO, MockMO, observerRecords } = createMiniDom();
  const winLs = new Map();
  const win = {
    document: doc, IntersectionObserver: MockIO, MutationObserver: MockMO, setTimeout, clearTimeout,
    addEventListener: (t, fn) => { if (!winLs.has(t)) winLs.set(t, new Set()); winLs.get(t).add(fn); },
    removeEventListener: (t, fn) => winLs.get(t)?.delete(fn),
  };

  const normalSpin = makeEl('div'); normalSpin.className = 'animate-spin';
  const normalShimmer = makeEl('span'); normalShimmer.className = 'shimmer-text-mask';
  const runRow = makeEl('div'); runRow.setAttribute('data-ag-cs-row-running', '1');
  const runDot = makeEl('span'); runDot.setAttribute('data-agent-state-dot', '1');
  runRow.appendChild(runDot);
  const composer = makeEl('div'); composer.setAttribute('data-testid', 'agent-input-box');
  const composerShimmer = makeEl('span'); composerShimmer.className = 'shimmer-text-track';
  composer.appendChild(composerShimmer);
  const cancelBtn = makeEl('button'); cancelBtn.setAttribute('data-testid', 'input-cancel-button');
  const cancelSpin = makeEl('span'); cancelSpin.className = 'animate-spin';
  cancelBtn.appendChild(cancelSpin);

  const convView = makeEl('section'); convView.setAttribute('data-testid', 'conversation-view');
  const vp = makeEl('div'); vp.setAttribute('data-testid', 'autoscroll-viewport');
  const turnsInner = makeEl('div');
  const msgs = Array.from({ length: 5 }, (_, i) => {
    const m = makeEl('div');
    m.setAttribute('data-testid', i % 2 === 0 ? 'user-message' : 'assistant-message');
    return m;
  });
  const runningBadge = makeEl('div'); runningBadge.setAttribute('data-testid', 'status-task-running');
  msgs[2].appendChild(runningBadge);
  for (const m of msgs) turnsInner.appendChild(m);
  vp.appendChild(turnsInner); convView.appendChild(vp);
  for (const n of [normalSpin, normalShimmer, runRow, composer, cancelBtn, convView]) body.appendChild(n);

  html.setAttribute('data-ag-cs-stream-active', '1');
  const ctl = hostPerf.mountHostPerfAccelerator({ doc, root: win, config: { hostPerf: 'on', performanceMode: 'balanced' } });
  assert.deepEqual(observerRecords.ioOpts, { rootMargin: '120px 0px', threshold: 0 });
  assert.ok(doc.getElementById(hostPerf.STYLE_ID));
  assert.equal(html.getAttribute('data-ag-cs-host-perf'), '1');
  assert.equal(html.getAttribute('data-ag-host-perf'), '1');

  ctl._onIntersect([
    { target: normalSpin, isIntersecting: false }, { target: normalShimmer, isIntersecting: false },
    { target: runDot, isIntersecting: false }, { target: composerShimmer, isIntersecting: false },
    { target: cancelSpin, isIntersecting: false },
  ]);
  assert.equal(normalSpin.getAttribute('data-ag-hp-offscreen'), '1');
  assert.equal(normalShimmer.getAttribute('data-ag-hp-offscreen'), '1');
  assert.equal(runDot.getAttribute('data-ag-hp-offscreen'), null);
  assert.equal(composerShimmer.getAttribute('data-ag-hp-offscreen'), null);
  assert.equal(cancelSpin.getAttribute('data-ag-hp-offscreen'), null);
  ctl._onIntersect([{ target: normalSpin, isIntersecting: true }]);
  assert.equal(normalSpin.getAttribute('data-ag-hp-offscreen'), null);

  assert.equal(html.getAttribute('data-ag-hp-streaming'), '1');
  assert.equal(msgs[0].getAttribute('data-ag-hp-hist'), '1');
  assert.equal(msgs[1].getAttribute('data-ag-hp-hist'), '1');
  assert.equal(msgs[2].getAttribute('data-ag-hp-hist'), null);
  assert.equal(msgs[3].getAttribute('data-ag-hp-hist'), null);
  assert.equal(msgs[4].getAttribute('data-ag-hp-hist'), null);

  // Balanced mode preserves GPU animations on blur; performance mode engages blur pause
  for (const fn of winLs.get('blur') || []) fn();
  assert.equal(html.getAttribute('data-ag-hp-blur'), null);
  ctl.sync({ hostPerf: 'on', performanceMode: 'performance' });
  assert.equal(html.getAttribute('data-ag-hp-blur'), '1');
  ctl.sync({ hostPerf: 'on', performanceMode: 'balanced' });
  assert.equal(html.getAttribute('data-ag-hp-blur'), null);

  ctl.destroy();
  assert.equal(doc.getElementById(hostPerf.STYLE_ID), null);
  assert.equal(html.getAttribute('data-ag-cs-host-perf'), null);
  assert.equal(html.getAttribute('data-ag-host-perf'), null);
  assert.equal(html.getAttribute('data-ag-hp-streaming'), null);
  assert.equal(msgs[0].getAttribute('data-ag-hp-hist'), null);
  assert.equal(normalShimmer.getAttribute('data-ag-hp-offscreen'), null);
  assert.equal(ctl.getDebugState().destroyed, true);
});

test('host-media-reclaim: non-destructive decoding=async, zero img.src mutation, skips GIF/stickers/srcset/picture, restores cleanly', () => {
  const { doc, body, makeEl } = createMiniDom();
  const convView = makeEl('div'); convView.setAttribute('data-testid', 'conversation-view');
  const vp = makeEl('div'); vp.setAttribute('data-testid', 'autoscroll-viewport');
  convView.appendChild(vp);

  const gifImg = makeEl('img');
  const gifSrc = 'data:image/gif;base64,R0lGODlhAgACAPAAAP///wAAACH5BAAAAAAALAAAAAACAAIAAAIChFEAOw==';
  gifImg.setAttribute('src', gifSrc); gifImg.naturalWidth = 640; gifImg.naturalHeight = 640;

  const stickerImg = makeEl('img');
  stickerImg.setAttribute('src', 'https://example.com/sticker.png'); stickerImg.setAttribute('class', 'agy-ema-sticker');
  stickerImg.naturalWidth = 800; stickerImg.naturalHeight = 800;

  const bigShot = makeEl('img');
  const bigSrc = `data:image/png;base64,${'A'.repeat(120500)}`;
  bigShot.setAttribute('src', bigSrc); bigShot.setAttribute(mediaReclaim.ATTR_OFFLOADED, '1');
  bigShot.naturalWidth = 800; bigShot.naturalHeight = 600;
  bigShot.style.setProperty('min-height', '12px', 'important');

  const syncShot = makeEl('img');
  syncShot.setAttribute('src', 'https://example.com/static-large.png');
  syncShot.setAttribute('decoding', 'sync'); syncShot.decoding = 'sync';
  syncShot.naturalWidth = 1000; syncShot.naturalHeight = 500;

  const preAsyncShot = makeEl('img');
  preAsyncShot.setAttribute('src', 'https://example.com/already-async.png');
  preAsyncShot.setAttribute('decoding', 'async'); preAsyncShot.decoding = 'async';
  preAsyncShot.naturalWidth = 1000; preAsyncShot.naturalHeight = 500;

  const srcsetImg = makeEl('img');
  srcsetImg.setAttribute('src', 'https://example.com/big.jpg'); srcsetImg.setAttribute('srcset', 'https://example.com/big-2x.jpg 2x');
  srcsetImg.naturalWidth = 800; srcsetImg.naturalHeight = 600;

  const picEl = makeEl('picture');
  const picImg = makeEl('img');
  picImg.setAttribute('src', 'https://example.com/pic.jpg'); picImg.naturalWidth = 800; picImg.naturalHeight = 600;
  picEl.appendChild(picImg);

  for (const el of [gifImg, stickerImg, bigShot, syncShot, preAsyncShot, srcsetImg, picEl]) vp.appendChild(el);
  body.appendChild(convView);

  let busHandler = null;
  const win = { document: doc, __agPrismDomBus: { subscribe(_id, cb) { busHandler = cb; return () => { busHandler = null; }; } } };

  const ctl = mediaReclaim.mountHostMediaReclaim({ doc, root: win, config: { hostPerf: 'on' } });
  assert.equal(mediaReclaim.isTargetMediaImg(gifImg), false);
  assert.equal(mediaReclaim.isTargetMediaImg(stickerImg), false);
  assert.equal(mediaReclaim.isTargetMediaImg(srcsetImg), false);
  assert.equal(mediaReclaim.isTargetMediaImg(picImg), false);

  const st = ctl.getStatus();
  assert.equal(st.observedCount, 3);
  assert.equal(st.reclaimedCount, 0);
  assert.equal(st.hintedCount, 2);
  assert.equal(bigShot.getAttribute(mediaReclaim.ATTR_OFFLOADED), null);
  assert.equal(bigShot.getAttribute('src'), bigSrc);
  assert.equal(bigShot.decoding, 'async');
  assert.equal(bigShot.style.getPropertyValue('min-height'), '12px');
  assert.equal(bigShot.style.minWidth, '');
  assert.equal(syncShot.decoding, 'async');
  assert.equal(gifImg.getAttribute('src'), gifSrc);
  assert.equal(gifImg.getAttribute('decoding'), null);

  doc.hidden = true;
  ctl._onIntersect([{ target: gifImg, isIntersecting: false }, { target: bigShot, isIntersecting: false }]);
  assert.equal(bigShot.getAttribute('src'), bigSrc);
  assert.equal(gifImg.getAttribute('src'), gifSrc);
  assert.equal(bigShot.getAttribute(mediaReclaim.ATTR_OFFLOADED), null);

  syncShot.setAttribute('data-agy-ema-rendered', '1');
  busHandler([{ type: 'attributes', target: syncShot, attributeName: 'data-agy-ema-rendered' }]);
  assert.equal(syncShot.getAttribute('decoding'), 'sync');
  assert.equal(syncShot.decoding, 'sync');

  ctl.sync({ hostPerf: 'off' });
  assert.equal(bigShot.getAttribute('decoding'), null);
  assert.equal(preAsyncShot.getAttribute('decoding'), 'async');
  assert.equal(ctl.getStatus().status, 'destroyed');
  assert.equal(ctl.getStatus().hintedCount, 0);
});

test('host-media-reclaim snow/frost rAF idle quiesce: preserves first getContext opts, protects shared rAF, quiesces idle draws, restores cleanly', () => {
  const { doc, body, makeEl } = createMiniDom();
  const snowOv = makeEl('div'); snowOv.setAttribute('data-testid', 'holiday-snow-overlay');
  const snowCv = makeEl('canvas'); snowCv.width = 800; snowCv.height = 124;
  let snowClears = 0, snowFills = 0, getCtxCalls = 0, capturedCtxOpts = null;
  const snowCtx = { clearRect() { snowClears += 1; }, fillRect() { snowFills += 1; } };
  const origSnowGetCtx = (type, opts) => { getCtxCalls += 1; capturedCtxOpts = { type, opts }; return snowCtx; };
  snowCv.getContext = origSnowGetCtx;
  snowOv.appendChild(snowCv);

  const frostOv = makeEl('div'); frostOv.setAttribute('data-testid', 'holiday-frost-overlay');
  const frostCv = makeEl('canvas'); frostCv.width = 766; frostCv.height = 161;
  let frostClears = 0, frostDraws = 0;
  const frostCtx = { clearRect() { frostClears += 1; }, fill() { frostDraws += 1; } };
  frostCv.getContext = () => frostCtx;
  frostOv.appendChild(frostCv);
  body.appendChild(snowOv); body.appendChild(frostOv);

  let nowMs = 1000, rafSeq = 1;
  const rafs = new Map(), winLs = new Map();
  const origRaf = (fn) => { const id = rafSeq++; rafs.set(id, fn); return id; };
  const flushRaf = (stepMs) => { nowMs += stepMs; for (const [, f] of [...rafs]) { rafs.clear(); f(nowMs); } };
  const win = {
    document: doc, innerHeight: 1000, performance: { now: () => nowMs },
    requestAnimationFrame: origRaf, cancelAnimationFrame: (id) => rafs.delete(id),
    addEventListener: (t, fn) => { if (!winLs.has(t)) winLs.set(t, new Set()); winLs.get(t).add(fn); },
    removeEventListener: (t, fn) => winLs.get(t)?.delete(fn),
  };

  const ctl = mediaReclaim.mountHostMediaReclaim({ doc, root: win, config: { hostPerf: 'on' } });
  assert.equal(getCtxCalls, 0);
  assert.equal(ctl.getStatus().wrappedCanvases, 2);
  assert.equal(ctl.getStatus().rafGuarded, true);

  let unrelatedTicks = 0, c1 = null, c2 = null;
  const sharedLoop = () => {
    unrelatedTicks += 1;
    if (!c1) c1 = snowCv.getContext('2d', { alpha: true, willReadFrequently: true });
    c1.clearRect(0, 0, 800, 124); c1.fillRect(0, 80, 800, 44);
    if (!c2) c2 = frostCv.getContext('2d', { alpha: true });
    c2.clearRect(0, 0, 766, 161); c2.fill();
  };

  win.requestAnimationFrame(sharedLoop); flushRaf(60);
  assert.deepEqual(capturedCtxOpts, { type: '2d', opts: { alpha: true, willReadFrequently: true } });
  assert.equal(snowClears, 1); assert.equal(frostClears, 1);
  win.requestAnimationFrame(sharedLoop); flushRaf(60);
  assert.equal(snowClears, 2); assert.equal(frostClears, 2);

  nowMs += 3000;
  assert.equal(ctl.getStatus().idleQuiesced, true);
  win.requestAnimationFrame(sharedLoop);
  assert.equal(rafs.size, 1);
  flushRaf(16);
  assert.equal(unrelatedTicks, 3);
  assert.equal(snowClears, 2); assert.equal(snowFills, 2);
  assert.equal(frostClears, 2); assert.equal(frostDraws, 2);
  assert.ok(ctl.getStatus().skippedCanvasFrames >= 2);

  c1.clearRect(0, 0, 800, 124);
  assert.equal(snowClears, 3);

  ctl.markInteraction();
  win.requestAnimationFrame(sharedLoop); flushRaf(16);
  assert.equal(snowClears, 4); assert.equal(frostClears, 3);

  doc.hidden = true;
  win.requestAnimationFrame(sharedLoop); flushRaf(16);
  assert.equal(snowClears, 4); assert.equal(frostClears, 3);

  ctl.destroy();
  assert.equal(snowCv.getContext, origSnowGetCtx);
  assert.equal(win.requestAnimationFrame, origRaf);
  assert.equal(ctl.getStatus().wrappedCanvases, 0);
  assert.equal(ctl.getStatus().rafGuarded, false);
});

test('builders-ch26: off=0 B, on <= 32 KiB, targetHash extraction parity, VM mount/reuse & zero-residue teardown', () => {
  assert.equal(ch26Builder.shouldEnableHostPerf({ hostPerf: 'on' }), true);
  assert.equal(ch26Builder.shouldEnableHostPerf({ hostPerf: 'off' }), false);
  assert.equal(ch26Builder.shouldEnableHostPerf({ hostPerf: false }), false);
  assert.equal(ch26Builder.buildHostPerfChannelExpression({ hostPerf: 'off' }, { noDiskCache: true }), '');
  assert.equal(ch26Builder.buildHostPerfChannelExpression({ hostPerf: false }, { noDiskCache: true }), '');

  const onExpr = ch26Builder.buildHostPerfChannelExpression({ hostPerf: 'on', motionLevel: 'ultra', performanceMode: 'balanced' }, { noDiskCache: true });
  const bytes = Buffer.byteLength(onExpr, 'utf8');
  assert.ok(bytes > 0 && bytes <= 32768, `Ch26 compiled size (${bytes} B) must be <= 32,768 B`);
  assert.doesNotThrow(() => new vm.Script(onExpr));
  const hashMatch = /\bconst\s+targetHash\s*=\s*"([^"]+)"/.exec(onExpr);
  assert.ok(hashMatch && hashMatch[1], 'Ch26 expression must expose const targetHash = "..."');
  assert.equal(onExpr.includes(FORBIDDEN_HAS), false);
  assert.equal(HTML_SINK_RE.test(onExpr), false);

  const { doc, html, body, makeEl, MockIO, MockMO } = createMiniDom();
  const convView = makeEl('div'); convView.setAttribute('data-testid', 'conversation-view');
  const staticBig = makeEl('img');
  const origStatic = 'https://example.com/large-static.png';
  staticBig.setAttribute('src', origStatic); staticBig.naturalWidth = 800; staticBig.naturalHeight = 600;
  convView.appendChild(staticBig); body.appendChild(convView);

  const ctxObj = { window: null, globalThis: null, document: doc, IntersectionObserver: MockIO, MutationObserver: MockMO, setTimeout, clearTimeout };
  ctxObj.window = ctxObj; ctxObj.globalThis = ctxObj;
  const ctx = vm.createContext(ctxObj);

  const res1 = vm.runInContext(onExpr, ctx);
  assert.equal(res1.ok, true);
  assert.equal(res1.status, 'mounted');
  assert.equal(res1.codeHash, hashMatch[1]);
  assert.equal(html.getAttribute('data-ag-cs-host-perf'), '1');
  assert.equal(html.getAttribute('data-ag-host-perf'), '1');
  assert.ok(ctxObj.__agPrismHostPerf && ctxObj.__agPrismHostMediaReclaim);
  assert.equal(ctxObj.__agPrismHostPerf.__prismCodeHash, hashMatch[1]);
  assert.equal(staticBig.getAttribute('decoding'), 'async');
  assert.equal(staticBig.getAttribute('src'), origStatic);

  const res2 = vm.runInContext(onExpr, ctx);
  assert.equal(res2.ok, true);
  assert.equal(res2.reused, true);
  assert.equal(res2.codeHash, hashMatch[1]);

  const rem = vm.runInContext(ch26Builder.HOST_PERF_REMOVE_EXPRESSION, ctx);
  assert.equal(rem.ok, true);
  assert.equal(rem.status, 'off');
  assert.equal(doc.getElementById('ag-prism-host-perf-css'), null);
  assert.equal(html.getAttribute('data-ag-cs-host-perf'), null);
  assert.equal(html.getAttribute('data-ag-host-perf'), null);
  assert.equal(staticBig.getAttribute('src'), origStatic);
  assert.equal(staticBig.getAttribute('decoding'), null);
  assert.equal(ctxObj.__agPrismHostPerf, undefined);
  assert.equal(ctxObj.__agPrismHostMediaReclaim, undefined);
});

test('overlay-scrollbar-clip: clips vertical/horizontal bars, isolates popups, prevents CSSOM feedback loops, wraps enhancer controller', () => {
  const makeBox = (tag, opts = {}) => {
    const attrs = new Map();
    if (opts.testid) attrs.set('data-testid', opts.testid);
    if (opts.orientation) attrs.set('data-orientation', opts.orientation);
    const classes = new Set(opts.classes || []);
    let rect = opts.rect || { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 };
    const children = [];
    const el = {
      nodeType: 1, tagName: String(tag || 'div').toUpperCase(), style: { clipPath: '' },
      children, parentNode: null, parentElement: null, isConnected: true,
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      getBoundingClientRect: () => rect, setRect: (next) => { rect = next; },
      appendChild: (ch) => { ch.parentNode = el; ch.parentElement = el; children.push(ch); return ch; },
      contains: (target) => target === el || children.some((c) => c === target || c.contains?.(target)),
      closest: (sel) => {
        const parts = String(sel || '').split(',').map((s) => s.trim()).filter(Boolean);
        for (let cur = el; cur; cur = cur.parentNode) {
          for (const p of parts) {
            if (p.startsWith('[') && p.endsWith(']')) {
              const m = p.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
              if (m && (m[2] !== undefined ? cur.getAttribute?.(m[1]) === m[2] : cur.hasAttribute?.(m[1]))) return cur;
            } else if (p.startsWith('.') && cur.classList?.contains?.(p.slice(1))) return cur;
          }
        }
        return null;
      },
    };
    return el;
  };
  const docLs = new Map(), winLs = new Map(), vps = [];
  const body = makeBox('body');
  let efpFn = null, queuedAttrRecords = [];
  const doc = {
    body, documentElement: makeBox('html'),
    addEventListener: (ev, fn) => { if (!docLs.has(ev)) docLs.set(ev, new Set()); docLs.get(ev).add(fn); },
    removeEventListener: (ev, fn) => docLs.get(ev)?.delete(fn),
    querySelectorAll: (sel) => (sel === '[data-testid="autoscroll-viewport"]' ? vps : sel === `[${clipMod.ATTR_CLIP}]` ? body.children.filter((c) => c.hasAttribute(clipMod.ATTR_CLIP)) : []),
    elementsFromPoint: (x, y) => (efpFn ? efpFn(x, y) : []),
  };
  class MockMO {
    constructor(cb) { this.cb = cb; this.disconnected = false; }
    observe() {} disconnect() { this.disconnected = true; }
    takeRecords() { const out = queuedAttrRecords; queuedAttrRecords = []; return out; }
  }
  const win = {
    addEventListener: (ev, fn) => { if (!winLs.has(ev)) winLs.set(ev, new Set()); winLs.get(ev).add(fn); },
    removeEventListener: (ev, fn) => winLs.get(ev)?.delete(fn),
    requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame: () => {}, MutationObserver: MockMO,
  };

  const vp = makeBox('div', { testid: 'autoscroll-viewport', rect: { left: 100, top: 80, right: 500, bottom: 400, width: 400, height: 320 } });
  const popup = makeBox('div', { testid: 'side-question-panel' });
  const vBar = makeBox('div', { testid: 'overlay-scrollbar', classes: ['fixed'], rect: { left: 492, top: 60, right: 500, bottom: 430, width: 8, height: 370 } });
  const hBar = makeBox('div', { testid: 'overlay-scrollbar', classes: ['fixed'], orientation: 'horizontal', rect: { left: 80, top: 392, right: 520, bottom: 400, width: 440, height: 8 } });
  body.appendChild(vp); body.appendChild(popup); body.appendChild(vBar); body.appendChild(hBar); vps.push(vp);

  efpFn = () => [popup];
  const guard = clipMod.createOverlayScrollbarClipGuard({ doc, win, useDomBus: false });
  assert.equal(guard.sync().clippedScrollbars, 0);

  let styleWrites = 0, clipVal = '';
  Object.defineProperty(vBar.style, 'clipPath', {
    configurable: true, enumerable: true, get: () => clipVal,
    set: (v) => {
      styleWrites += 1;
      clipVal = String(v || '').replace('inset(20px 0px 30px 0px)', 'inset(20px 0px 30px)');
      queuedAttrRecords.push({ type: 'attributes', target: vBar, attributeName: 'style' });
    },
  });
  efpFn = () => [vp];
  assert.equal(guard.sync().clippedScrollbars, 2);
  assert.equal(vBar.style.clipPath, 'inset(20px 0px 30px)');
  assert.equal(hBar.style.clipPath, 'inset(0px 20px 0px 20px)');
  assert.equal(vBar.getAttribute('data-ag-sb-clip'), '1');
  assert.equal(styleWrites, 1);
  assert.equal(queuedAttrRecords.length, 0);
  guard.sync();
  assert.equal(styleWrites, 1);

  vBar.setRect({ left: 492, top: 100, right: 500, bottom: 380, width: 8, height: 280 });
  hBar.setRect({ left: 120, top: 392, right: 480, bottom: 400, width: 360, height: 8 });
  assert.equal(guard.sync().clippedScrollbars, 0);
  assert.equal(vBar.style.clipPath, '');
  assert.equal(vBar.hasAttribute('data-ag-sb-clip'), false);
  guard.destroy();
  assert.equal(guard.getStats().destroyed, true);
  assert.equal(docLs.get('scroll')?.size ?? 0, 0);

  const mockMod = { createHostEnhancerController: () => ({ sync: () => 'ok', destroy: () => 'bye', getDebugState: () => ({ base: 1 }) }) };
  clipMod.w(mockMod);
  vBar.setRect({ left: 492, top: 60, right: 500, bottom: 430, width: 8, height: 370 });
  const ctl = mockMod.createHostEnhancerController({ doc, win, useDomBus: false });
  assert.equal(ctl.sync(), 'ok');
  assert.equal(ctl.getDebugState().base, 1);
  assert.equal(ctl.getDebugState().clippedScrollbars, 1);
  assert.equal(ctl.destroy(), 'bye');
  assert.equal(clipMod.__activeGuard, null);
});

test('host-style-index: reindexes safe Tailwind :where(.group) rules, ignores unsafe/foreign sheets, restores on destroy', () => {
  for (const name of ['.group', '.group\\/row']) {
    for (const state of [':hover', ':focus-within', ':is(:focus-visible)', '[aria-expanded="true"]', '[data-armed]', '[data-scope-size="base"]']) {
      assert.equal(styleIndex.reindexSelector(`&:is(:where(${name})${state} *)`), `:where(${name})${state} &`);
    }
  }
  for (const bad of [
    null, '', '&:hover', '&:is(:where(.peer):hover *)', '&:is(:where(.group):hover *), .x',
    '&:is(:where(.group):is(:hover,:focus) *)', '&:is(:where(.group):hover > *)', '&:is(:where(.group) *)',
    '&:is(:where(.group)[data-label="two words"] *)', '&:is(:where(.group):hover) *)', '&:is(:where(.group):is(:hover *)',
  ]) {
    assert.equal(styleIndex.reindexSelector(bad), null, String(bad));
  }

  const rule = { selectorText: '&:is(:where(.group):focus-within *)', style: { opacity: '1' } };
  const other = { selectorText: '&:is(:where(.group):hover *)' };
  const hostSheet = { href: 'https://127.0.0.1:47932/compiled_tailwind.css', cssRules: [{ cssRules: [rule] }] };
  const listeners = new Map();
  const doc = {
    baseURI: 'https://127.0.0.1:47932/c/example',
    styleSheets: [{ href: 'https://example.com/compiled_tailwind.css', cssRules: [other] }],
    addEventListener: (t, fn) => listeners.set(t, fn),
    removeEventListener: (t, fn) => { if (listeners.get(t) === fn) listeners.delete(t); },
  };
  const ctl = styleIndex.create(doc);
  assert.equal(ctl.getStats().indexedRules, 0);
  doc.styleSheets.push(hostSheet);
  listeners.get('load')({ target: { tagName: 'LINK' } });
  assert.equal(ctl.getStats().indexedRules, 1);
  assert.equal(rule.selectorText, ':where(.group):focus-within &');
  assert.equal(other.selectorText, '&:is(:where(.group):hover *)');
  ctl.destroy();
  assert.equal(rule.selectorText, '&:is(:where(.group):focus-within *)');
  assert.equal(listeners.size, 0);
});

test('sidebar-motion: FLIP WAAPI translates fixed-width columns without per-frame rAF, handles reversal & reduced-motion guards', async () => {
  function fixture() {
    let closed = false, reads = 0, narrow = false, overlay = false;
    const winLs = new Map(), effects = [], attrs = new Map(), styles = [];
    const config = { motionLevel: 'ultra' };
    const node = (x, width, change = 0) => ({
      isConnected: true, shift: 0,
      getBoundingClientRect() { reads++; return { left: x + (closed ? change : 0) + this.shift, width, top: 0 }; },
      animate(frames, opts) {
        const owner = this; let resolve;
        const a = { frames, opts, owner, cancelled: false, finished: new Promise((r) => { resolve = r; }), finish() { resolve(); }, cancel() { this.cancelled = true; owner.shift = 0; } };
        effects.push(a); return a;
      },
    });
    const inner = node(0, 256, -256), sash = node(256, 1, -256), chat = node(370, 768, -128), composer = node(370, 768, -128), rail = node(257, 28, -256);
    rail.classList = { contains: (c) => c === 'absolute' };
    const conv = { firstElementChild: rail, lastElementChild: { firstElementChild: composer, contains: () => true }, querySelector: (s) => (s.includes('autoscroll') ? { firstElementChild: chat } : {}) };
    const title = node(265, 310, -89), toolbar = node(1152, 100);
    const header = { firstElementChild: { firstElementChild: title }, lastElementChild: toolbar };
    const main = {
      querySelectorAll: () => [conv],
      querySelector: (s) => (s.includes('pane-titlebar') ? { parentElement: header } : s.includes('aux-pane') ? { lastElementChild: { style: { width: '0px' } } } : overlay ? {} : null),
    };
    const split = {
      children: [{ firstElementChild: inner }, sash, main], isConnected: true,
      getBoundingClientRect() { reads++; return { width: narrow ? 900 : 1252 }; },
      setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k),
    };
    const button = { closest: (s) => (s.includes('sidebar-split') ? split : button) };
    const doc = {
      hidden: false, documentElement: { getAttribute: () => null },
      head: { appendChild: (e) => styles.push(e) },
      createElement: () => ({ textContent: '', setAttribute() {}, remove() { const i = styles.indexOf(this); if (i >= 0) styles.splice(i, 1); } }),
    };
    const win = {
      matchMedia: () => ({ matches: false }),
      addEventListener: (k, f) => winLs.set(k, f),
      removeEventListener: (k, f) => { if (winLs.get(k) === f) winLs.delete(k); },
      requestAnimationFrame() { assert.fail('Sidebar FLIP must not run JS every frame'); },
    };
    const controller = sidebarMotion.create(doc, win, () => config);
    const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    return {
      controller, effects, attrs, styles, winLs, config, chat, composer, title, toolbar, win, doc,
      get reads() { return reads; }, setNarrow: () => { narrow = true; }, setOverlay: () => { overlay = true; },
      flush, click() { winLs.get('click')({ target: button, button: 0 }); closed = !closed; },
    };
  }

  const f1 = fixture();
  f1.click(); await f1.flush();
  assert.equal(f1.attrs.get('data-ag-sidebar-motion'), '1');
  assert.deepEqual(f1.effects.find((a) => a.owner === f1.chat).frames, [{ translate: '128px 0' }, { translate: '0 0' }]);
  assert.equal(f1.effects.find((a) => a.owner === f1.title).frames[0].translate, '89px 0');
  assert.ok(!f1.effects.some((a) => a.owner === f1.toolbar));
  const beforeReads = f1.reads;
  f1.effects.forEach((a) => a.finish()); await f1.flush();
  assert.equal(f1.reads, beforeReads);
  assert.equal(f1.attrs.size, 0);
  f1.controller.destroy();
  assert.equal(f1.styles.length, 0); assert.equal(f1.winLs.size, 0);

  const f2 = fixture();
  f2.click(); await f2.flush();
  const old = f2.effects.slice();
  f2.chat.shift = f2.composer.shift = 72;
  f2.click(); await f2.flush();
  assert.ok(old.every((a) => a.cancelled));
  const cur = f2.effects.slice(old.length);
  assert.equal(cur.find((a) => a.owner === f2.chat).frames[0].translate, '-56px 0');
  old.forEach((a) => a.finish()); await f2.flush();
  assert.equal(f2.attrs.size, 1);
  f2.winLs.get('resize')();
  assert.equal(f2.attrs.size, 0);
  f2.controller.destroy();

  for (const setup of [
    (f) => f.setNarrow(), (f) => f.setOverlay(), (f) => { f.config.motionLevel = 'off'; },
    (f) => { f.doc.documentElement = { getAttribute: (k) => (k === 'data-ag-cs-battery-saving' ? '1' : null) }; },
    (f) => { f.win.__agPrismReducedMotion = () => true; },
  ]) {
    const f = fixture(); setup(f); f.click(); await f.flush();
    assert.equal(f.effects.length, 0); assert.equal(f.attrs.size, 0);
    f.controller.destroy();
  }
});

test('Wave 4 Slice 4-A: host-perf fast-paths connected lastTurnContainer & tracks data-ag-hp-hidden across all perf modes when doc.hidden=true', () => {
  const { doc, html, body, makeEl, MockIO, MockMO } = createMiniDom();
  const docListeners = new Map();
  doc.hidden = false;
  doc.addEventListener = (t, fn) => { if (!docListeners.has(t)) docListeners.set(t, []); docListeners.get(t).push(fn); };
  doc.removeEventListener = (t, fn) => { const a = docListeners.get(t); if (a) docListeners.set(t, a.filter((f) => f !== fn)); };
  doc.dispatchEvent = (ev) => { for (const fn of [...(docListeners.get(ev.type) || [])]) fn(ev); };

  let busHandler = null;
  let convQueries = 0;
  const origQs = doc.querySelector.bind(doc);
  doc.querySelector = (sel) => {
    if (sel === '[data-testid="conversation-view"]') convQueries += 1;
    return origQs(sel);
  };
  const winListeners = new Map();
  const win = {
    document: doc,
    IntersectionObserver: MockIO,
    MutationObserver: MockMO,
    setTimeout,
    clearTimeout,
    addEventListener(t, fn) { if (!winListeners.has(t)) winListeners.set(t, []); winListeners.get(t).push(fn); },
    removeEventListener(t, fn) { const a = winListeners.get(t); if (a) winListeners.set(t, a.filter((f) => f !== fn)); },
    dispatchEvent(ev) { for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev); },
    __agPrismDomBus: {
      subscribe(_id, cb) { busHandler = cb; return () => { busHandler = null; }; },
    },
  };

  const convView = makeEl('section');
  convView.setAttribute('data-testid', 'conversation-view');
  const vp = makeEl('div');
  vp.setAttribute('data-testid', 'autoscroll-viewport');
  const turnsInner = makeEl('div');
  for (let i = 0; i < 4; i++) {
    const m = makeEl('div');
    m.setAttribute('data-testid', 'assistant-message');
    turnsInner.appendChild(m);
  }
  vp.appendChild(turnsInner);
  convView.appendChild(vp);
  body.appendChild(convView);

  const ctrl = hostPerf.mountHostPerfAccelerator({ doc, root: win, config: { hostPerf: 'on', performanceMode: 'balanced' } });
  try {
    assert.ok(hostPerf.HOST_PERF_CSS.includes('html[data-ag-cs-host-perf="1"][data-ag-hp-hidden="1"] :is('));
    assert.equal(html.getAttribute('data-ag-hp-hidden'), null);

    // Unfocused visible window in balanced mode must NOT pause animations
    win.dispatchEvent({ type: 'blur' });
    assert.equal(html.getAttribute('data-ag-hp-hidden'), null, 'Visible unfocused window must keep animations');
    assert.equal(html.getAttribute('data-ag-hp-blur'), null, 'Balanced mode must keep visible unfocused animations');

    // Hidden/minimized window pauses animations across ALL perf modes
    for (const mode of ['balanced', 'quality', 'performance']) {
      ctrl.sync({ hostPerf: 'on', performanceMode: mode });
      doc.hidden = true;
      doc.dispatchEvent({ type: 'visibilitychange' });
      assert.equal(html.getAttribute('data-ag-hp-hidden'), '1', `doc.hidden=true must set data-ag-hp-hidden in ${mode} mode`);
      doc.hidden = false;
      doc.dispatchEvent({ type: 'visibilitychange' });
      assert.equal(html.getAttribute('data-ag-hp-hidden'), null, `doc.hidden=false must clear data-ag-hp-hidden in ${mode} mode`);
    }

    // Connected lastTurnContainer fast-path skips full conversation-view search on DOM bus updates
    convQueries = 0;
    const extraTurn = makeEl('div');
    extraTurn.setAttribute('data-testid', 'assistant-message');
    turnsInner.appendChild(extraTurn);
    busHandler([{ type: 'childList', target: turnsInner, addedNodes: [extraTurn], removedNodes: [] }]);
    assert.equal(convQueries, 0, 'Connected lastTurnContainer fast-path must skip full conversation-view wrapper search');

    doc.hidden = true;
    doc.dispatchEvent({ type: 'visibilitychange' });
    assert.equal(html.getAttribute('data-ag-hp-hidden'), '1');
  } finally {
    ctrl.destroy();
  }
  assert.equal(html.getAttribute('data-ag-hp-hidden'), null, 'destroy() must remove data-ag-hp-hidden');
});
