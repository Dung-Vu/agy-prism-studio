// Direct unit tests for newly extracted browser runtime modules:
// src/runtime/mascot-rig-core.js, vendor/periodic-picker/keyboard-3d-math.js, vendor/periodic-picker/periodic-picker-deck.js
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

test('src/runtime/mascot-rig-core.js: standalone pub API & 11-slot p tuple contract', () => {
  const core = require(path.join(ROOT, 'src', 'runtime', 'mascot-rig-core.js'));
  assert.ok(core && typeof core.pub === 'object' && Array.isArray(core.p), 'mascot-rig-core must export { pub, p }');
  assert.equal(core.p.length, 11, 'mascot-rig-core p tuple must keep exact 11-slot contract');

  const [
    F,
    mirrorFrame,
    recolorFrame,
    RIGID_LAYERS,
    SYM_LAYERS,
    shiftFrame,
    computeLayersFrameIdx,
    BLINK_SINGLE,
    BLINK_DOUBLE,
    miniBlinkFrame,
    CHROMA_HEX,
  ] = core.p;
  assert.equal(typeof F, 'function');
  assert.equal(typeof mirrorFrame, 'function');
  assert.equal(typeof recolorFrame, 'function');
  assert.ok(RIGID_LAYERS instanceof WeakSet);
  assert.ok(SYM_LAYERS instanceof WeakSet);
  assert.equal(typeof shiftFrame, 'function');
  assert.equal(typeof computeLayersFrameIdx, 'function');
  assert.ok(Array.isArray(BLINK_SINGLE) && BLINK_SINGLE.length > 0);
  assert.ok(Array.isArray(BLINK_DOUBLE) && BLINK_DOUBLE.length > 0);
  assert.equal(typeof miniBlinkFrame, 'function');
  assert.ok(Array.isArray(CHROMA_HEX) && CHROMA_HEX.length >= 5);

  // Frame encoding, mirroring, recoloring & shifting (propagating WeakSet tags)
  const frame = F(['#..', '.s#'], 2, 1);
  RIGID_LAYERS.add(frame);
  assert.equal(frame.ox, 2);
  assert.equal(frame.oy, 1);
  const mirrored = mirrorFrame(frame, 16);
  assert.equal(mirrored.rows[0], '..#');
  assert.equal(mirrored.rows[1], '#s.');
  assert.equal(mirrored.ox, 11);
  const recolored = recolorFrame(frame, { '#': 'R' });
  assert.equal(recolored.rows[0], 'R..');
  const shifted = shiftFrame(frame, 3, -2);
  assert.equal(shifted.ox, 5);
  assert.equal(shifted.oy, -1);
  assert.equal(RIGID_LAYERS.has(shifted), true, 'shiftFrame must preserve RIGID_LAYERS membership');

  // Spec parsing, normalization & round-trip encoding
  const {
    parseMascotSpec,
    encodeMascotSpec,
    normalizeMascotValue,
    isValidMascotValue,
    evalChromaColorAt,
    classifyPairEncounter,
    stepMiniCrabCorridor,
    resolveGroundSeparation,
    chooseObstacleAction,
    drawLayerSet,
    renderPixelLayers,
  } = core.pub;

  assert.equal(isValidMascotValue('crab'), true);
  assert.equal(isValidMascotValue('quad-minis'), true);
  assert.equal(isValidMascotValue('r:c2,k1+m'), true);
  assert.equal(isValidMascotValue('invalid-species-xyz'), false);
  assert.equal(normalizeMascotValue('quad', 'crab'), 'quad');
  assert.equal(normalizeMascotValue('not-valid', 'cat'), 'cat');
  const parsed = parseMascotSpec('r:c1,w1+m');
  assert.ok(parsed && parsed.c === 1 && parsed.k === 0 && parsed.d === 0 && parsed.w === 1 && parsed.minis === true);
  assert.equal(encodeMascotSpec(parsed), 'r:c1,w1+m');
  // Per-species clamp (MASCOT_MAX_PER_SPECIES = 1)
  const clamped = parseMascotSpec('r:c2,w1+m');
  assert.ok(clamped && clamped.c === 1 && clamped.w === 1 && clamped.minis === true);

  // Chroma evaluator returns valid #rrggbb
  assert.match(evalChromaColorAt(0, 0), /^#[0-9a-f]{6}$/i);
  assert.match(evalChromaColorAt(12.5, 4), /^#[0-9a-f]{6}$/i);

  // Physics & encounter helpers
  const bumpEnc = classifyPairEncounter({
    xA: 100, yA: 0, walkingA: true, dirA: 1,
    xB: 120, yB: 0, walkingB: true, dirB: -1,
  });
  assert.deepEqual(bumpEnc, { kind: 'bump', sign: 1 });
  const passEnc = classifyPairEncounter({
    xA: 100, yA: 0, walkingA: true, dirA: 1,
    xB: 120, yB: 0, walkingB: false, dirB: -1,
  });
  assert.deepEqual(passEnc, { kind: 'passBy', mover: 'A', stationary: 'B', dir: 1 });
  const bodies = [{ cx: 50, halfW: 16 }, { cx: 54, halfW: 16 }];
  const sep = resolveGroundSeparation(bodies, 0, 200, 6);
  assert.ok(Array.isArray(sep) && sep[1].cx - sep[0].cx >= 38 - 0.05, 'resolveGroundSeparation must separate overlapping bodies');
  assert.equal(chooseObstacleAction({ canLeap: true, canPerch: true, roll: 0.2 }), 'leapfrog');
  assert.equal(chooseObstacleAction({ canLeap: true, canPerch: true, roll: 0.6 }), 'autoPerch');
  assert.equal(chooseObstacleAction({ canLeap: true, canPerch: true, roll: 0.9 }), 'greetTurn');
  const crabs = [{ id: 'a', px: 80, dir: 1, speed: 2 }, { id: 'b', px: 90, dir: -1, speed: 2 }];
  const stepEvents = stepMiniCrabCorridor(crabs, { minX: 2, maxX: 200, contactDist: 26, nowTick: 1 });
  assert.ok(Array.isArray(stepEvents) && stepEvents.some((e) => e.type === 'crabBump'), 'head-on mini crabs must emit crabBump');

  // Pixel layer renderer writes rects to 2D ctx without throwing
  const rects = [];
  const fakeCtx = {
    fillStyle: '',
    fillRect: (x, y, w, h) => rects.push({ x, y, w, h, fill: fakeCtx.fillStyle }),
  };
  drawLayerSet(fakeCtx, 0, 0, 2, { '#': '#ff0000', s: '#00ff00' }, [frame]);
  assert.ok(rects.length >= 3, 'drawLayerSet must emit fillRect calls for non-dot pixels');
  assert.equal(typeof renderPixelLayers, 'function');
  assert.equal(typeof computeLayersFrameIdx, 'function');
  const blinkSrc = F(['..o..', '.#o#.'], 0, 0);
  const blinked = miniBlinkFrame(blinkSrc);
  assert.deepEqual(blinked.rows, ['..s..', '.#s#.'], 'miniBlinkFrame must recolor open eye o -> closed s');
  assert.equal(miniBlinkFrame(blinkSrc), blinked, 'miniBlinkFrame must memoize per source frame');
});

test('vendor/periodic-picker/keyboard-3d-math.js: electron configs, colors, 4x4 matrices, ray-AABB & rounded box SDF', () => {
  const math = require(path.join(ROOT, 'vendor', 'periodic-picker', 'keyboard-3d-math.js'));

  // Electron configurations (standard + Hund anomalies + f-block ranges)
  assert.equal(math.formatElectronConfiguration(1), '1s¹');
  assert.equal(math.formatElectronConfiguration(6), '[He] 2s² 2p²');
  assert.equal(math.formatElectronConfiguration(24), '[Ar] 3d⁵ 4s¹');
  assert.equal(math.formatElectronConfiguration(29), '[Ar] 3d¹⁰ 4s¹');
  assert.equal(math.formatElectronConfiguration(46), '[Kr] 4d¹⁰');
  assert.equal(math.formatElectronConfiguration(79), '[Xe] 4f¹⁴ 5d¹⁰ 6s¹');
  assert.equal(math.formatElectronConfiguration(57, '57-71'), '[Xe] 4f¹⁻¹⁴ 5d⁰⁻¹ 6s²');
  assert.equal(math.formatElectronConfiguration(89, '89-103'), '[Rn] 5f⁰⁻¹⁴ 6d⁰⁻² 7s²');

  // Scalar & color utilities
  assert.equal(math.clamp(-5, 0, 10), 0);
  assert.equal(math.clamp(25, 0, 10), 10);
  assert.equal(math.clamp(4.5, 0, 10), 4.5);
  const red = math.hexToRgb01('#ff0000');
  assert.ok(Math.abs(red[0] - 1) < 1e-6 && red[1] === 0 && red[2] === 0);
  const shortBlue = math.hexToRgb01('#00f');
  assert.ok(shortBlue[0] === 0 && shortBlue[1] === 0 && Math.abs(shortBlue[2] - 1) < 1e-6);
  assert.equal(math.rgb01ToCss([1, 0, 0]), 'rgb(255,0,0)');
  assert.equal(math.rgb01ToCss([1, 0, 0], 0.5), 'rgba(255,0,0,0.500)');
  const shaded = math.shadeRgb([1, 0.5, 0], 0.5);
  assert.ok(Math.abs(shaded[0] - 0.5) < 1e-6 && Math.abs(shaded[1] - 0.25) < 1e-6);
  const mid = math.mixRgb([0, 0, 0], [1, 1, 1], 0.5);
  assert.ok(Math.abs(mid[0] - 0.5) < 1e-6 && Math.abs(mid[2] - 0.5) < 1e-6);
  assert.ok(math.relativeLuminance([1, 1, 1]) > 0.99 && math.relativeLuminance([0, 0, 0]) < 1e-6);

  // 4x4 zero-allocation matrix identity, TRS, multiply, invert & point/dir transforms
  const id = math.mat4Identity();
  assert.equal(id[0], 1);
  assert.equal(id[5], 1);
  assert.equal(id[10], 1);
  assert.equal(id[15], 1);
  const trs = math.mat4FromTRS(new Float32Array(16), 3, -4, 5, 0, 0, 0, 2, 2, 2);
  const pt = math.transformPoint4(trs, 1, 2, 3);
  assert.ok(Math.abs(pt[0] - 5) < 1e-5 && Math.abs(pt[1] - 0) < 1e-5 && Math.abs(pt[2] - 11) < 1e-5);
  const inv = math.mat4Invert(new Float32Array(16), trs);
  assert.ok(inv, 'Non-singular TRS matrix must be invertible');
  const prod = math.mat4Multiply(new Float32Array(16), trs, inv);
  for (let i = 0; i < 16; i += 1) {
    const expected = i % 5 === 0 ? 1 : 0;
    assert.ok(Math.abs(prod[i] - expected) < 1e-4, `M*M^-1[${i}] expected ${expected}, got ${prod[i]}`);
  }
  const dir = math.transformDir3(trs, 1, 0, 0);
  assert.ok(Math.abs(dir[0] - 1) < 1e-5 && Math.abs(dir[1]) < 1e-5, 'transformDir3 must return normalized direction');

  const persp = math.mat4Perspective(new Float32Array(16), Math.PI / 4, 16 / 9, 0.1, 100);
  const ortho = math.mat4Ortho(new Float32Array(16), -10, 10, -10, 10, 0.1, 100);
  const view = math.mat4LookAt(new Float32Array(16), [0, 5, 10], [0, 0, 0], [0, 1, 0]);
  assert.equal(persp.length, 16);
  assert.equal(ortho.length, 16);
  assert.equal(view.length, 16);

  // Ray-AABB intersection & 2D rounded box SDF
  const tHit = math.intersectRayAABB(0, 0, 10, 0, 0, -1, -1, -1, -1, 1, 1, 1);
  assert.ok(tHit > 0 && Math.abs(tHit - 9) < 1e-5, `Expected hit at t=9, got ${tHit}`);
  const tMiss = math.intersectRayAABB(5, 5, 10, 0, 0, -1, -1, -1, -1, 1, 1, 1);
  assert.equal(tMiss, -1);
  assert.ok(math.sdRoundedBox2D(0, 0, 1, 1, 0.2) < 0, 'Origin inside rounded box must have negative SDF');
  assert.ok(math.sdRoundedBox2D(2, 0, 1, 1, 0.2) > 0, 'Point outside rounded box must have positive SDF');
});

test('vendor/periodic-picker/periodic-picker-deck.js: pure geometry, orbit fling, effort & compare-delta helpers', () => {
  const deck = require(path.join(ROOT, 'vendor', 'periodic-picker', 'periodic-picker-deck.js'));

  // DOM connectivity helper
  const body = { parentNode: null };
  const doc = { body, documentElement: {} };
  const child = { parentNode: body, isConnected: true };
  const detached = { parentNode: null, isConnected: false };
  assert.equal(deck.isNodeConnectedToDoc(doc, child), true);
  assert.equal(deck.isNodeConnectedToDoc(doc, detached), false);
  assert.equal(deck.isNodeConnectedToDoc(doc, null), false);

  // Rim smoothstep weight
  assert.equal(deck.smoothRimWeight(0, 150), 1);
  assert.equal(deck.smoothRimWeight(150, 150), 0);
  assert.ok(Math.abs(deck.smoothRimWeight(75, 150) - 0.5) < 1e-6);

  // Compare deltas (pct & int metrics)
  const deltas = deck.attachCompareDeltas(
    [
      { label: 'SWE', raw: 82.5, unit: 'pct', valText: '82.5%', fillPct: 82.5 },
      { label: 'Speed', raw: 140, unit: 'tok', valText: '140', fillPct: 70 },
    ],
    {
      rawValues: [80.0, 155],
      rows: [{ label: 'SWE' }, { label: 'Speed' }],
    }
  );
  assert.equal(deltas[0].deltaDir, 'up');
  assert.equal(deltas[0].deltaText, '+2.5%');
  assert.equal(deltas[1].deltaDir, 'down');
  assert.equal(deltas[1].deltaText, '-15');

  // Effort formatting & badge helpers
  const mockPack = () => ({
    tierOrch: 'ORCH',
    tierLocked: 'LOCKED',
    tierAuxSingle: 'AUX',
    tierXHigh: 'XH',
    tierHigh: 'H',
    tierMed: 'M',
    tierLow: 'L',
  });
  assert.equal(deck.formatAntigravTierNote('high', true, false, 'en', true, mockPack), 'ORCH');
  assert.equal(deck.formatAntigravTierNote('high', false, false, 'en', false, mockPack), 'LOCKED');
  assert.equal(deck.formatAntigravTierNote('xhigh', true, false, 'en', false, mockPack), 'XH');
  assert.equal(deck.formatSwitchSpecText('med', 'Jade', true, false), 'Med · 0.64U Jade');
  assert.equal(deck.formatSwitchSpecText('high', 'Jade', false, false), '0.00U · Matte PBT Standby');
  assert.equal(deck.resolveEffortLitDots('max', true), 4);
  assert.equal(deck.resolveEffortLitDots('high', false), 0);
  assert.equal(deck.resolveEffortShortBadge('minimal'), 'Low');
  assert.equal(deck.resolveEffortShortBadge('xhigh'), 'XHigh');

  // Fallback rects & orbit fling velocity clamping
  const kRect = deck.fallbackKeyRect({ col: 2, row: 3 }, 1000, 600);
  assert.ok(kRect.width >= 12 && kRect.height >= 12 && kRect.left > 0 && kRect.top > 0);
  const aRect = deck.fallbackAuxKeyRect(3, 1000, 600);
  assert.ok(aRect.width >= 24 && aRect.height >= 24 && aRect.left > 800);

  const samples = [];
  deck.pushOrbitSample(samples, 100, 100, 1000);
  deck.pushOrbitSample(samples, 140, 120, 1020);
  deck.pushOrbitSample(samples, 180, 140, 1040);
  const vel = deck.computeOrbitFlingVelocity(samples, 200, 150, 1050);
  assert.ok(vel.velYaw > 0 && vel.velPitch > 0 && Math.abs(vel.velYaw) <= 6.2);
  assert.deepEqual(deck.computeOrbitFlingVelocity(samples, 200, 150, 1200), { velPitch: 0, velYaw: 0 });

  // Pointer & picked control helpers
  assert.equal(deck.hasPointerCoords({ clientX: 0, clientY: 0 }), false);
  assert.equal(deck.hasPointerCoords({ clientX: 12, clientY: 0 }), true);
  assert.equal(deck.resolvePickedControlAction({ kind: 'control', action: 'reset-view' }), 'reset-view');
  assert.equal(deck.resolvePickedControlAction({ kind: 'key', z: 6 }), null);
});
