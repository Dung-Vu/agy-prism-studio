// prism-rim-canvas unit tests: full-perimeter composer prism rim vs bottom ambient prism reflection on takeover/queue cards
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const { createPrismRimCanvasController } = require(path.join(ROOT, 'prism-rim-canvas.js'));

function createMockRimDom() {
  const attrsOf = new WeakMap();
  const makeStyle = () => {
    const map = new Map();
    return {
      setProperty(k, v) { map.set(k, String(v)); },
      getPropertyValue(k) { return map.get(k) || ''; },
      removeProperty(k) { map.delete(k); },
    };
  };
  const makeCtx = () => {
    const ops = [];
    return {
      ops,
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      lineWidth: 1,
      strokeStyle: '',
      fillStyle: '',
      clearRect(...a) { ops.push(['clearRect', ...a]); },
      beginPath() {},
      roundRect(...a) { ops.push(['roundRect', ...a]); },
      moveTo() {},
      arcTo() {},
      closePath() {},
      save() { ops.push(['save']); },
      restore() { ops.push(['restore']); },
      clip() { ops.push(['clip']); },
      translate(...a) { ops.push(['translate', ...a]); },
      fillRect(...a) { ops.push(['fillRect', ...a]); },
      stroke() { ops.push(['stroke', this.lineWidth, this.globalAlpha, this.globalCompositeOperation]); },
      createRadialGradient(...a) {
        ops.push(['radial', ...a]);
        return { addColorStop() {} };
      },
      createLinearGradient(...a) {
        ops.push(['linear', ...a]);
        return { addColorStop() {} };
      },
    };
  };
  const boxes = [];
  const makeEl = (tag, attrs = {}, rect = { left: 100, top: 200, width: 400, height: 120, right: 500, bottom: 320 }) => {
    const am = new Map(Object.entries(attrs));
    const cls = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    const kids = [];
    const ctx = tag === 'canvas' ? makeCtx() : null;
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      isConnected: true,
      width: 0,
      height: 0,
      style: makeStyle(),
      children: kids,
      parentElement: null,
      classList: {
        contains: (c) => cls.has(c),
        add: (...a) => a.forEach((c) => cls.add(c)),
        remove: (...a) => a.forEach((c) => cls.delete(c)),
      },
      getAttribute: (k) => (am.has(k) ? am.get(k) : null),
      setAttribute: (k, v) => {
        am.set(k, String(v));
        if (k === 'class') { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); }
      },
      removeAttribute: (k) => am.delete(k),
      hasAttribute: (k) => am.has(k),
      get firstElementChild() { return kids[0] || null; },
      get nextElementSibling() {
        const p = el.parentElement;
        if (!p) return null;
        const i = p.children.indexOf(el);
        return i >= 0 ? p.children[i + 1] || null : null;
      },
      appendChild(c) { c.parentElement = el; kids.push(c); return c; },
      remove() { el.isConnected = false; if (el.parentElement) { const i = el.parentElement.children.indexOf(el); if (i >= 0) el.parentElement.children.splice(i, 1); } },
      querySelector: (s) => (s === '.ag-cs-prism-rim-cv' ? kids.find((k) => k.className === 'ag-cs-prism-rim-cv') || null : null),
      getBoundingClientRect: () => rect,
      getContext: () => ctx,
      _ctx: ctx,
    };
    Object.defineProperty(el, 'className', {
      get: () => Array.from(cls).join(' '),
      set: (v) => { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); },
    });
    attrsOf.set(el, am);
    return el;
  };
  const html = makeEl('html', { 'data-ag-cs-ambient': '1', 'data-ag-cs-motion': 'ultra', 'data-ag-cs-theme': 'dark' });
  const doc = {
    hidden: false,
    documentElement: html,
    createElement: (tag) => makeEl(tag),
    getElementById: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes('data-ag-cs-prism-box="1"')) return boxes.filter((b) => b.getAttribute('data-ag-cs-prism-box') === '1');
      if (sel.includes('.ag-cs-prism-rim-cv')) return boxes.map((b) => b.querySelector('.ag-cs-prism-rim-cv')).filter(Boolean);
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
  };
  return { doc, html, boxes, makeEl };
}

test('surface-composer-card uses full-perimeter prism rim; interaction-takeover-card and queued-messages-card share bottom ambient reflection', () => {
  const { doc, boxes, makeEl } = createMockRimDom();
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  const prevPerf = globalThis.performance;
  const rafs = [];
  let now = 100;

  globalThis.document = doc;
  globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.performance = { now: () => now };

  const composerCard = makeEl(
    'div',
    { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' },
    { left: 100, top: 760, width: 420, height: 96, right: 520, bottom: 856 }
  );
  const tkCard = makeEl(
    'div',
    { 'data-testid': 'interaction-takeover-card', class: 'agy-takeover-frame', 'data-ag-cs-prism-box': '1', 'data-ag-cs-prism-reflect': 'bottom' },
    { left: 100, top: 100, width: 420, height: 140, right: 520, bottom: 240 }
  );
  const queuedCard = makeEl(
    'div',
    { 'data-testid': 'queued-messages-card', 'data-ag-cs-prism-box': '1', 'data-ag-cs-prism-reflect': 'bottom' },
    { left: 100, top: 300, width: 420, height: 60, right: 520, bottom: 360 }
  );
  boxes.push(composerCard, tkCard, queuedCard);

  const ctl = createPrismRimCanvasController({
    isDestroyed: () => false,
    isDarkTheme: () => true,
    motionReduced: () => false,
    getMinFrameGapMs: () => 0,
    getAmbientIntensity: () => 1,
    getAccentTone: () => 'default',
    canMountRealCanvas: () => true,
    setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
    runGuardedMut: (fn) => fn(),
  });

  try {
    ctl.mountNewBoxes();
    // 1) Pointer near takeover card bottom edge (y=210, misses queued/composer below) -> bottom ambient reflection (lineWidth 1.15, 0.46x atten, destination-in clip)
    ctl.onPointerMove({ clientX: 260, clientY: 210, target: tkCard });
    while (rafs.length) rafs.shift()(now += 16);

    const compCv = composerCard.querySelector('.ag-cs-prism-rim-cv');
    const tkCv = tkCard.querySelector('.ag-cs-prism-rim-cv');
    const qCv = queuedCard.querySelector('.ag-cs-prism-rim-cv');
    assert.ok(compCv && tkCv && qCv, 'composer, takeover card, and queued card must all mount prism rim canvas');

    const tkStroke = tkCv._ctx.ops.find((op) => op[0] === 'stroke');
    assert.ok(tkStroke, 'takeover card must draw bottom ambient prism reflection stroke');
    assert.equal(tkStroke[1], 1.15, 'takeover card bottom reflection lineWidth must stay 1.15');
    assert.ok(tkStroke[2] < 0.5, 'takeover card bottom reflection must be attenuated by 0.46x');
    assert.equal(tkCv._ctx.ops.some((op) => op[0] === 'linear'), true, 'takeover card must enable destination-in linear clip');

    // 2) Pointer moves to queued card bottom edge (y=358) -> consistent bottom reflection (lineWidth 1.15 + destination-in clip)
    qCv._ctx.ops.length = 0;
    ctl.onPointerMove({ clientX: 260, clientY: 358, target: queuedCard });
    while (rafs.length) rafs.shift()(now += 16);
    const qStroke = qCv._ctx.ops.find((op) => op[0] === 'stroke');
    assert.ok(qStroke, 'queued card must draw bottom reflection stroke');
    assert.equal(qStroke[1], 1.15, 'queued card bottom reflection lineWidth must stay 1.15');
    assert.equal(qCv._ctx.ops.some((op) => op[0] === 'linear'), true, 'queued card must keep destination-in linear clip');

    // 3) Pointer at main composer edge (y=770) -> full-perimeter border draws at full intensity without destination-in clip
    compCv._ctx.ops.length = 0;
    ctl.onPointerMove({ clientX: 260, clientY: 770, target: composerCard });
    while (rafs.length) rafs.shift()(now += 16);
    const compOps = compCv._ctx.ops;
    const compStroke = compOps.find((op) => op[0] === 'stroke');
    assert.ok(compStroke, 'must draw full-perimeter prism border stroke when pointer is at composer edge');
    assert.equal(compStroke[1], 1.45, 'composer full-perimeter prism border lineWidth must be 1.45');
    assert.equal(compStroke[2], 1, 'composer full-perimeter prism border must not be 0.46x attenuated');
    assert.equal(compOps.some((op) => op[0] === 'linear'), false, 'composer full-perimeter rim must not apply destination-in bottom clip');
  } finally {
    ctl.teardown();
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
    globalThis.performance = prevPerf;
  }

  // style.css shared bottom-reflection canvas layout & dark/light edge styling contract
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.ok(
    css.includes('& .surface-composer-card>.ag-cs-prism-rim-cv,& [data-ag-cs-prism-reflect="bottom"]>.ag-cs-prism-rim-cv{'),
    'style.css must mount shared .ag-cs-prism-rim-cv positioning for [data-ag-cs-prism-reflect="bottom"] cards'
  );
  assert.ok(
    css.includes('& :is([data-testid="interaction-takeover-card"],.agy-takeover-frame){border-color:var(--border,var(--ag-cs-border-2))!important}'),
    'style.css must style dark takeover card edges to match composer'
  );
  assert.ok(
    css.includes('border-color:rgba(15,23,42,.11)!important;box-shadow:var(--_sp),0 1px 3px rgba(15,23,42,.06)'),
    'style.css must style light takeover card with crisp edge highlights'
  );
});

test('When the same surface-composer-card switches radius 28px -> 10px/14px/6px, markDirty and invalidateMetrics sync roundRect immediately', () => {
  const { doc, boxes, makeEl } = createMockRimDom();
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  const prevPerf = globalThis.performance;
  const prevGcs = globalThis.getComputedStyle;
  const prevDpr = globalThis.devicePixelRatio;
  const rafs = [];
  let now = 100;
  let currentCornerPx = '28px';

  globalThis.document = doc;
  globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.performance = { now: () => now };
  globalThis.devicePixelRatio = 1;
  globalThis.getComputedStyle = (el) => ({
    borderTopLeftRadius: el === composerCard ? currentCornerPx : '10px',
  });

  const composerCard = makeEl(
    'div',
    { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' },
    { left: 100, top: 760, width: 420, height: 96, right: 520, bottom: 856 }
  );
  boxes.push(composerCard);

  const ctl = createPrismRimCanvasController({
    isDestroyed: () => false,
    isDarkTheme: () => true,
    motionReduced: () => false,
    getMinFrameGapMs: () => 0,
    getAmbientIntensity: () => 1,
    getAccentTone: () => 'default',
    canMountRealCanvas: () => true,
    setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
    runGuardedMut: (fn) => fn(),
  });

  try {
    ctl.mountNewBoxes();
    ctl.onPointerMove({ clientX: 260, clientY: 770, target: composerCard });
    while (rafs.length) rafs.shift()(now += 16);

    const readDrawnRoundRect = () => {
      const tr = compCv._ctx.ops.find((op) => op[0] === 'translate');
      const rr = compCv._ctx.ops.find((op) => op[0] === 'roundRect');
      assert.ok(tr && rr, 'must emit translate and roundRect draw ops');
      return [tr[1] + rr[1], tr[2] + rr[2], rr[3], rr[4], rr[5]];
    };

    const compCv = composerCard.querySelector('.ag-cs-prism-rim-cv');
    assert.ok(compCv, 'composer must mount prism rim canvas');
    assert.equal(compCv.width, 422, 'w must be rect.width + ip(2)');
    assert.equal(compCv.height, 98, 'h must be rect.height + ip(2)');
    assert.deepEqual(readDrawnRoundRect(), [1, 1, 420, 96, 28], 'initial Chat reused node must draw with 28px radius');

    // Switch back to Agent mode: same DOM node radius becomes 10px; markDirty() -> rfBox() must re-read readRad(box, 10)
    currentCornerPx = '10px';
    compCv._ctx.ops.length = 0;
    ctl.markDirty();
    ctl.onPointerMove({ clientX: 264, clientY: 770, target: composerCard });
    while (rafs.length) rafs.shift()(now += 16);
    assert.deepEqual(readDrawnRoundRect(), [1, 1, 420, 96, 10], 'markDirty() rescan must sync radius to 10px immediately without keeping 28px');

    // Switch cornerStyle=soft (14px) and call invalidateMetrics() -> repaints immediately without moving pointer
    currentCornerPx = '14px';
    compCv._ctx.ops.length = 0;
    ctl.invalidateMetrics();
    while (rafs.length) rafs.shift()(now += 16);
    assert.deepEqual(readDrawnRoundRect(), [1, 1, 420, 96, 14], 'invalidateMetrics() must repaint at 14px immediately');

    // Switch cornerStyle=sharp (6px) and call invalidateMetrics()
    currentCornerPx = '6px';
    compCv._ctx.ops.length = 0;
    ctl.invalidateMetrics();
    while (rafs.length) rafs.shift()(now += 16);
    assert.deepEqual(readDrawnRoundRect(), [1, 1, 420, 96, 6], 'invalidateMetrics() must repaint at 6px immediately');
  } finally {
    ctl.teardown();
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
    globalThis.performance = prevPerf;
    globalThis.getComputedStyle = prevGcs;
    globalThis.devicePixelRatio = prevDpr;
  }

  // Verify ui-runtime.js calls invRim() when data-ag-prism-mode or data-ag-cs-corners changes
  const uiRt = fs.readFileSync(path.join(ROOT, 'ui-runtime.js'), 'utf8');
  assert.ok(uiRt.includes('data-ag-cs-corners'), 'ui-runtime.js ROOT_ATTR_FILTER must include data-ag-cs-corners');
  assert.match(
    uiRt,
    /if\s*\(an\s*===\s*'data-ag-prism-mode'\s*\|\|\s*an\s*===\s*'data-ag-cs-corners'\)\s*\{\s*invRim\(\);/,
    'ui-runtime.js must call invRim() immediately when data-ag-prism-mode or data-ag-cs-corners changes'
  );
});

test('prism-rim-canvas event-driven rect/radius cache, setTimeout frame-cap, and idle display:none eliminate phantom layers', () => {
  const { doc, boxes, makeEl } = createMockRimDom();
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  const prevPerf = globalThis.performance;
  const prevGcs = globalThis.getComputedStyle;
  const prevDpr = globalThis.devicePixelRatio;
  const prevRo = globalThis.ResizeObserver;
  const prevSetT = globalThis.setTimeout;
  const prevClrT = globalThis.clearTimeout;

  const rafs = [];
  const timers = new Map();
  let timerSeq = 1;
  let now = 100;
  let gcsCalls = 0;
  let rectCalls = 0;
  let curRadius = '16px';
  let roCb = null;

  globalThis.document = doc;
  globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.performance = { now: () => now };
  globalThis.devicePixelRatio = 1;
  globalThis.getComputedStyle = () => { gcsCalls++; return { borderTopLeftRadius: curRadius }; };
  globalThis.ResizeObserver = class {
    constructor(cb) { roCb = cb; }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.setTimeout = (fn, ms) => { const id = timerSeq++; timers.set(id, { fn, ms }); return id; };
  globalThis.clearTimeout = (id) => { timers.delete(id); };

  const baseRect = { left: 100, top: 760, width: 420, height: 96, right: 520, bottom: 856 };
  const composerCard = makeEl('div', { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' }, baseRect);
  composerCard.getBoundingClientRect = () => { rectCalls++; return baseRect; };
  boxes.push(composerCard);

  let minGap = 0;
  const ctl = createPrismRimCanvasController({
    isDestroyed: () => false,
    isDarkTheme: () => true,
    motionReduced: () => false,
    getMinFrameGapMs: () => minGap,
    getAmbientIntensity: () => 1,
    getAccentTone: () => 'default',
    canMountRealCanvas: () => true,
    setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
    runGuardedMut: (fn) => fn(),
  });

  try {
    // 1) Initial mounted canvas defaults to display:none (0x0, zero phantom compositor layer)
    ctl.mountNewBoxes();
    const cv = composerCard.querySelector('.ag-cs-prism-rim-cv');
    assert.ok(cv);
    assert.equal(cv.width, 0);
    assert.equal(cv.style.display, 'none', 'Initial 0x0 rim canvas must start with display:none');

    // First active draw restores display='' and reads rect & borderRadius only once
    ctl.onPointerMove({ clientX: 260, clientY: 770, target: composerCard });
    while (rafs.length) rafs.shift()(now += 16);
    assert.equal(cv.style.display, '', 'Active paint must restore display=""');
    assert.ok(cv.width > 0 && cv.height > 0);
    const rectAfterInit = rectCalls;
    const gcsAfterInit = gcsCalls;

    // 2) With ResizeObserver present, continuous moves past >64ms trigger no timed getBoundingClientRect or repeat getComputedStyle
    for (let i = 1; i <= 5; i++) {
      now += 80;
      ctl.onPointerMove({ clientX: 260 + i * 8, clientY: 770, target: composerCard });
      while (rafs.length) rafs.shift()(now);
    }
    assert.equal(rectCalls, rectAfterInit, 'Timed 64ms getBoundingClientRect must stay disabled when ResizeObserver is active');
    assert.equal(gcsCalls, gcsAfterInit, 'borderRadius must stay cached across frames without redundant getComputedStyle');

    // 3) Frame-capped waits use setTimeout instead of spinning requestAnimationFrame
    minGap = 20;
    now += 4;
    ctl.onPointerMove({ clientX: 330, clientY: 770, target: composerCard });
    assert.equal(rafs.length, 1);
    rafs.shift()(now); // < minGap -> schedules setTimeout, 0 extra rAF
    assert.equal(rafs.length, 0, 'Throttled frame must NOT spin schedRaf()');
    const gapEntry = [...timers.entries()].find(([, t]) => t.ms < 100);
    assert.ok(gapEntry, 'Throttled wait must arm short setTimeout');
    timers.delete(gapEntry[0]);
    now += 22;
    gapEntry[1].fn();
    assert.equal(rafs.length, 1, 'Gap timer expiration schedules single repaint rAF');
    rafs.shift()(now);
    minGap = 0;

    // 4) Leaving to far zone + 1800ms idle shrink: resets to 0x0 and display:none; far moves >1500ms trigger 0 rAF, 0 rect
    ctl.onPointerMove({ clientX: 10, clientY: 10, target: doc.documentElement });
    while (rafs.length) rafs.shift()(now += 16);
    const idleEntry = [...timers.entries()].find(([, t]) => t.ms === 1800);
    assert.ok(idleEntry, 'Cleared rim must arm 1800ms VRAM reclamation timer');
    timers.delete(idleEntry[0]);
    idleEntry[1].fn();
    assert.equal(cv.width, 0);
    assert.equal(cv.height, 0);
    assert.equal(cv.style.display, 'none', 'Idle 0x0 shrink must set display:none to eliminate ghost compositor layer');

    now += 2500;
    for (let i = 0; i < 6; i++) {
      now += 400;
      ctl.onPointerMove({ clientX: 10 + i * 5, clientY: 10, target: doc.documentElement });
    }
    assert.equal(rafs.length, 0, 'farIdle past 1500ms must schedule 0 rAF');
    assert.equal(rectCalls, rectAfterInit, 'farIdle past 1500ms must trigger 0 getBoundingClientRect');

    // 5) ResizeObserver invalidates radius/rect cache; next hover restores display='' and reads new radius
    curRadius = '12px';
    roCb([]);
    ctl.onPointerMove({ clientX: 280, clientY: 770, target: composerCard });
    while (rafs.length) rafs.shift()(now += 16);
    assert.equal(cv.style.display, '', 'Re-entering box after idle shrink must restore display=""');
    assert.ok(gcsCalls > gcsAfterInit, 'ResizeObserver must refresh cached borderRadius');
    assert.ok(rectCalls > rectAfterInit, 'ResizeObserver must refresh cached rect');
  } finally {
    ctl.teardown();
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
    globalThis.performance = prevPerf;
    globalThis.getComputedStyle = prevGcs;
    globalThis.devicePixelRatio = prevDpr;
    globalThis.ResizeObserver = prevRo;
    globalThis.setTimeout = prevSetT;
    globalThis.clearTimeout = prevClrT;
  }
});

test('prism-rim-canvas tab-switch reflow pruning: sidebar clears ptr, !ptrIn skips getComputedStyle, mountNewBoxes avoids empty rAF & markDirty(true) defers frame', () => {
  const { doc, boxes, makeEl } = createMockRimDom();
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  const prevPerf = globalThis.performance;
  const prevGcs = globalThis.getComputedStyle;
  const prevDpr = globalThis.devicePixelRatio;

  const rafs = new Map();
  let rafSeq = 1;
  let cancelledIds = [];
  let now = 200;
  let gcsCalls = 0;

  globalThis.document = doc;
  globalThis.requestAnimationFrame = (cb) => { const id = rafSeq++; rafs.set(id, cb); return id; };
  globalThis.cancelAnimationFrame = (id) => { cancelledIds.push(id); rafs.delete(id); };
  globalThis.performance = { now: () => now };
  globalThis.devicePixelRatio = 1;
  globalThis.getComputedStyle = () => { gcsCalls++; return { borderTopLeftRadius: '18px' }; };

  const sidebarRow = makeEl('div', { 'data-testid': 'conversation-row-sidebar' }, { left: 0, top: 40, width: 220, height: 34, right: 220, bottom: 74 });
  sidebarRow.closest = (sel) => (String(sel).includes('conversation-row-sidebar') ? sidebarRow : null);
  const boxA = makeEl('div', { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' }, { left: 100, top: 760, width: 420, height: 96, right: 520, bottom: 856 });
  boxes.push(boxA);

  const ctl = createPrismRimCanvasController({
    isDestroyed: () => false,
    isDarkTheme: () => true,
    motionReduced: () => false,
    getMinFrameGapMs: () => 0,
    getAmbientIntensity: () => 1,
    getAccentTone: () => 'default',
    canMountRealCanvas: () => true,
    setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
    runGuardedMut: (fn) => fn(),
  });

  const drainRafs = () => {
    for (const [id, cb] of [...rafs.entries()]) { rafs.delete(id); cb(now += 16); }
  };

  try {
    // 1) Before pointer enters: mountNewBoxes() and rescanNow() trigger 0 getComputedStyle and 0 empty rAF
    ctl.mountNewBoxes();
    assert.equal(gcsCalls, 0, 'mountNewBoxes() must never call getComputedStyle while !ptrIn');
    assert.equal(rafs.size, 0, 'mountNewBoxes() must never schedule empty rAF while !ptrIn with no residual glow');

    ctl.rescanNow();
    assert.equal(gcsCalls, 0, 'rescanNow() must never call getComputedStyle while !ptrIn');

    // 2) Pointer enters sidebar row: unconditionally resets ptr to (-9999, -9999)
    ctl.onPointerMove({ clientX: 260, clientY: 770, target: boxA });
    drainRafs();
    assert.equal(gcsCalls, 1, 'lazy-read borderTopLeftRadius once after pointer enters');
    ctl.onPointerMove({ clientX: 60, clientY: 50, target: sidebarRow });
    assert.deepEqual(ctl.getLastPointerPos(), { x: -9999, y: -9999 }, 'must reset ptr to (-9999, -9999) on entering sidebar');
    drainRafs(); // flush final highlight frame

    // 3) Tab switch mounts new composer: !ptrIn triggers 0 getComputedStyle and 0 empty rAF
    boxes.length = 0;
    const boxB = makeEl('div', { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' }, { left: 100, top: 760, width: 420, height: 96, right: 520, bottom: 856 });
    boxes.push(boxB);
    const gcsBeforeSwap = gcsCalls;
    ctl.mountNewBoxes();
    assert.equal(gcsCalls, gcsBeforeSwap, 'mounting new box on tab switch with !ptrIn must trigger 0 getComputedStyle');
    assert.equal(rafs.size, 0, 'mountNewBoxes() on tab switch with no residual glow must schedule 0 rAF');

    // 4) markDirty(true) cancels pending same-frame prismRaf and defers to next frame
    ctl.onPointerMove({ clientX: 260, clientY: 770, target: boxB });
    assert.equal(rafs.size, 1, 'pointer enter must queue 1 prismRaf');
    const firstId = [...rafs.keys()][0];
    cancelledIds = [];
    ctl.markDirty(true);
    assert.ok(cancelledIds.includes(firstId), 'markDirty(true) must cancel pending same-frame prismRaf');
    assert.equal(rafs.size, 1, 'markDirty(true) must reschedule to next rAF');

    // Run deferred frame: lazy-read new box radius once and cache
    drainRafs();
    assert.equal(gcsCalls, gcsBeforeSwap + 1, 'deferred frame draw must lazy-read and cache new box radius once');
  } finally {
    ctl.teardown();
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
    globalThis.performance = prevPerf;
    globalThis.getComputedStyle = prevGcs;
    globalThis.devicePixelRatio = prevDpr;
  }
});

test('data-ag-cs-prism-reflect="top" symmetric top prism reflection: optics, 6 accents/mono attenuation, 0ms dynamic mount/unmount & CSS fallback', () => {
  const { doc, html, boxes, makeEl } = createMockRimDom();
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  const prevPerf = globalThis.performance;
  const prevDpr = globalThis.devicePixelRatio;
  const prevBus = globalThis.__agDomBus;
  const prevSync = globalThis.__agPrismRimSync;

  const rafs = [];
  let now = 100;
  let dark = true;
  let accent = 'follow';
  const observedSz = new Set();
  const unsubSzCalls = [];

  globalThis.document = doc;
  globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.performance = { now: () => now };
  globalThis.devicePixelRatio = 1;
  globalThis.__agDomBus = {
    getAdaptiveDprCap: () => 1.5,
    observeSize: (el) => {
      observedSz.add(el);
      return () => { observedSz.delete(el); unsubSzCalls.push(el); };
    },
  };

  // Mount main composer first (above picker: y=260..356)
  const composerCard = makeEl(
    'div',
    { class: 'surface-composer-card', 'data-ag-cs-prism-box': '1' },
    { left: 100, top: 260, width: 640, height: 96, right: 740, bottom: 356 }
  );
  boxes.push(composerCard);

  const ctl = createPrismRimCanvasController({
    isDestroyed: () => false,
    isDarkTheme: () => dark,
    motionReduced: () => false,
    getMinFrameGapMs: () => 0,
    getAmbientIntensity: () => 1,
    getAccentTone: () => accent,
    canMountRealCanvas: () => true,
    setAttrIfChanged: (el, k, v) => { if (el.getAttribute(k) !== v) el.setAttribute(k, v); },
    runGuardedMut: (fn) => fn(),
  });

  const drainRafs = () => { while (rafs.length) rafs.shift()(now += 16); };

  try {
    assert.equal(typeof globalThis.__agPrismRimSync, 'function', 'init must export lightweight read-only hook __agPrismRimSync');

    // Establish active pointer inside composer above (y=320)
    ctl.mountNewBoxes();
    ctl.onPointerMove({ clientX: 420, clientY: 320, target: composerCard });
    drainRafs();

    // 1) Dynamically mount picker node (below composer y=366..596); __agPrismRimSync() picks up and draws at 0ms without moving mouse
    const scaleOps = [];
    const gradStops = [];
    const origCreateEl = doc.createElement;
    doc.createElement = (tag) => {
      const el = origCreateEl(tag);
      if (tag === 'canvas' && el._ctx) {
        const origRadial = el._ctx.createRadialGradient;
        const origLinear = el._ctx.createLinearGradient;
        el._ctx.scale = (...a) => scaleOps.push(a);
        el._ctx.createRadialGradient = (...a) => {
          origRadial(...a);
          const stops = [];
          gradStops.push({ kind: 'radial', args: a, stops });
          return { addColorStop: (o, c) => stops.push([o, c]) };
        };
        el._ctx.createLinearGradient = (...a) => {
          origLinear(...a);
          const stops = [];
          gradStops.push({ kind: 'linear', args: a, stops });
          return { addColorStop: (o, c) => stops.push([o, c]) };
        };
      }
      return el;
    };

    const topCard = makeEl(
      'div',
      { class: 'ag-pp2d-shell', 'data-ag-cs-prism-box': '1', 'data-ag-cs-prism-reflect': 'top' },
      { left: 100, top: 366, width: 640, height: 230, right: 740, bottom: 596 }
    );
    boxes.push(topCard);
    globalThis.__agPrismRimSync();
    drainRafs();

    const topCv = topCard.querySelector('.ag-cs-prism-rim-cv');
    assert.ok(topCv, '__agPrismRimSync() must mount canvas at 0ms after dynamically adding reflect="top" node');
    assert.equal(topCard.getAttribute('data-ag-cs-prism-cv'), '1');
    assert.equal(observedSz.has(topCard), true, 'new node must be added to size observer immediately');

    const strokeInit = topCv._ctx.ops.find((op) => op[0] === 'stroke');
    assert.ok(strokeInit, 'first frame after mount must draw top prism stroke without moving pointer again');
    assert.equal(strokeInit[1], 1.15, 'top reflection lineWidth must be 1.15*dpr');
    assert.ok(Math.abs(strokeInit[2] - 0.46) < 0.001, `aR must be 0.46 when <=150px from top, got ${strokeInit[2]}`);
    const trStroke = topCv._ctx.ops.find((op) => op[0] === 'translate');
    assert.equal(trStroke[2], -16, 'top prism gradient center y must be at -16*dpr above top edge');
    assert.ok(scaleOps.length >= 1 && Math.abs(scaleOps[0][1] - 16 / (240 * 1.15 * 0.72)) < 0.01, 'top ambient glow must diffuse elliptically at 16*dpr height');
    assert.ok(gradStops.some((g) => g.kind === 'radial' && g.stops.some(([, c]) => String(c).includes('255,255,255'))), 'dark-mode top ambient glow must be soft white');

    // Confirm destination-in linear gradient runs top-to-bottom (0, 0) -> (0, h)
    const linOp = topCv._ctx.ops.find((op) => op[0] === 'linear');
    assert.deepEqual(linOp, ['linear', 0, 0, 0, topCv.height], 'top reflection must clip with top-to-bottom 0->h linear gradient');

    // 2) 3 consecutive horizontal pointer moves in same theme -> 100% gradient reuse (0 new allocations)
    const gradsAfterInit = gradStops.length;
    for (let i = 1; i <= 3; i++) {
      ctl.onPointerMove({ clientX: 280 + i * 80, clientY: 306, target: composerCard });
      drainRafs();
    }
    assert.equal(gradStops.length, gradsAfterInit, 'consecutive pointer moves on top reflection must reuse cached gradients 100%');

    // 3) Linear falloff 150->340px above top edge (ly = -245 -> ot = 245 -> 0.5 attenuation -> aR = 0.23)
    topCv._ctx.ops.length = 0;
    ctl.onPointerMove({ clientX: 420, clientY: 366 - 245, target: composerCard });
    drainRafs();
    const strokeMid = topCv._ctx.ops.find((op) => op[0] === 'stroke');
    assert.ok(strokeMid && Math.abs(strokeMid[2] - 0.23) < 0.005, `aR must decay to ~0.23 at 245px above top, got ${strokeMid?.[2]}`);

    // 4) Beyond -340px above top edge (y = 366 - 350 = 16) -> miss, clear canvas
    topCv._ctx.ops.length = 0;
    ctl.onPointerMove({ clientX: 420, clientY: 16, target: doc.documentElement });
    drainRafs();
    assert.equal(topCv._ctx.ops.some((op) => op[0] === 'stroke'), false, 'must not draw beyond -340px above top edge');

    // 5) mono 0.58 attenuation + daylight soft-blue ambient glow check
    accent = 'mono';
    dark = false;
    topCv._ctx.ops.length = 0;
    gradStops.length = 0;
    ctl.onPointerMove({ clientX: 420, clientY: 310, target: composerCard });
    drainRafs();
    const strokeMono = topCv._ctx.ops.find((op) => op[0] === 'stroke');
    assert.ok(strokeMono && Math.abs(strokeMono[2] - 0.76 * 0.58) < 0.002, `daylight mono aR must attenuate by 0.58 to ~0.4408, got ${strokeMono?.[2]}`);
    assert.ok(gradStops.some((g) => g.kind === 'radial' && g.stops.some(([, c]) => String(c).includes('59,130,246'))), 'daylight top ambient glow must be soft blue (59,130,246)');

    // 6) Under rimOff() (motion=off), invalidateMetrics reclaims canvas immediately and pointer moves trigger 0 rAF / 0 draw
    html.setAttribute('data-ag-cs-motion', 'off');
    ctl.invalidateMetrics();
    assert.equal(topCv.width, 0, 'invalidateMetrics must shrink top reflection canvas to 0x0 under rimOff()');
    ctl.onPointerMove({ clientX: 430, clientY: 310, target: composerCard });
    assert.equal(rafs.length, 0, 'pointer move must not schedule rAF under rimOff()');
    drainRafs();
    assert.equal(topCv.width, 0, 'top reflection canvas must stay 0x0 under rimOff()');
    html.setAttribute('data-ag-cs-motion', 'ultra');

    // 7) Removing data-ag-cs-prism-box on close start (while drawer still collapses) -> __agPrismRimSync() detaches canvas & size observer at 0ms with 0 ghosts/leaks
    topCard.removeAttribute('data-ag-cs-prism-box');
    globalThis.__agPrismRimSync();
    assert.equal(topCard.querySelector('.ag-cs-prism-rim-cv'), null, 'must remove canvas at 0ms after clearing data-ag-cs-prism-box to avoid collapse ghosting');
    assert.equal(topCard.hasAttribute('data-ag-cs-prism-cv'), false, 'must clear data-ag-cs-prism-cv on removal');
    assert.equal(observedSz.has(topCard), false, 'must unobserve bus.observeSize synchronously with 0 leaks');
    assert.ok(unsubSzCalls.includes(topCard), 'must invoke cleanup returned by observeSize');

    // 8) Re-mounting via markDirty() (simulating ui-runtime observing data-ag-pp-open="1") also picks up at 0ms
    topCard.setAttribute('data-ag-cs-prism-box', '1');
    ctl.markDirty();
    drainRafs();
    assert.ok(topCard.querySelector('.ag-cs-prism-rim-cv'), 'markDirty() must immediately pick up newly mounted reflect="top" node');
  } finally {
    ctl.teardown();
    assert.equal(globalThis.__agPrismRimSync, undefined, 'teardown() must clear __agPrismRimSync with 0 leaks');
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
    globalThis.performance = prevPerf;
    globalThis.devicePixelRatio = prevDpr;
    if (prevBus === undefined) delete globalThis.__agDomBus; else globalThis.__agDomBus = prevBus;
    if (prevSync !== undefined) globalThis.__agPrismRimSync = prevSync;
  }

  // style.css symmetric fallback & contract checks (100% ASCII, 0 :has()
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.ok(
    css.includes('& [data-ag-cs-prism-reflect="top"]:not([data-ag-cs-prism-cv="1"])::before{') &&
      css.includes('clip-path:inset(0 0 52% 0);background:radial-gradient(240px circle at var(--ag-px,-9999px) -16px,var(--_ps));mask-image:linear-gradient(180deg,#000,#000000AD 22%,#0000 48%)'),
    'style.css must provide no-canvas CSS fallback for [data-ag-cs-prism-reflect="top"]'
  );
  assert.ok(
    css.includes('& [data-ag-cs-prism-reflect="top"]>.ag-cs-prism-rim-cv,& .surface-composer-card>.ag-cs-prism-rim-cv,& [data-ag-cs-prism-reflect="bottom"]>.ag-cs-prism-rim-cv{'),
    'style.css must share .ag-cs-prism-rim-cv positioning for reflect="top" without breaking bottom selector contract'
  );
  assert.ok(
    css.includes('html[data-ag-cs-style][data-ag-cs-composer="off"] [data-ag-cs-prism-reflect="top"]>.ag-cs-prism-rim-cv'),
    'style.css must hide top reflection canvas when composer="off"'
  );
  assert.equal(css.includes(':has('), false, 'style.css must have 0 :has(');
  assert.equal(/[^\x09\x0a\x0d\x20-\x7e]/.test(css), false, 'style.css must be 100% ASCII');
});
