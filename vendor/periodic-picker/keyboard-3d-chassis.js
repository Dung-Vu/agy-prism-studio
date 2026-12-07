// Procedural V10 CNC aluminum chassis mesh builder for Ch8 3D keyboard
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && typeof module.exports === 'object') module.exports = api;
  if (root && typeof root === 'object') root.__agPeriodicKeyboard3DChassis = api;
  if (typeof globalThis === 'object' && globalThis) globalThis.__agPeriodicKeyboard3DChassis = api;
  if (typeof window === 'object' && window) window.__agPeriodicKeyboard3DChassis = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';
  function createChassisMeshBuilder(d) {
    var CASE_HALF_W = d.CASE_HALF_W, CASE_Z_MIN = d.CASE_Z_MIN, CASE_Z_MAX = d.CASE_Z_MAX, CASE_CORNER_R = d.CASE_CORNER_R;
    var CASE_Y_BOT = d.CASE_Y_BOT, CASE_Y_TOP = d.CASE_Y_TOP, CASE_STEP_Y = d.CASE_STEP_Y, PLATE_Y = d.PLATE_Y;
    var WELL_X_MIN = d.WELL_X_MIN, WELL_X_MAX = d.WELL_X_MAX, WELL_Z_MIN = d.WELL_Z_MIN, WELL_Z_MAX = d.WELL_Z_MAX, WELL_CORNER_R = d.WELL_CORNER_R;
    var AUX_CENTER_X = d.AUX_CENTER_X, AUX_WELL_X_MIN = d.AUX_WELL_X_MIN, AUX_WELL_X_MAX = d.AUX_WELL_X_MAX, AUX_WELL_Z_MIN = d.AUX_WELL_Z_MIN, AUX_WELL_Z_MAX = d.AUX_WELL_Z_MAX, AUX_WELL_CORNER_R = d.AUX_WELL_CORNER_R;
    var AUX_CASE_X_MIN = d.AUX_CASE_X_MIN, AUX_CASE_X_MAX = d.AUX_CASE_X_MAX, AUX_CASE_Z_MIN = d.AUX_CASE_Z_MIN, AUX_CASE_Z_MAX = d.AUX_CASE_Z_MAX, AUX_CASE_CORNER_R = d.AUX_CASE_CORNER_R;
    var DECK_X_MIN = d.DECK_X_MIN, DECK_X_MAX = d.DECK_X_MAX, DECK_Z_MIN = d.DECK_Z_MIN, DECK_Z_MAX = d.DECK_Z_MAX, DECK_CORNER_R = d.DECK_CORNER_R, DECK_GLASS_Y = d.DECK_GLASS_Y;
    var clamp = d.clamp, hexToRgb01 = d.hexToRgb01, shadeRgb = d.shadeRgb, mixRgb = d.mixRgb;
    var sampleG2RectLoop = d.sampleG2RectLoop, createMeshBuilder = d.createMeshBuilder;
    var _cachedChassisMeshMap = new Map();
    /**
     * Build V10 heavy CNC aluminum chassis mesh (buildChassisMesh):
     * - Thick anodized aluminum walls (+-9.68U x [-3.86, 4.62]) + dual Step-Bezel recess
     * - Subtle recessed crystal waistline lightguide seam
     * - Clean top forehead surface in solid anodized aluminum
     * - Cols 3..12, Rows 1..3 R=0.16U rounded CNC recessed beveled metal screen bezel
     */
    function buildChassisMesh(palette, includeAuxPad) {
      var chCacheKey = (palette && palette.id ? palette.id : 'obsidian-dark') + ':' + (includeAuxPad ? 1 : 0);
      var chCached = _cachedChassisMeshMap.get(chCacheKey);
      if (chCached) return chCached;
      var mb = createMeshBuilder();
      var colBody = hexToRgb01(palette.caseBody);
      var colStep = hexToRgb01(palette.caseStep || palette.caseBody);
      var colSide = hexToRgb01(palette.caseSide);
      var colUnder = hexToRgb01(palette.caseUnder || palette.caseSide);
      var colChamfer = hexToRgb01(palette.caseChamfer);
      var colInner = hexToRgb01(palette.innerWall);
      var colPlate = hexToRgb01(palette.plate);
      var colDeckFrame = hexToRgb01(palette.deckFrame);
      var colDeckLip = hexToRgb01(palette.deckLip || palette.deckFrame);
      var colWaist = hexToRgb01(palette.waistGroove || '#06080C');
      var colFootPad = hexToRgb01(palette.footPad || '#060709');

      /* matKind:
       *   0 = 220-grit isotropic bead-blasted anodized aluminum
       *   1 = 45 deg diamond chamfer / Step-Bezel bevel / mirror PVD weight
       *   4 = 360 deg recessed crystal waistline lightguide
       *   6 = matte recessed switch plate / rubber bumper feet */
      var matAnodized = [palette.isLight ? 0.24 : 0.26, palette.isLight ? 0.89 : 0.87, 0.0, 0];
      var matDiamondChamfer = palette.isLight
        ? [0.15, 0.94, 0.0, 0]
        : [0.10, 0.96, 0.0, 1];
      var matStepChamfer = palette.isLight
        ? [0.18, 0.92, 0.0, 0]
        : [0.13, 0.94, 0.0, 1];
      var matUnderSlope = [palette.isLight ? 0.22 : 0.24, 0.90, 0.0, 0];
      var matWaistCrystal = [0.26, 0.58, palette.isLight ? 0.018 : 0.030, 4];
      var matWellEdge = [0.20, 0.90, 0.0, 0];
      var matScreenBevel = palette.isLight
        ? [0.17, 0.92, 0.0, 0]
        : [0.14, 0.94, 0.0, 1];
      var matPlate = [0.42, 0.66, 0.0, 6];
      var matFootPad = [0.74, 0.08, 0.0, 6];

      var diamondChamferCol = mixRgb(colBody, colChamfer, palette.isLight ? 0.45 : 0.58);
      var stepBevelCol = mixRgb(colBody, colChamfer, palette.isLight ? 0.38 : 0.44);
      var wellBevelCol = mixRgb(colStep, colChamfer, palette.isLight ? 0.30 : 0.26);
      var waistLipCol = mixRgb(colSide, colChamfer, palette.isLight ? 0.26 : 0.20);

      /* 1. Heavy CNC chassis profile loops: tapered bottom, waistline seam, thick upper walls, 45 deg chamfer, Step-Bezel */
      var CASE_SEGS = 16;
      var underFootLoop = sampleG2RectLoop(
        -CASE_HALF_W + 0.62, CASE_Z_MIN + 0.52,
        CASE_HALF_W - 0.62, CASE_Z_MAX - 0.66,
        CASE_CORNER_R - 0.22, CASE_SEGS, 2.32
      );
      var underBevelLoop = sampleG2RectLoop(
        -CASE_HALF_W + 0.48, CASE_Z_MIN + 0.40,
        CASE_HALF_W - 0.48, CASE_Z_MAX - 0.52,
        CASE_CORNER_R - 0.18, CASE_SEGS, 2.32
      );
      var waistLowerLip = sampleG2RectLoop(
        -CASE_HALF_W + 0.024, CASE_Z_MIN + 0.022,
        CASE_HALF_W - 0.024, CASE_Z_MAX - 0.042,
        CASE_CORNER_R - 0.014, CASE_SEGS, 2.32
      );
      var waistGrooveLoop = sampleG2RectLoop(
        -CASE_HALF_W + 0.068, CASE_Z_MIN + 0.064,
        CASE_HALF_W - 0.068, CASE_Z_MAX - 0.084,
        CASE_CORNER_R - 0.038, CASE_SEGS, 2.32
      );
      var waistUpperLip = sampleG2RectLoop(
        -CASE_HALF_W + 0.010, CASE_Z_MIN + 0.010,
        CASE_HALF_W - 0.010, CASE_Z_MAX - 0.018,
        CASE_CORNER_R - 0.008, CASE_SEGS, 2.32
      );
      var outerWallHigh = sampleG2RectLoop(
        -CASE_HALF_W, CASE_Z_MIN,
        CASE_HALF_W, CASE_Z_MAX,
        CASE_CORNER_R, CASE_SEGS, 2.32
      );
      var filletMid1 = sampleG2RectLoop(
        -CASE_HALF_W + 0.020, CASE_Z_MIN + 0.020,
        CASE_HALF_W - 0.020, CASE_Z_MAX - 0.024,
        CASE_CORNER_R - 0.016, CASE_SEGS, 2.32
      );
      var filletMid2 = sampleG2RectLoop(
        -CASE_HALF_W + 0.054, CASE_Z_MIN + 0.054,
        CASE_HALF_W - 0.054, CASE_Z_MAX - 0.062,
        CASE_CORNER_R - 0.042, CASE_SEGS, 2.32
      );
      var outerTopLoop = sampleG2RectLoop(
        -CASE_HALF_W + 0.088, CASE_Z_MIN + 0.088,
        CASE_HALF_W - 0.088, CASE_Z_MAX - 0.098,
        CASE_CORNER_R - 0.068, CASE_SEGS, 2.32
      );

      /* Dual-layer Step-Bezel loops (Outer Top -> Step Shelf -> Well Outer -> Well Inner) */
      var stepBevelOuterLoop = sampleG2RectLoop(
        WELL_X_MIN - 0.245, WELL_Z_MIN - 0.245,
        WELL_X_MAX + 0.245, WELL_Z_MAX + 0.245,
        WELL_CORNER_R + 0.175, CASE_SEGS, 2.24
      );
      var stepShelfInnerLoop = sampleG2RectLoop(
        WELL_X_MIN - 0.196, WELL_Z_MIN - 0.196,
        WELL_X_MAX + 0.196, WELL_Z_MAX + 0.196,
        WELL_CORNER_R + 0.135, CASE_SEGS, 2.24
      );
      var wellOuterLoop = sampleG2RectLoop(
        WELL_X_MIN - 0.038, WELL_Z_MIN - 0.038,
        WELL_X_MAX + 0.038, WELL_Z_MAX + 0.038,
        WELL_CORNER_R + 0.032, CASE_SEGS, 2.20
      );
      var wellInnerLoop = sampleG2RectLoop(
        WELL_X_MIN, WELL_Z_MIN,
        WELL_X_MAX, WELL_Z_MAX,
        WELL_CORNER_R, CASE_SEGS, 2.20
      );

      /* Two-stage ergonomic wedge height profile + recessed waistline lightguide seam */
      function zRatio(pt) {
        return clamp((pt.z - CASE_Z_MIN) / (CASE_Z_MAX - CASE_Z_MIN), 0, 1);
      }
      function underBevelY(pt) {
        return CASE_Y_BOT + 0.048 + zRatio(pt) * 0.018;
      }
      function waistLowerLipY(pt) {
        return -0.376 + zRatio(pt) * 0.110;
      }
      function waistGrooveBotY(pt) {
        return -0.362 + zRatio(pt) * 0.110;
      }
      function waistGrooveTopY(pt) {
        return -0.334 + zRatio(pt) * 0.110;
      }
      function waistUpperLipY(pt) {
        return -0.320 + zRatio(pt) * 0.110;
      }
      function wedgeShoulderLowY(pt) {
        return (CASE_Y_TOP - 0.058) - zRatio(pt) * 0.024;
      }
      function wedgeShoulderMid1Y(pt) {
        return (CASE_Y_TOP - 0.032) - zRatio(pt) * 0.012;
      }
      function wedgeShoulderMid2Y(pt) {
        return (CASE_Y_TOP - 0.010) - zRatio(pt) * 0.004;
      }

      /* 1A. Flat bottom face + recessed center mirror-PVD weight pocket + 4 corner matte bumper strips */
      var backSlotOuter = sampleG2RectLoop(-4.88, -2.20, 4.88, 2.80, 0.24, CASE_SEGS, 2.24);
      var backSlotInner = sampleG2RectLoop(-4.84, -2.16, 4.84, 2.76, 0.22, CASE_SEGS, 2.24);
      mb.addPlanarAnnulus(underFootLoop, CASE_Y_BOT, backSlotOuter, CASE_Y_BOT, colUnder, matAnodized, true);
      mb.addLoopWallStrip(
        backSlotOuter, CASE_Y_BOT,
        backSlotInner, CASE_Y_BOT + 0.024,
        -0.46, shadeRgb(colInner, 0.56), matAnodized, true, 0.38
      );
      mb.addLoopCap(backSlotInner, CASE_Y_BOT + 0.024, shadeRgb(colInner, 0.42), matAnodized, true);

      function addMicroStealthFoot(fx0, fz0, fx1, fz1) {
        var bev = 0.022;
        var ySeat = CASE_Y_BOT + 0.002;
        var yPad = CASE_Y_BOT - 0.024;
        var ix0 = fx0 + bev, ix1 = fx1 - bev;
        var iz0 = fz0 + bev, iz1 = fz1 - bev;
        var padRim = shadeRgb(colFootPad, 1.24, 0.015);
        mb.addQuad([ix0, yPad, iz0], [ix1, yPad, iz0], [ix1, yPad, iz1], [ix0, yPad, iz1], [0, -1, 0], colFootPad, matFootPad);
        mb.addQuad([fx0, ySeat, fz1], [ix0, yPad, iz1], [ix1, yPad, iz1], [fx1, ySeat, fz1], [0, -0.68, 0.73], padRim, matFootPad);
        mb.addQuad([fx1, ySeat, fz0], [ix1, yPad, iz0], [ix0, yPad, iz0], [fx0, ySeat, fz0], [0, -0.68, -0.73], padRim, matFootPad);
        mb.addQuad([fx0, ySeat, fz0], [ix0, yPad, iz0], [ix0, yPad, iz1], [fx0, ySeat, fz1], [-0.73, -0.68, 0], padRim, matFootPad);
        mb.addQuad([fx1, ySeat, fz1], [ix1, yPad, iz1], [ix1, yPad, iz0], [fx1, ySeat, fz0], [0.73, -0.68, 0], padRim, matFootPad);
      }
      addMicroStealthFoot(-8.02, -3.14, -6.34, -2.90);
      addMicroStealthFoot(6.34, -3.14, 8.02, -2.90);
      addMicroStealthFoot(-8.02, 3.52, -6.34, 3.76);
      addMicroStealthFoot(6.34, 3.52, 8.02, 3.76);

      /* 1B. Two-stage sculpted tapered underbody slope */
      mb.addSmoothFilletStrip(
        underFootLoop, CASE_Y_BOT, -0.84, colUnder,
        underBevelLoop, underBevelY, -0.58, mixRgb(colUnder, waistLipCol, 0.42),
        matUnderSlope, false, 0.24, 0.68
      );
      mb.addSmoothFilletStrip(
        underBevelLoop, underBevelY, -0.56, mixRgb(colUnder, colSide, 0.55),
        waistLowerLip, waistLowerLipY, -0.44, colSide,
        matUnderSlope, false, 0.28, 0.56
      );

      /* 1C. Recessed matte micro-metal waistline seam (subtle at rest, cool dispersion on hover/pulse) */
      mb.addSmoothFilletStrip(
        waistLowerLip, waistLowerLipY, 0.66, waistLipCol,
        waistGrooveLoop, waistGrooveBotY, 0.46, colWaist,
        matDiamondChamfer, false, 0.38, 0.54
      );
      mb.addSmoothFilletStrip(
        waistGrooveLoop, waistGrooveBotY, -0.05, colWaist,
        waistGrooveLoop, waistGrooveTopY, 0.05, colWaist,
        matWaistCrystal, false, 0.56, 0.56
      );
      mb.addSmoothFilletStrip(
        waistGrooveLoop, waistGrooveTopY, -0.46, colWaist,
        waistUpperLip, waistUpperLipY, -0.66, waistLipCol,
        matDiamondChamfer, false, 0.54, 0.38
      );

      /* 1D. Upper matte anodized side wall + outer 45 deg diamond chamfer */
      mb.addSmoothFilletStrip(
        waistUpperLip, waistUpperLipY, 0.05, colSide,
        outerWallHigh, wedgeShoulderLowY, 0.12, colSide,
        matAnodized, false, 0.00, 0.00
      );
      mb.addSmoothFilletStrip(
        outerWallHigh, wedgeShoulderLowY, 0.24, mixRgb(colSide, diamondChamferCol, 0.28),
        filletMid1, wedgeShoulderMid1Y, 0.68, diamondChamferCol,
        matDiamondChamfer, false, 0.00, 0.98
      );
      mb.addSmoothFilletStrip(
        filletMid1, wedgeShoulderMid1Y, 0.71, diamondChamferCol,
        filletMid2, wedgeShoulderMid2Y, 0.75, diamondChamferCol,
        matDiamondChamfer, false, 0.99, 0.97
      );
      mb.addSmoothFilletStrip(
        filletMid2, wedgeShoulderMid2Y, 0.86, mixRgb(colBody, diamondChamferCol, 0.34),
        outerTopLoop, CASE_Y_TOP, 0.996, colBody,
        matAnodized, false, 0.34, 0.00
      );

      /* 1E. Dual Step-Bezel top frame (outer deck + 45 deg bevel + inner shelf + plate well chamfer) */
      var yWellBevelBot = CASE_STEP_Y - 0.032;
      mb.addPlanarAnnulus(outerTopLoop, CASE_Y_TOP, stepBevelOuterLoop, CASE_Y_TOP, colBody, matAnodized, false);
      mb.addSmoothFilletStrip(
        stepShelfInnerLoop, CASE_STEP_Y, 0.62, mixRgb(colStep, stepBevelCol, 0.58),
        stepBevelOuterLoop, CASE_Y_TOP, 0.74, stepBevelCol,
        matStepChamfer, true, 0.76, 0.84
      );
      mb.addPlanarAnnulus(stepShelfInnerLoop, CASE_STEP_Y, wellOuterLoop, CASE_STEP_Y, colStep, matAnodized, false);
      mb.addSmoothFilletStrip(
        wellInnerLoop, yWellBevelBot, 0.42, mixRgb(colInner, wellBevelCol, 0.45),
        wellOuterLoop, CASE_STEP_Y, 0.82, wellBevelCol,
        matWellEdge, true, 0.00, 0.32
      );
      mb.addLoopWallStrip(wellInnerLoop, PLATE_Y, wellInnerLoop, yWellBevelBot, 0.04, colInner, matAnodized, true, 0.0);
      mb.addLoopCap(wellInnerLoop, PLATE_Y, colPlate, matPlate, false);

      /* 2. Groups 3..12 R=0.16U rounded CNC recessed beveled metal screen frame */
      var DECK_SEGS = 14;
      var rimTopY = DECK_GLASS_Y + 0.034;
      var glassSeatY = DECK_GLASS_Y - 0.004;

      var deckOuterBot = sampleG2RectLoop(
        DECK_X_MIN - 0.080, DECK_Z_MIN - 0.080,
        DECK_X_MAX + 0.080, DECK_Z_MAX + 0.080,
        DECK_CORNER_R + 0.072, DECK_SEGS, 2.12
      );
      var deckRimOuter = sampleG2RectLoop(
        DECK_X_MIN - 0.064, DECK_Z_MIN - 0.064,
        DECK_X_MAX + 0.064, DECK_Z_MAX + 0.064,
        DECK_CORNER_R + 0.058, DECK_SEGS, 2.12
      );
      var deckRimInnerTop = sampleG2RectLoop(
        DECK_X_MIN - 0.042, DECK_Z_MIN - 0.042,
        DECK_X_MAX + 0.042, DECK_Z_MAX + 0.042,
        DECK_CORNER_R + 0.038, DECK_SEGS, 2.10
      );
      var deckGlassIn = sampleG2RectLoop(
        DECK_X_MIN + 0.003, DECK_Z_MIN + 0.003,
        DECK_X_MAX - 0.003, DECK_Z_MAX - 0.003,
        DECK_CORNER_R - 0.002, DECK_SEGS, 2.08
      );

      var seatBgRgb = hexToRgb01(palette.deckGlassBg || '#04060A');
      var bevelLipHigh = mixRgb(colDeckLip, colChamfer, palette.isLight ? 0.34 : 0.38);
      var bevelLipLow = shadeRgb(colDeckLip, 0.72);

      mb.addLoopCap(deckGlassIn, DECK_GLASS_Y - 0.006, seatBgRgb, matAnodized, false);
      mb.addSmoothFilletStrip(
        deckOuterBot, PLATE_Y, 0.14, shadeRgb(colDeckFrame, 0.78),
        deckRimOuter, rimTopY, 0.52, colDeckFrame,
        matAnodized, false, 0.00, 0.24
      );
      mb.addPlanarAnnulus(deckRimOuter, rimTopY, deckRimInnerTop, rimTopY, mixRgb(colDeckFrame, bevelLipHigh, 0.35), matAnodized, false);
      mb.addSmoothFilletStrip(
        deckGlassIn, glassSeatY, 0.64, bevelLipLow,
        deckRimInnerTop, rimTopY, 0.72, bevelLipHigh,
        matScreenBevel, true, 0.74, 0.82
      );

      /* 2B. V13.1 CNC 6063 magnetic rail bridge connecting main board and AUX-06 (batched in main VAO) */
      if (includeAuxPad) {
        var brX0 = CASE_HALF_W - 0.05;
        var brX1 = AUX_CASE_X_MIN + 0.05;
        var brMidX = (brX0 + brX1) * 0.5;
        var brZ0 = 0.88;
        var brZ1 = 3.64;
        var brYBot = -0.34;
        var brYTop = 0.145;
        var bridgeBodyCol = mixRgb(colBody, colStep, 0.35);
        var bridgeSpineCol = mixRgb(colBody, colChamfer, palette.isLight ? 0.58 : 0.76);
        var bridgeSlotDark = shadeRgb(colInner, 0.72);
        /* Rail bridge base & 45 deg end bevels */
        mb.addChamferedBlock(
          brX0, brYBot, brZ0,
          brX1, brYTop - 0.032, brZ1,
          0.024, bridgeBodyCol, bridgeSpineCol, colSide,
          matAnodized, matDiamondChamfer, true
        );
        /* Parallel magnetic alignment grooves + central silver 45 deg spine */
        mb.addBox(
          brMidX - 0.085, brYTop - 0.040, brZ0 + 0.12,
          brMidX - 0.052, brYTop - 0.022, brZ1 - 0.12,
          bridgeSlotDark, bridgeSlotDark, matAnodized, matAnodized, true
        );
        mb.addBox(
          brMidX + 0.052, brYTop - 0.040, brZ0 + 0.12,
          brMidX + 0.085, brYTop - 0.022, brZ1 - 0.12,
          bridgeSlotDark, bridgeSlotDark, matAnodized, matAnodized, true
        );
        mb.addChamferedBlock(
          brMidX - 0.048, brYTop - 0.036, brZ0 + 0.10,
          brMidX + 0.048, brYTop + 0.014, brZ1 - 0.10,
          0.020, bridgeSpineCol, colChamfer, bridgeBodyCol,
          matDiamondChamfer, matDiamondChamfer, true
        );
      }

      /* 2C. V13.1 laser-etched bottom-right badge: PRISM-118 // CNC-6063 (batched in static chassisGpu) */
      var LASER_FONT = {
        P: [[0, 1, 0, 0], [0, 0, 0.82, 0], [0.82, 0, 1, 0.16], [1, 0.16, 1, 0.42], [1, 0.42, 0.82, 0.56], [0.82, 0.56, 0, 0.56]],
        R: [[0, 1, 0, 0], [0, 0, 0.82, 0], [0.82, 0, 1, 0.16], [1, 0.16, 1, 0.40], [1, 0.40, 0.82, 0.54], [0.82, 0.54, 0, 0.54], [0.55, 0.54, 1, 1]],
        I: [[0.18, 0, 0.82, 0], [0.5, 0, 0.5, 1], [0.18, 1, 0.82, 1]],
        S: [[1, 0.14, 0.82, 0], [0.82, 0, 0.18, 0], [0.18, 0, 0, 0.16], [0, 0.16, 0, 0.36], [0, 0.36, 0.18, 0.48], [0.18, 0.48, 0.82, 0.52], [0.82, 0.52, 1, 0.66], [1, 0.66, 1, 0.84], [1, 0.84, 0.82, 1], [0.82, 1, 0.18, 1], [0.18, 1, 0, 0.86]],
        M: [[0, 1, 0, 0], [0, 0, 0.5, 0.58], [0.5, 0.58, 1, 0], [1, 0, 1, 1]],
        '-': [[0.14, 0.50, 0.86, 0.50]],
        '1': [[0.24, 0.18, 0.54, 0], [0.54, 0, 0.54, 1], [0.22, 1, 0.86, 1]],
        '8': [[0.18, 0, 0.82, 0], [0.82, 0, 1, 0.16], [1, 0.16, 1, 0.38], [1, 0.38, 0.82, 0.50], [0.82, 0.50, 0.18, 0.50], [0.18, 0.50, 0, 0.38], [0, 0.38, 0, 0.16], [0, 0.16, 0.18, 0], [0.18, 0.50, 0, 0.64], [0, 0.64, 0, 0.84], [0, 0.84, 0.18, 1], [0.18, 1, 0.82, 1], [0.82, 1, 1, 0.84], [1, 0.84, 1, 0.64], [1, 0.64, 0.82, 0.50]],
        '/': [[0.16, 1, 0.84, 0]],
        C: [[1, 0.18, 0.80, 0], [0.80, 0, 0.22, 0], [0.22, 0, 0, 0.22], [0, 0.22, 0, 0.78], [0, 0.78, 0.22, 1], [0.22, 1, 0.80, 1], [0.80, 1, 1, 0.82]],
        N: [[0, 1, 0, 0], [0, 0, 1, 1], [1, 1, 1, 0]],
        '6': [[0.92, 0.14, 0.76, 0], [0.76, 0, 0.22, 0], [0.22, 0, 0, 0.24], [0, 0.24, 0, 0.80], [0, 0.80, 0.20, 1], [0.20, 1, 0.80, 1], [0.80, 1, 1, 0.82], [1, 0.82, 1, 0.60], [1, 0.60, 0.80, 0.46], [0.80, 0.46, 0, 0.46]],
        '0': [[0.20, 0, 0.80, 0], [0.80, 0, 1, 0.20], [1, 0.20, 1, 0.80], [1, 0.80, 0.80, 1], [0.80, 1, 0.20, 1], [0.20, 1, 0, 0.80], [0, 0.80, 0, 0.20], [0, 0.20, 0.20, 0]],
        '3': [[0.08, 0.14, 0.24, 0], [0.24, 0, 0.80, 0], [0.80, 0, 1, 0.18], [1, 0.18, 1, 0.36], [1, 0.36, 0.78, 0.49], [0.78, 0.49, 0.32, 0.49], [0.78, 0.49, 1, 0.64], [1, 0.64, 1, 0.82], [1, 0.82, 0.80, 1], [0.80, 1, 0.22, 1], [0.22, 1, 0.06, 0.86]],
        A: [[0, 1, 0.50, 0], [0.50, 0, 1, 1], [0.20, 0.66, 0.80, 0.66]],
        U: [[0, 0, 0, 0.80], [0, 0.80, 0.20, 1], [0.20, 1, 0.80, 1], [0.80, 1, 1, 0.80], [1, 0.80, 1, 0]],
        X: [[0.04, 0, 0.96, 1], [0.96, 0, 0.04, 1]],
      };
      var addLaserEtchedText = function (text, xRight, zCenter, ySurf, charW, charH, gapW, strokeW, colRgb, matArr) {
        var totalW = text.length * charW + Math.max(0, text.length - 1) * gapW;
        var cursorX = xRight - totalW;
        var zTop = zCenter - charH * 0.5;
        var hw = strokeW * 0.5;
        for (var ci = 0; ci < text.length; ci++) {
          var ch = text.charAt(ci);
          var segs = LASER_FONT[ch];
          if (segs) {
            for (var si = 0; si < segs.length; si++) {
              var s = segs[si];
              var x0 = cursorX + s[0] * charW;
              var z0 = zTop + s[1] * charH;
              var x1 = cursorX + s[2] * charW;
              var z1 = zTop + s[3] * charH;
              var dx = x1 - x0;
              var dz = z1 - z0;
              var len = Math.hypot(dx, dz);
              if (len < 1e-4) continue;
              var ux = dx / len;
              var uz = dz / len;
              /* Slight 0.35*hw end-cap extension for seamless stroke joins */
              var ex0 = x0 - ux * hw * 0.35;
              var ez0 = z0 - uz * hw * 0.35;
              var ex1 = x1 + ux * hw * 0.35;
              var ez1 = z1 + uz * hw * 0.35;
              var px = -uz * hw;
              var pz = ux * hw;
              mb.addQuad(
                [ex0 + px, ySurf, ez0 + pz],
                [ex1 + px, ySurf, ez1 + pz],
                [ex1 - px, ySurf, ez1 - pz],
                [ex0 - px, ySurf, ez0 - pz],
                [0, 1, 0],
                colRgb,
                matArr
              );
            }
          }
          cursorX += charW + gapW;
        }
      };
      var laserInkCol = palette.isLight
        ? [0.22, 0.25, 0.30]
        : mixRgb(colBody, colChamfer, 0.72);
      var matLaserEtch = palette.isLight
        ? [0.34, 0.22, 0.0, 0]
        : [0.16, 0.94, 0.06, 1];
      addLaserEtchedText(
        'PRISM-118 // CNC-6063',
        8.96, 4.355, CASE_Y_TOP + 0.0032,
        0.102, 0.132, 0.044, 0.024,
        laserInkCol, matLaserEtch
      );

      /* 2E. Static bottom-case mirror PVD prism weight badge & front/rear wedge flaps (moved to static chassisGpu) */
      var matPvdFacet = palette.isLight ? [0.065, 0.98, 0.0, 1] : [0.090, 0.95, 0.0, 1];
      var matPvdCrown = palette.isLight ? [0.080, 0.97, 0.0, 1] : [0.090, 0.95, 0.0, 1];
      var bwBodyCol = hexToRgb01(palette.backWeightBody || palette.caseChamfer);
      var bwRimCol = hexToRgb01(palette.backWeightRim || palette.caseChamfer);
      var bwBevelSouth = mixRgb(bwBodyCol, bwRimCol, 0.64);
      var bwBevelNorth = shadeRgb(bwBodyCol, palette.isLight ? 0.88 : 0.78);
      var bwBevelLeft = mixRgb(bwBodyCol, bwRimCol, 0.72);
      var bwBevelRight = shadeRgb(bwBodyCol, palette.isLight ? 0.84 : 0.72);

      var bwx0 = -4.82, bwx1 = 4.82;
      var bwz0 = -2.14, bwz1 = 2.74;
      var bwBev = 0.15;
      var bix0 = bwx0 + bwBev, bix1 = bwx1 - bwBev;
      var biz0 = bwz0 + bwBev, biz1 = bwz1 - bwBev;
      var bySeat = CASE_Y_BOT + 0.018;
      var byEdge = CASE_Y_BOT - 0.014;
      var byApex = CASE_Y_BOT - 0.032;
      var bcz = (bwz0 + bwz1) * 0.5;

      mb.addQuad(
        [bwx0, bySeat, bwz1], [bix0, byEdge, biz1], [bix1, byEdge, biz1], [bwx1, bySeat, bwz1],
        [0.0, -0.71, 0.70], bwBevelSouth, matPvdFacet,
        [0.96, 0.00], [0.96, 0.08], [0.96, 0.25], [0.96, 0.30]
      );
      mb.addQuad(
        [bwx1, bySeat, bwz0], [bix1, byEdge, biz0], [bix0, byEdge, biz0], [bwx0, bySeat, bwz0],
        [0.0, -0.71, -0.70], bwBevelNorth, matPvdFacet,
        [0.96, 0.50], [0.96, 0.58], [0.96, 0.75], [0.96, 0.80]
      );
      mb.addQuad(
        [bwx0, bySeat, bwz0], [bix0, byEdge, biz0], [bix0, byEdge, biz1], [bwx0, bySeat, bwz1],
        [-0.70, -0.71, 0.0], bwBevelLeft, matPvdFacet,
        [0.96, 0.80], [0.96, 0.85], [0.96, 0.95], [0.96, 1.00]
      );
      mb.addQuad(
        [bwx1, bySeat, bwz1], [bix1, byEdge, biz1], [bix1, byEdge, biz0], [bwx1, bySeat, bwz0],
        [0.70, -0.71, 0.0], bwBevelRight, matPvdFacet,
        [0.96, 0.30], [0.96, 0.35], [0.96, 0.45], [0.96, 0.50]
      );

      var bwFacetS = mixRgb(bwBodyCol, bwRimCol, 0.26);
      var bwFacetN = shadeRgb(bwBodyCol, 0.88);
      var bwFacetW = mixRgb(bwBodyCol, bwRimCol, 0.34);
      var bwFacetE = shadeRgb(bwBodyCol, 0.82);
      var bRidgeX0 = -2.15, bRidgeX1 = 2.15;
      mb.addQuad(
        [bix0, byEdge, biz1], [bRidgeX0, byApex, bcz], [bRidgeX1, byApex, bcz], [bix1, byEdge, biz1],
        [0.0, -0.985, 0.17], bwFacetS, matPvdCrown,
        [0.24, 0.05], [0.58, 0.35], [0.58, 0.65], [0.24, 0.25]
      );
      mb.addQuad(
        [bix1, byEdge, biz0], [bRidgeX1, byApex, bcz], [bRidgeX0, byApex, bcz], [bix0, byEdge, biz0],
        [0.0, -0.985, -0.17], bwFacetN, matPvdCrown,
        [0.24, 0.55], [0.58, 0.65], [0.58, 0.35], [0.24, 0.75]
      );
      mb.addQuad(
        [bix0, byEdge, biz0], [bRidgeX0, byApex, bcz], [bRidgeX0, byApex, bcz], [bix0, byEdge, biz1],
        [-0.17, -0.985, 0.0], bwFacetW, matPvdCrown,
        [0.24, 0.75], [0.58, 0.35], [0.58, 0.35], [0.24, 0.95]
      );
      mb.addQuad(
        [bix1, byEdge, biz1], [bRidgeX1, byApex, bcz], [bRidgeX1, byApex, bcz], [bix1, byEdge, biz0],
        [0.17, -0.985, 0.0], bwFacetE, matPvdCrown,
        [0.24, 0.25], [0.58, 0.65], [0.58, 0.65], [0.24, 0.45]
      );

      var fwx0 = -3.56, fwx1 = 3.56;
      var fix0 = fwx0 + 0.12, fix1 = fwx1 - 0.12;
      var fyBot = -0.855, fzBot = 3.99;
      var fyTop = -0.355, fzTop = 4.52;
      var fyInBot = -0.815, fzInBot = 4.08;
      var fyInTop = -0.402, fzInTop = 4.48;
      var fyMid = (fyInBot + fyInTop) * 0.5 - 0.012;
      var fzMid = (fzInBot + fzInTop) * 0.5 + 0.016;

      mb.addQuad(
        [fwx0, fyBot, fzBot], [fix0, fyInBot, fzInBot], [fix1, fyInBot, fzInBot], [fwx1, fyBot, fzBot],
        [0.0, -0.85, 0.52], bwBevelNorth, matPvdFacet,
        [0.95, 0.02], [0.95, 0.08], [0.95, 0.28], [0.95, 0.34]
      );
      mb.addQuad(
        [fix0, fyInTop, fzInTop], [fwx0, fyTop, fzTop], [fwx1, fyTop, fzTop], [fix1, fyInTop, fzInTop],
        [0.0, -0.36, 0.93], bwBevelSouth, matPvdFacet,
        [0.95, 0.10], [0.95, 0.16], [0.95, 0.36], [0.95, 0.42]
      );
      mb.addQuad(
        [fwx0, fyTop, fzTop], [fix0, fyInTop, fzInTop], [fix0, fyInBot, fzInBot], [fwx0, fyBot, fzBot],
        [-0.68, -0.45, 0.58], bwBevelLeft, matPvdFacet,
        [0.95, 0.82], [0.95, 0.86], [0.95, 0.94], [0.95, 0.98]
      );
      mb.addQuad(
        [fwx1, fyBot, fzBot], [fix1, fyInBot, fzInBot], [fix1, fyInTop, fzInTop], [fwx1, fyTop, fzTop],
        [0.68, -0.45, 0.58], bwBevelRight, matPvdFacet,
        [0.95, 0.38], [0.95, 0.42], [0.95, 0.48], [0.95, 0.52]
      );
      mb.addQuad(
        [fix0, fyInBot, fzInBot], [fix0, fyMid, fzMid], [fix1, fyMid, fzMid], [fix1, fyInBot, fzInBot],
        [0.0, -0.68, 0.73], bwFacetN, matPvdCrown,
        [0.22, 0.10], [0.58, 0.10], [0.58, 0.40], [0.22, 0.40]
      );
      mb.addQuad(
        [fix0, fyMid, fzMid], [fix0, fyInTop, fzInTop], [fix1, fyInTop, fzInTop], [fix1, fyMid, fzMid],
        [0.0, -0.54, 0.84], bwFacetS, matPvdCrown,
        [0.58, 0.10], [0.22, 0.10], [0.22, 0.40], [0.58, 0.40]
      );

      var ryBot = -0.865, rzBot = -3.37;
      var ryTop = -0.435, rzTop = -3.79;
      var ryInBot = -0.825, rzInBot = -3.44;
      var ryInTop = -0.475, rzInTop = -3.76;
      mb.addQuad(
        [fwx1, ryBot, rzBot], [fix1, ryInBot, rzInBot], [fix0, ryInBot, rzInBot], [fwx0, ryBot, rzBot],
        [0.0, -0.84, -0.54], bwBevelNorth, matPvdFacet,
        [0.95, 0.52], [0.95, 0.58], [0.95, 0.78], [0.95, 0.84]
      );
      mb.addQuad(
        [fix1, ryInTop, rzInTop], [fwx1, ryTop, rzTop], [fwx0, ryTop, rzTop], [fix0, ryInTop, rzInTop],
        [0.0, -0.38, -0.92], bwBevelSouth, matPvdFacet,
        [0.95, 0.60], [0.95, 0.66], [0.95, 0.86], [0.95, 0.92]
      );
      mb.addQuad(
        [fwx0, ryBot, rzBot], [fix0, ryInBot, rzInBot], [fix0, ryInTop, rzInTop], [fwx0, ryTop, rzTop],
        [-0.68, -0.46, -0.57], bwBevelLeft, matPvdFacet,
        [0.95, 0.88], [0.95, 0.91], [0.95, 0.96], [0.95, 0.99]
      );
      mb.addQuad(
        [fwx1, ryTop, rzTop], [fix1, ryInTop, rzInTop], [fix1, ryInBot, rzInBot], [fwx1, ryBot, rzBot],
        [0.68, -0.46, -0.57], bwBevelRight, matPvdFacet,
        [0.95, 0.42], [0.95, 0.45], [0.95, 0.50], [0.95, 0.54]
      );
      mb.addQuad(
        [fix1, ryInBot, rzInBot], [fix1, ryInTop, rzInTop], [fix0, ryInTop, rzInTop], [fix0, ryInBot, rzInBot],
        [0.0, -0.62, -0.78], bwFacetS, matPvdCrown,
        [0.26, 0.55], [0.38, 0.55], [0.38, 0.85], [0.26, 0.85]
      );

      var mainIndexCount = mb.getIndexCount();

      /* 3. V11 companion 3D 2x3 Aux Macro Pad Step-Bezel CNC chassis batched in chassisGpu VAO */
      if (includeAuxPad) {
        var AUX_SEGS = 12;
        var auxUnderFootLoop = sampleG2RectLoop(
          AUX_CASE_X_MIN + 0.30, AUX_CASE_Z_MIN + 0.32,
          AUX_CASE_X_MAX - 0.30, AUX_CASE_Z_MAX - 0.40,
          AUX_CASE_CORNER_R - 0.14, AUX_SEGS, 2.28
        );
        var auxUnderBevelLoop = sampleG2RectLoop(
          AUX_CASE_X_MIN + 0.22, AUX_CASE_Z_MIN + 0.24,
          AUX_CASE_X_MAX - 0.22, AUX_CASE_Z_MAX - 0.30,
          AUX_CASE_CORNER_R - 0.11, AUX_SEGS, 2.28
        );
        var auxWaistLowerLip = sampleG2RectLoop(
          AUX_CASE_X_MIN + 0.018, AUX_CASE_Z_MIN + 0.018,
          AUX_CASE_X_MAX - 0.018, AUX_CASE_Z_MAX - 0.030,
          AUX_CASE_CORNER_R - 0.010, AUX_SEGS, 2.28
        );
        var auxWaistGrooveLoop = sampleG2RectLoop(
          AUX_CASE_X_MIN + 0.052, AUX_CASE_Z_MIN + 0.050,
          AUX_CASE_X_MAX - 0.052, AUX_CASE_Z_MAX - 0.064,
          AUX_CASE_CORNER_R - 0.028, AUX_SEGS, 2.28
        );
        var auxWaistUpperLip = sampleG2RectLoop(
          AUX_CASE_X_MIN + 0.008, AUX_CASE_Z_MIN + 0.008,
          AUX_CASE_X_MAX - 0.008, AUX_CASE_Z_MAX - 0.014,
          AUX_CASE_CORNER_R - 0.006, AUX_SEGS, 2.28
        );
        var auxOuterWallHigh = sampleG2RectLoop(
          AUX_CASE_X_MIN, AUX_CASE_Z_MIN,
          AUX_CASE_X_MAX, AUX_CASE_Z_MAX,
          AUX_CASE_CORNER_R, AUX_SEGS, 2.28
        );
        var auxFilletMid1 = sampleG2RectLoop(
          AUX_CASE_X_MIN + 0.014, AUX_CASE_Z_MIN + 0.014,
          AUX_CASE_X_MAX - 0.014, AUX_CASE_Z_MAX - 0.018,
          AUX_CASE_CORNER_R - 0.012, AUX_SEGS, 2.28
        );
        var auxFilletMid2 = sampleG2RectLoop(
          AUX_CASE_X_MIN + 0.036, AUX_CASE_Z_MIN + 0.036,
          AUX_CASE_X_MAX - 0.036, AUX_CASE_Z_MAX - 0.044,
          AUX_CASE_CORNER_R - 0.028, AUX_SEGS, 2.28
        );
        var auxOuterTopLoop = sampleG2RectLoop(
          AUX_CASE_X_MIN + 0.058, AUX_CASE_Z_MIN + 0.058,
          AUX_CASE_X_MAX - 0.058, AUX_CASE_Z_MAX - 0.068,
          AUX_CASE_CORNER_R - 0.046, AUX_SEGS, 2.28
        );

        var auxStepBevelOuterLoop = sampleG2RectLoop(
          AUX_WELL_X_MIN - 0.116, AUX_WELL_Z_MIN - 0.240,
          AUX_WELL_X_MAX + 0.116, AUX_WELL_Z_MAX + 0.180,
          AUX_WELL_CORNER_R + 0.095, AUX_SEGS, 2.22
        );
        var auxStepShelfInnerLoop = sampleG2RectLoop(
          AUX_WELL_X_MIN - 0.082, AUX_WELL_Z_MIN - 0.185,
          AUX_WELL_X_MAX + 0.082, AUX_WELL_Z_MAX + 0.138,
          AUX_WELL_CORNER_R + 0.068, AUX_SEGS, 2.22
        );
        var auxWellOuterLoop = sampleG2RectLoop(
          AUX_WELL_X_MIN - 0.026, AUX_WELL_Z_MIN - 0.026,
          AUX_WELL_X_MAX + 0.026, AUX_WELL_Z_MAX + 0.026,
          AUX_WELL_CORNER_R + 0.022, AUX_SEGS, 2.18
        );
        var auxWellInnerLoop = sampleG2RectLoop(
          AUX_WELL_X_MIN, AUX_WELL_Z_MIN,
          AUX_WELL_X_MAX, AUX_WELL_Z_MAX,
          AUX_WELL_CORNER_R, AUX_SEGS, 2.18
        );

        /* 3A. AUX flat bottom face + center mirror prism weight pocket + 4 corner matte bumper feet */
        var auxBackSlotOuter = sampleG2RectLoop(10.58, 1.42, 11.84, 3.46, 0.16, AUX_SEGS, 2.20);
        var auxBackSlotInner = sampleG2RectLoop(10.61, 1.45, 11.81, 3.43, 0.14, AUX_SEGS, 2.20);
        mb.addPlanarAnnulus(auxUnderFootLoop, CASE_Y_BOT, auxBackSlotOuter, CASE_Y_BOT, colUnder, matAnodized, true);
        mb.addLoopWallStrip(
          auxBackSlotOuter, CASE_Y_BOT,
          auxBackSlotInner, CASE_Y_BOT + 0.022,
          -0.46, shadeRgb(colInner, 0.56), matAnodized, true, 0.36
        );
        mb.addLoopCap(auxBackSlotInner, CASE_Y_BOT + 0.022, shadeRgb(colInner, 0.42), matAnodized, true);

        addMicroStealthFoot(10.36, 0.80, 10.80, 0.98);
        addMicroStealthFoot(11.62, 0.80, 12.06, 0.98);
        addMicroStealthFoot(10.36, 3.88, 10.80, 4.06);
        addMicroStealthFoot(11.62, 3.88, 12.06, 4.06);

        /* 3B. AUX two-stage tapered underbody + 360 deg recessed waistline lightguide (flush height with main board) */
        mb.addSmoothFilletStrip(
          auxUnderFootLoop, CASE_Y_BOT, -0.84, colUnder,
          auxUnderBevelLoop, underBevelY, -0.58, mixRgb(colUnder, waistLipCol, 0.42),
          matUnderSlope, false, 0.24, 0.68
        );
        mb.addSmoothFilletStrip(
          auxUnderBevelLoop, underBevelY, -0.56, mixRgb(colUnder, colSide, 0.55),
          auxWaistLowerLip, waistLowerLipY, -0.44, colSide,
          matUnderSlope, false, 0.28, 0.56
        );
        mb.addSmoothFilletStrip(
          auxWaistLowerLip, waistLowerLipY, 0.66, waistLipCol,
          auxWaistGrooveLoop, waistGrooveBotY, 0.46, colWaist,
          matDiamondChamfer, false, 0.38, 0.54
        );
        mb.addSmoothFilletStrip(
          auxWaistGrooveLoop, waistGrooveBotY, -0.05, colWaist,
          auxWaistGrooveLoop, waistGrooveTopY, 0.05, colWaist,
          matWaistCrystal, false, 0.56, 0.56
        );
        mb.addSmoothFilletStrip(
          auxWaistGrooveLoop, waistGrooveTopY, -0.46, colWaist,
          auxWaistUpperLip, waistUpperLipY, -0.66, waistLipCol,
          matDiamondChamfer, false, 0.54, 0.38
        );

        /* 3C. AUX heavy anodized walls + 45 deg diamond chamfer + dual Step-Bezel top frame + 2x3 matte plate */
        mb.addSmoothFilletStrip(
          auxWaistUpperLip, waistUpperLipY, 0.05, colSide,
          auxOuterWallHigh, wedgeShoulderLowY, 0.12, colSide,
          matAnodized, false, 0.00, 0.00
        );
        mb.addSmoothFilletStrip(
          auxOuterWallHigh, wedgeShoulderLowY, 0.24, mixRgb(colSide, diamondChamferCol, 0.28),
          auxFilletMid1, wedgeShoulderMid1Y, 0.68, diamondChamferCol,
          matDiamondChamfer, false, 0.00, 0.98
        );
        mb.addSmoothFilletStrip(
          auxFilletMid1, wedgeShoulderMid1Y, 0.71, diamondChamferCol,
          auxFilletMid2, wedgeShoulderMid2Y, 0.75, diamondChamferCol,
          matDiamondChamfer, false, 0.99, 0.97
        );
        mb.addSmoothFilletStrip(
          auxFilletMid2, wedgeShoulderMid2Y, 0.86, mixRgb(colBody, diamondChamferCol, 0.34),
          auxOuterTopLoop, CASE_Y_TOP, 0.996, colBody,
          matAnodized, false, 0.34, 0.00
        );

        mb.addPlanarAnnulus(auxOuterTopLoop, CASE_Y_TOP, auxStepBevelOuterLoop, CASE_Y_TOP, colBody, matAnodized, false);
        mb.addSmoothFilletStrip(
          auxStepShelfInnerLoop, CASE_STEP_Y, 0.62, mixRgb(colStep, stepBevelCol, 0.58),
          auxStepBevelOuterLoop, CASE_Y_TOP, 0.74, stepBevelCol,
          matStepChamfer, true, 0.76, 0.84
        );
        mb.addPlanarAnnulus(auxStepShelfInnerLoop, CASE_STEP_Y, auxWellOuterLoop, CASE_STEP_Y, colStep, matAnodized, false);
        mb.addSmoothFilletStrip(
          auxWellInnerLoop, yWellBevelBot, 0.42, mixRgb(colInner, wellBevelCol, 0.45),
          auxWellOuterLoop, CASE_STEP_Y, 0.82, wellBevelCol,
          matWellEdge, true, 0.00, 0.32
        );
        mb.addLoopWallStrip(auxWellInnerLoop, PLATE_Y, auxWellInnerLoop, yWellBevelBot, 0.04, colInner, matAnodized, true, 0.0);
        mb.addLoopCap(auxWellInnerLoop, PLATE_Y, colPlate, matPlate, false);

        /* 3D. AUX top forehead CNC laser-etched badge: AUX-06 (co-orbits with main PRISM-118 // CNC-6063) */
        addLaserEtchedText(
          'AUX-06',
          AUX_CENTER_X + 0.43, 0.535, CASE_Y_TOP + 0.0032,
          0.102, 0.130, 0.046, 0.024,
          laserInkCol, matLaserEtch
        );

        /* 3E. AUX bottom static inlaid mirror PVD prism weight badge (batched into static chassisGpu) */
        var abx0 = 10.62, abx1 = 11.80;
        var abz0 = 1.46, abz1 = 3.42;
        var abBev = 0.09;
        var abix0 = abx0 + abBev, abix1 = abx1 - abBev;
        var abiz0 = abz0 + abBev, abiz1 = abz1 - abBev;
        var abySeat = CASE_Y_BOT + 0.016;
        var abyEdge = CASE_Y_BOT - 0.012;
        var abyApex = CASE_Y_BOT - 0.026;
        var abcx = (abx0 + abx1) * 0.5;
        var abcz0 = 2.02, abcz1 = 2.86;

        mb.addQuad(
          [abx0, abySeat, abz1], [abix0, abyEdge, abiz1], [abix1, abyEdge, abiz1], [abx1, abySeat, abz1],
          [0.0, -0.71, 0.70], bwBevelSouth, matPvdFacet,
          [0.96, 0.05], [0.96, 0.10], [0.96, 0.25], [0.96, 0.30]
        );
        mb.addQuad(
          [abx1, abySeat, abz0], [abix1, abyEdge, abiz0], [abix0, abyEdge, abiz0], [abx0, abySeat, abz0],
          [0.0, -0.71, -0.70], bwBevelNorth, matPvdFacet,
          [0.96, 0.55], [0.96, 0.60], [0.96, 0.75], [0.96, 0.80]
        );
        mb.addQuad(
          [abx0, abySeat, abz0], [abix0, abyEdge, abiz0], [abix0, abyEdge, abiz1], [abx0, abySeat, abz1],
          [-0.70, -0.71, 0.0], bwBevelLeft, matPvdFacet,
          [0.96, 0.80], [0.96, 0.85], [0.96, 0.95], [0.96, 1.00]
        );
        mb.addQuad(
          [abx1, abySeat, abz1], [abix1, abyEdge, abiz1], [abix1, abyEdge, abiz0], [abx1, abySeat, abz0],
          [0.70, -0.71, 0.0], bwBevelRight, matPvdFacet,
          [0.96, 0.30], [0.96, 0.35], [0.96, 0.45], [0.96, 0.50]
        );
        mb.addQuad(
          [abix0, abyEdge, abiz1], [abcx, abyApex, abcz1], [abcx, abyApex, abcz1], [abix1, abyEdge, abiz1],
          [0.0, -0.985, 0.17], bwFacetS, matPvdCrown,
          [0.24, 0.10], [0.58, 0.50], [0.58, 0.50], [0.24, 0.30]
        );
        mb.addQuad(
          [abix1, abyEdge, abiz0], [abcx, abyApex, abcz0], [abcx, abyApex, abcz0], [abix0, abyEdge, abiz0],
          [0.0, -0.985, -0.17], bwFacetN, matPvdCrown,
          [0.24, 0.60], [0.58, 0.50], [0.58, 0.50], [0.24, 0.80]
        );
        mb.addQuad(
          [abix0, abyEdge, abiz0], [abcx, abyApex, abcz0], [abcx, abyApex, abcz1], [abix0, abyEdge, abiz1],
          [-0.17, -0.985, 0.0], bwFacetW, matPvdCrown,
          [0.24, 0.75], [0.58, 0.35], [0.58, 0.65], [0.24, 0.95]
        );
        mb.addQuad(
          [abix1, abyEdge, abiz1], [abcx, abyApex, abcz1], [abcx, abyApex, abcz0], [abix1, abyEdge, abiz0],
          [0.17, -0.985, 0.0], bwFacetE, matPvdCrown,
          [0.24, 0.25], [0.58, 0.65], [0.58, 0.35], [0.24, 0.45]
        );
      }

      var totalIndexCount = mb.getIndexCount();
      var builtChassis = mb.build({
        mainIndexCount: mainIndexCount,
        auxIndexCount: totalIndexCount - mainIndexCount,
      });
      if (_cachedChassisMeshMap.size >= 8) {
        var firstChKey = _cachedChassisMeshMap.keys().next().value;
        _cachedChassisMeshMap.delete(firstChKey);
      }
      _cachedChassisMeshMap.set(chCacheKey, builtChassis);
      return builtChassis;
    }
    return {
      buildChassisMesh: buildChassisMesh,
      clearChassisMeshCache: function () { _cachedChassisMeshMap.clear(); },
    };
  }
  return { createChassisMeshBuilder: createChassisMeshBuilder };
});
