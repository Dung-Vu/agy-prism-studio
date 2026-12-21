// 2x HiDPI legend atlas & OLED deck canvas texture builders for Ch8 3D keyboard
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && typeof module.exports === 'object') module.exports = api;
  if (root && typeof root === 'object') root.__agPeriodicKeyboard3DTextures = api;
  if (typeof globalThis === 'object' && globalThis) globalThis.__agPeriodicKeyboard3DTextures = api;
  if (typeof window === 'object' && window) window.__agPeriodicKeyboard3DTextures = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';
  function createTextureBuilders(d) {
    var moduleRoot = d.moduleRoot, TWO_PI = d.TWO_PI;
    var resolveGrainPackage = d.resolveGrainPackage, getCompiledNoveltyPath2Ds = d.getCompiledNoveltyPath2Ds;
    var AUX_SLOT_COUNT = d.AUX_SLOT_COUNT, DEFAULT_AUX_MODELS = d.DEFAULT_AUX_MODELS;
    var DECK_X_MIN = d.DECK_X_MIN, DECK_X_MAX = d.DECK_X_MAX, DECK_Z_MIN = d.DECK_Z_MIN, DECK_Z_MAX = d.DECK_Z_MAX;
    var OLED_DESIGN_WIDTH = d.OLED_DESIGN_WIDTH, OLED_DESIGN_HEIGHT = d.OLED_DESIGN_HEIGHT, OLED_WIDTH = d.OLED_WIDTH, OLED_HEIGHT = d.OLED_HEIGHT;
    var formatElectronConfiguration = d.formatElectronConfiguration, clamp = d.clamp, hexToRgb01 = d.hexToRgb01, rgb01ToCss = d.rgb01ToCss, shadeRgb = d.shadeRgb, mixRgb = d.mixRgb;
    var clearChassisMeshCache = d.clearChassisMeshCache;
    var ATLAS_COLS = 10;
    var ATLAS_ROWS = 9;
    /* 1024x1024 physical legend atlas (102x102 px/key ~2.7x supersampled, logical 2048 coords; -75% upload/mipmap cost) */
    var ATLAS_DESIGN_SIZE = 2048;
    var ATLAS_SIZE = 1024;
    var ATLAS_SCALE = ATLAS_SIZE / ATLAS_DESIGN_SIZE;

    function createOffscreenCanvas(doc, w, h) {
      if (doc && typeof doc.createElement === 'function') {
        try {
          var c = doc.createElement('canvas');
          if (c && typeof c.getContext === 'function') {
            c.width = w;
            c.height = h;
            var ctx = c.getContext('2d');
            if (ctx) return { canvas: c, ctx: ctx };
          }
        } catch (_e) {
          /* Silent fallback in Node VM sandbox without real Canvas */
        }
      }
      return null;
    }
    function drawFallbackNoveltyGlyph(ctx, z, cx, cy, r) {
      ctx.save();
      ctx.translate(cx, cy);
      /* R+G dual channel (#FFFF00) tags top-right element accent glyph cleanly separated from primary legend (#FF0000) */
      ctx.strokeStyle = '#FFFF00';
      ctx.fillStyle = '#FFFF00';
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (z === 1) {
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.78, 0, TWO_PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.24, 0, TWO_PI);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(r * 0.55, -r * 0.55, r * 0.19, 0, TWO_PI);
        ctx.fill();
      } else if (z === 2) {
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.78, 0, TWO_PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.24, 0, TWO_PI);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(r * 0.56, -r * 0.56, r * 0.18, 0, TWO_PI);
        ctx.arc(-r * 0.56, r * 0.56, r * 0.18, 0, TWO_PI);
        ctx.fill();
      } else if (z === 6) {
        ctx.beginPath();
        for (var k = 0; k < 6; k++) {
          var a = (k / 6) * TWO_PI - Math.PI * 0.5;
          var px = Math.cos(a) * r * 0.84;
          var py = Math.sin(a) * r * 0.84;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.26, 0, TWO_PI);
        ctx.fill();
      } else if (z === 10) {
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.82, 0, TWO_PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.42, 0, TWO_PI);
        ctx.stroke();
      } else if (z === 18) {
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.90);
        ctx.lineTo(r * 0.82, 0);
        ctx.lineTo(0, r * 0.90);
        ctx.lineTo(-r * 0.82, 0);
        ctx.closePath();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.24, 0, TWO_PI);
        ctx.fill();
      }
      ctx.restore();
    }

    var _legendAtlasCache = new Map();
    var MAX_LEGEND_ATLAS_CACHE = 4;

    function computeLegendAtlasCacheKey(slots, noveltyMap, themeKey) {
      var sLen = Array.isArray(slots) ? Math.min(slots.length, 90) : 0;
      var slotParts = [String(sLen)];
      for (var i = 0; i < sLen; i++) {
        var sl = slots[i];
        slotParts.push((sl && sl.z !== undefined ? sl.z : '') + ':' + (sl && sl.symbol ? sl.symbol : ''));
      }
      var novParts = [];
      if (noveltyMap) {
        var novKeys = ['1', '2', '6', '10', '18'];
        for (var ni = 0; ni < novKeys.length; ni++) {
          var nk = novKeys[ni];
          var ne = noveltyMap[nk];
          novParts.push(ne && Array.isArray(ne.paths) ? String(ne.paths.length) : '0');
        }
      }
      return (themeKey ? String(themeKey) : 'shared') + '|' + novParts.join(',') + '|' + slotParts.join(',');
    }

    function computeAuxListSigQuick(auxList) {
      var list = Array.isArray(auxList) ? auxList : DEFAULT_AUX_MODELS;
      var parts = [];
      for (var k = 0; k < AUX_SLOT_COUNT; k++) {
        var s = list[k] || DEFAULT_AUX_MODELS[k];
        parts.push(
          (s ? s.id : '') + ':' + (s ? s.shortLabel : '') + ':' + (s ? s.subLabel : '') + ':' + (s ? s.badgeCode : '') + ':' + (s && s.available ? 1 : 0)
        );
      }
      return parts.join('|');
    }

    function evictLegendAtlasCache(targetDoc) {
      var evicted = 0;
      _legendAtlasCache.forEach(function (entry, key) {
        if (targetDoc && entry && entry.doc !== targetDoc) return;
        evicted++;
        if (entry && entry.surf && entry.surf.canvas) {
          try {
            entry.surf.canvas.width = 0;
            entry.surf.canvas.height = 0;
          } catch (_evErr) {}
          entry.surf.ctx = null;
          entry.surf.canvas = null;
        }
        _legendAtlasCache.delete(key);
      });
      if (!targetDoc) {
        clearChassisMeshCache();
      }
      return evicted;
    }
    function renderLegendAtlasCanvas(doc, slots, grainAssets, optAuxModels, optThemeKey) {
      var pkg = resolveGrainPackage(moduleRoot);
      var noveltyMap = (grainAssets && grainAssets.noveltyIcons) || (pkg && pkg.NOVELTY_ICONS) || null;
      var cacheKey = computeLegendAtlasCacheKey(slots, noveltyMap, optThemeKey);
      var targetAuxList = Array.isArray(optAuxModels) ? optAuxModels : DEFAULT_AUX_MODELS;
      var targetAuxSig = computeAuxListSigQuick(targetAuxList);

      var cached = _legendAtlasCache.get(cacheKey);
      if (
        cached &&
        cached.doc === doc &&
        cached.surf &&
        cached.surf.canvas &&
        cached.surf.ctx &&
        cached.surf.canvas.width === ATLAS_SIZE &&
        cached.surf.canvas.height === ATLAS_SIZE
      ) {
        _legendAtlasCache.delete(cacheKey);
        _legendAtlasCache.set(cacheKey, cached);
        if (cached.auxSig !== targetAuxSig) {
          renderAuxAtlasCellsToContext(cached.surf.ctx, targetAuxList, false);
          cached.auxSig = targetAuxSig;
        }
        return cached.surf;
      }

      var surf = createOffscreenCanvas(doc, ATLAS_SIZE, ATLAS_SIZE);
      if (!surf) return null;
      var ctx = surf.ctx;
      var cellW = ATLAS_DESIGN_SIZE / ATLAS_COLS;
      var cellH = (ATLAS_DESIGN_SIZE * 0.90) / ATLAS_ROWS;
      var hasPath2D = typeof Path2D === 'function';

      ctx.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
      ctx.save();
      if (ATLAS_SCALE !== 1) {
        ctx.scale(ATLAS_SCALE, ATLAS_SCALE);
      }
      var sansStack = '"Inter", "SF Pro Display", "Helvetica Neue", "Segoe UI", system-ui, sans-serif';

      var stealthDraws = [];
      var curFont = '';

      for (var i = 0; i < slots.length && i < 90; i++) {
        var slot = slots[i];
        var col = i % ATLAS_COLS;
        var row = Math.floor(i / ATLAS_COLS);
        var x0 = col * cellW;
        var y0 = row * cellH;
        var zNum = Number(slot.z) || 0;
        var isCoreHero = zNum === 1 || zNum === 2 || zNum === 6 || zNum === 10 || zNum === 18;
        var numStr = String(slot.numLabel !== undefined && slot.numLabel !== '' ? slot.numLabel : slot.z || '').trim();
        var isRange = numStr.length > 3;
        var sym = String(slot.symbol || '');

        if (isCoreHero) {
          /* Hero key: top-left 600 SemiBold number + centered 700 Bold symbol (#FF0000) + top-right NOVELTY_ICONS badge (#FFFF00) */
          var heroNumPx = isRange ? 27 : numStr.length === 3 ? 32 : 37;
          ctx.fillStyle = '#FF0000';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          var heroNumFont = '600 ' + heroNumPx + 'px ' + sansStack;
          if (curFont !== heroNumFont) { ctx.font = heroNumFont; curFont = heroNumFont; }
          ctx.fillText(numStr, x0 + 25, y0 + 20);

          var heroSymPx = sym.length >= 3 ? 64 : sym.length === 2 ? 88 : 96;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          var heroSymFont = '700 ' + heroSymPx + 'px ' + sansStack;
          if (curFont !== heroSymFont) { ctx.font = heroSymFont; curFont = heroSymFont; }
          ctx.fillText(sym, x0 + cellW * 0.50, y0 + cellH * 0.62);

          var noveltyEntry = noveltyMap ? (noveltyMap[zNum] || noveltyMap[String(zNum)]) : null;
          if (noveltyEntry && Array.isArray(noveltyEntry.paths) && noveltyEntry.paths.length > 0 && hasPath2D) {
            var iconBox = 40;
            var iconX = x0 + cellW - 22 - iconBox;
            var iconY = y0 + 17;
            var vb = Number(noveltyEntry.viewBox) || 2048;
            var sc = iconBox / vb;
            try {
              var compiledNovelty = getCompiledNoveltyPath2Ds(String(zNum), noveltyEntry.paths) || [];
              if (compiledNovelty.length > 0) {
                ctx.save();
                ctx.translate(iconX, iconY);
                ctx.scale(sc, sc);
                ctx.fillStyle = '#FFFF00';
                ctx.strokeStyle = '#FFFF00';
                ctx.lineWidth = vb * 0.005;
                ctx.lineJoin = 'round';
                ctx.lineCap = 'round';
                for (var ci0 = 0; ci0 < compiledNovelty.length; ci0++) {
                  ctx.fill(compiledNovelty[ci0]);
                  ctx.stroke(compiledNovelty[ci0]);
                }
                ctx.restore();
              }
            } catch (_novErr) {
              drawFallbackNoveltyGlyph(ctx, zNum, x0 + cellW - 40, y0 + 36, 17);
            }
          } else {
            drawFallbackNoveltyGlyph(ctx, zNum, x0 + cellW - 40, y0 + 36, 17);
          }
        } else {
          /* Batch 86 subtle blank keys to minimize Canvas state switches */
          var stealthNumPx = isRange ? 21 : numStr.length === 3 ? 25 : 29;
          var stealthSymPx = sym.length >= 3 ? 51 : sym.length === 2 ? 70 : 76;
          stealthDraws.push({
            numStr: numStr,
            sym: sym,
            nx: x0 + 28,
            ny: y0 + 24,
            sx: x0 + cellW * 0.50,
            sy: y0 + cellH * 0.61,
            numFont: '500 ' + stealthNumPx + 'px ' + sansStack,
            symFont: '500 ' + stealthSymPx + 'px ' + sansStack,
          });
        }
      }

      if (stealthDraws.length > 0) {
        ctx.save();
        for (var pass = 0; pass < 2; pass++) {
          if (pass === 0) {
            ctx.fillStyle = 'rgba(255, 0, 0, 0.22)';
          } else {
            ctx.globalCompositeOperation = 'lighter';
            ctx.fillStyle = '#0000FF';
          }
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          for (var si1 = 0; si1 < stealthDraws.length; si1++) {
            var sd1 = stealthDraws[si1];
            if (curFont !== sd1.numFont) { ctx.font = sd1.numFont; curFont = sd1.numFont; }
            ctx.fillText(sd1.numStr, sd1.nx, sd1.ny);
          }
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (var si2 = 0; si2 < stealthDraws.length; si2++) {
            var sd2 = stealthDraws[si2];
            if (curFont !== sd2.symFont) { ctx.font = sd2.symFont; curFont = sd2.symFont; }
            ctx.fillText(sd2.sym, sd2.sx, sd2.sy);
          }
        }
        ctx.restore();
      }

      ctx.restore();

      /* Synchronously bake 6 AUX key legends & prism glyphs into spare row 9 (phys y in [922, 1024], v in [0.9004, 1.0]) */
      renderAuxAtlasCellsToContext(ctx, targetAuxList, false);

      surf.sharedCached = true;
      if (_legendAtlasCache.size >= MAX_LEGEND_ATLAS_CACHE) {
        var oldAtlasKey = _legendAtlasCache.keys().next().value;
        var oldAtlasEnt = _legendAtlasCache.get(oldAtlasKey);
        if (oldAtlasEnt && oldAtlasEnt.surf && oldAtlasEnt.surf.canvas) {
          try {
            oldAtlasEnt.surf.canvas.width = 0;
            oldAtlasEnt.surf.canvas.height = 0;
          } catch (_oldAtlasErr) {}
          oldAtlasEnt.surf.ctx = null;
          oldAtlasEnt.surf.canvas = null;
        }
        _legendAtlasCache.delete(oldAtlasKey);
      }
      _legendAtlasCache.set(cacheKey, {
        doc: doc,
        surf: surf,
        auxSig: targetAuxSig,
      });

      return surf;
    }

    var AUX_ATLAS_DESIGN_Y0 = 1844;
    var AUX_ATLAS_DESIGN_H = ATLAS_DESIGN_SIZE - AUX_ATLAS_DESIGN_Y0; /* 204 logical px */
    var AUX_ATLAS_Y0 = Math.round(AUX_ATLAS_DESIGN_Y0 * ATLAS_SCALE); /* 922 physical px */
    var AUX_ATLAS_H = ATLAS_SIZE - AUX_ATLAS_Y0; /* 102 physical px */
    function renderAuxAtlasCellsToContext(ctx, auxList, localStripFlag) {
      if (!ctx) return;
      var cellW = ATLAS_DESIGN_SIZE / ATLAS_COLS;
      var cellH = AUX_ATLAS_DESIGN_H;
      var yBase = localStripFlag ? 0 : AUX_ATLAS_DESIGN_Y0;
      var physYBase = localStripFlag ? 0 : AUX_ATLAS_Y0;
      var sansStack = '"Inter", "SF Pro Display", "Helvetica Neue", "Segoe UI", system-ui, sans-serif';

      ctx.clearRect(0, physYBase, ATLAS_SIZE, AUX_ATLAS_H);
      ctx.save();
      if (ATLAS_SCALE !== 1) {
        ctx.scale(ATLAS_SCALE, ATLAS_SCALE);
      }

      var list = Array.isArray(auxList) ? auxList : DEFAULT_AUX_MODELS;
      for (var k = 0; k < AUX_SLOT_COUNT; k++) {
        var slot = list[k] || DEFAULT_AUX_MODELS[k];
        var x0 = k * cellW;
        var y0 = yBase;
        var isAvail = Boolean(slot && slot.available);
        var shortLbl = String((slot && slot.shortLabel) || '').trim();
        var hasModelGlyph = Boolean(
          shortLbl &&
          shortLbl !== '—' &&
          !/^blind(?:-\d+)?$/i.test(String((slot && slot.id) || ''))
        );

        if (isAvail || hasModelGlyph) {
          /* V13.1 clean industrial typography: crisp SemiBold with generous tracking for sharp mipmaps on ORCH/Flash/Opus/Sonnet/GPT */
          ctx.save();
          ctx.fillStyle = '#FF0000';
          var rawMainTxt = shortLbl || 'Aux';
          var mainTxt = (k === 0 && /^orch$/i.test(rawMainTxt)) ? 'ORCH' : rawMainTxt;
          var isAllCaps = mainTxt === mainTxt.toUpperCase() && /[A-Z]/.test(mainTxt);
          var auxWeight = isAllCaps ? '700 ' : '600 ';
          var mainPx = mainTxt.length <= 3
            ? 64
            : mainTxt.length <= 4
              ? (isAllCaps ? 50 : 54)
              : mainTxt.length <= 5
                ? 48
                : 43;
          var maxLabelW = cellW - 22;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          if ('letterSpacing' in ctx) {
            ctx.letterSpacing = mainTxt.length >= 5 ? '1.6px' : '2.2px';
          }
          ctx.font = auxWeight + mainPx + 'px ' + sansStack;
          var measuredW = ctx.measureText(mainTxt).width;
          if (measuredW > maxLabelW && measuredW > 1) {
            mainPx = Math.max(28, Math.floor(mainPx * (maxLabelW / measuredW)));
            ctx.font = auxWeight + mainPx + 'px ' + sansStack;
          }
          ctx.fillText(truncateText(ctx, mainTxt, maxLabelW + 6), x0 + cellW * 0.50, y0 + cellH * 0.60);
          ctx.restore();
        } else {
          /* Empty slot available: false -> dark etched metal blank (R=0.22 + B=1.0 micro-etched diamond) */
          ctx.save();
          var cxB = x0 + cellW * 0.50;
          var cyB = y0 + cellH * 0.54;
          var rB = 18;
          ctx.strokeStyle = 'rgba(255, 0, 0, 0.24)';
          ctx.lineWidth = 3.4;
          ctx.beginPath();
          ctx.moveTo(cxB, cyB - rB);
          ctx.lineTo(cxB + rB, cyB);
          ctx.lineTo(cxB, cyB + rB);
          ctx.lineTo(cxB - rB, cyB);
          ctx.closePath();
          ctx.stroke();

          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = '#0000FF';
          ctx.lineWidth = 3.4;
          ctx.beginPath();
          ctx.moveTo(cxB, cyB - rB);
          ctx.lineTo(cxB + rB, cyB);
          ctx.lineTo(cxB, cyB + rB);
          ctx.lineTo(cxB - rB, cyB);
          ctx.closePath();
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.restore();
    }

    function drawRoundRectPath(ctx, x, y, w, h, r) {
      var rr = Math.min(r, w * 0.5, h * 0.5);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }

    function truncateText(ctx, text, maxW) {
      var str = String(text || '');
      if (!str || ctx.measureText(str).width <= maxW) return str;
      var lo = 0, hi = str.length;
      while (lo < hi) {
        var mid = Math.ceil((lo + hi) * 0.5);
        if (ctx.measureText(str.slice(0, mid) + '…').width <= maxW) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      return str.slice(0, Math.max(1, lo)) + '…';
    }
    function computeScreenEffortCapsules(deckInfo, effortPressArr, effortHoverArr) {
      var info = deckInfo;
      var levels = info && info.isAvailable !== false && Array.isArray(info.levels) ? info.levels : [];
      if (!levels.length) return { track: null, items: [] };

      var n = Math.min(levels.length, 6);
      var trackX = 560;
      var trackW = 960;
      var trackH = 106;
      var trackY = 294;
      var trackPad = 8;
      var pillGap = 10;
      var pillH = trackH - trackPad * 2;
      var pillW = Math.floor((trackW - trackPad * 2 - pillGap * (n - 1)) / n);

      var items = [];
      var spanX = DECK_X_MAX - DECK_X_MIN;
      var spanZ = DECK_Z_MAX - DECK_Z_MIN;

      for (var i = 0; i < n; i++) {
        var lv = levels[i];
        var px = trackX + trackPad + i * (pillW + pillGap);
        var py = trackY + trackPad;
        var u0 = clamp((px - 3) / OLED_DESIGN_WIDTH, 0, 1);
        var u1 = clamp((px + pillW + 3) / OLED_DESIGN_WIDTH, 0, 1);
        var v0 = clamp((py - 4) / OLED_DESIGN_HEIGHT, 0, 1);
        var v1 = clamp((py + pillH + 4) / OLED_DESIGN_HEIGHT, 0, 1);
        var effStr = String(lv.effort || '');
        var isHov = Boolean(info && info.hoveredEffort === effStr);
        var isPrs = Boolean(info && info.pressedEffort === effStr);
        items.push({
          index: i,
          effort: effStr,
          label: String(lv.label || lv.effort || ''),
          active: Boolean(lv.active),
          px: px,
          py: py,
          pw: pillW,
          ph: pillH,
          u0: u0,
          v0: v0,
          u1: u1,
          v1: v1,
          x0: DECK_X_MIN + u0 * spanX,
          x1: DECK_X_MIN + u1 * spanX,
          z0: DECK_Z_MIN + v0 * spanZ,
          z1: DECK_Z_MIN + v1 * spanZ,
          press: Math.max(isPrs ? 1.0 : 0.0, effortPressArr ? effortPressArr[i] || 0 : 0),
          hover: Math.max(isHov ? 1.0 : 0.0, effortHoverArr ? effortHoverArr[i] || 0 : 0),
        });
      }

      return {
        track: { x: trackX, y: trackY, w: trackW, h: trackH },
        items: items,
      };
    }
    function renderOledDeckCanvas(surf, deckInfo, palette, accentHex, isMono, _grainAssets, capsuleLayout) {
      if (!surf) return;
      var ctx = surf.ctx;
      var physW = surf.canvas.width || OLED_WIDTH;
      var physH = surf.canvas.height || OLED_HEIGHT;
      var W = OLED_DESIGN_WIDTH;
      var H = OLED_DESIGN_HEIGHT;
      ctx.save();
      if (physW !== W || physH !== H) {
        ctx.scale(physW / W, physH / H);
      }
      var isLight = Boolean(palette && palette.isLight);
      var isAlabaster = palette && palette.id === 'alabaster-light';
      var isWarmDark = palette && palette.id === 'warm-dark';
      var sansStack = '"Inter", "SF Pro Display", "Helvetica Neue", "Segoe UI", system-ui, sans-serif';
      var monoStack = '"JetBrains Mono", "SF Mono", "Cascadia Code", Consolas, monospace';

      var info = deckInfo || {
        z: 6,
        numLabel: '6',
        groupCode: 'G14',
        symbol: 'C',
        mass: '12.011',
        title: 'Gemini 4 Carbon',
        subtitle: 'Balanced flagship element model',
        chemLabel: '6 C · Carbon',
        sessionBanner: null,
        isAvailable: true,
        unreleasedText: 'Unreleased · Locked Stealth Keycap',
        effortTitle: 'Thinking Level',
        levels: [],
      };

      var bgHex = isLight
        ? (isAlabaster ? '#F8F6F2' : '#F4F8FD')
        : (isWarmDark ? '#060505' : '#04060B');
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = bgHex;
      ctx.fillRect(0, 0, W, H);

      var accentRgb = hexToRgb01(accentHex);
      if (isMono) {
        accentRgb = isLight ? [0.20, 0.24, 0.32] : [0.84, 0.87, 0.92];
      }
      var brightAccent = isLight ? shadeRgb(accentRgb, 0.88, 0.0) : shadeRgb(accentRgb, 1.20, 0.10);

      /* Dark/light fluid mist halo for pure 2D fallback without external module */
      if (info.isAvailable) {
        var mist = ctx.createRadialGradient(256, 240, 16, 280, 240, 380);
        mist.addColorStop(0, rgb01ToCss(accentRgb, isLight ? 0.12 : 0.16));
        mist.addColorStop(1, rgb01ToCss(accentRgb, 0.0));
        ctx.fillStyle = mist;
        ctx.fillRect(0, 0, 720, H);
      }

      var fgPrimary = isLight ? '#0F172A' : '#F8FAFC';
      var fgSub = isLight ? '#334155' : '#94A3B8';
      var fgMuted = isLight ? '#64748B' : '#64748B';

      /* 1. Left golden-ratio focus (cx = 246, cy = 244): spacious sculptural element emblem */
      var rawNum = String(info.numLabel !== undefined && info.numLabel !== '' ? info.numLabel : info.z || '6').trim();
      var padNum = rawNum.length === 1 ? '0' + rawNum : rawNum;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '600 20px ' + monoStack;
      ctx.fillStyle = info.isAvailable ? rgb01ToCss(brightAccent, 0.86) : fgMuted;
      ctx.fillText(padNum, 152, 132);

      var symStr = String(info.symbol || 'C');
      var symPx = symStr.length >= 3 ? 92 : symStr.length === 2 ? 122 : 146;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 ' + symPx + 'px ' + sansStack;
      ctx.fillStyle = isLight ? fgPrimary : 'rgba(248, 250, 252, 0.94)';
      ctx.fillText(symStr, 246, 250);

      /* 2. Right section (x: 556..1504): editorial headline and electron configuration eyebrow */
      var mainX = 556;
      var rightEdge = 1504;
      var contentMaxW = rightEdge - mainX;

      var rawMass = String(info.mass || '12.011').trim();
      var massStr = /u$/i.test(rawMass) ? rawMass : rawMass + ' u';
      var eConfig = formatElectronConfiguration(info.z, info.numLabel);
      var opticPrefix = isLight ? 'DAYLIGHT PRISM' : 'NIGHT OPTICS';
      var eyebrow = opticPrefix + ' · #' + padNum + ' ' + String(info.chemLabel || symStr).toUpperCase() + ' · ' + massStr + ' · ' + eConfig;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '600 18px ' + monoStack;
      ctx.fillStyle = info.isAvailable ? fgMuted : fgMuted;
      ctx.fillText(truncateText(ctx, eyebrow, info.sessionBanner ? contentMaxW - 320 : contentMaxW), mainX, 64);

      if (info.sessionBanner) {
        ctx.font = '600 18px ' + sansStack;
        var bannerStr = truncateText(ctx, info.sessionBanner, 280);
        var bPillW = Math.min(308, ctx.measureText(bannerStr).width + 30);
        var bPillX = rightEdge - bPillW;
        drawRoundRectPath(ctx, bPillX, 46, bPillW, 36, 12);
        ctx.fillStyle = isLight ? 'rgba(217, 119, 6, 0.12)' : 'rgba(234, 168, 58, 0.15)';
        ctx.fill();
        ctx.fillStyle = isLight ? '#B45309' : '#FDE098';
        ctx.textAlign = 'center';
        ctx.fillText(bannerStr, bPillX + bPillW * 0.5, 64);
      }

      var mainTitle = String(info.title || info.symbol || '');
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = fgPrimary;
      ctx.font = '700 ' + (mainTitle.length > 26 ? '50px ' : '62px ') + sansStack;
      ctx.fillText(truncateText(ctx, mainTitle, contentMaxW), mainX, 102);

      var subText = info.isAvailable
        ? String(info.subtitle || '')
        : String(info.unreleasedText || info.subtitle || '');
      ctx.fillStyle = fgSub;
      ctx.font = '500 24px ' + sansStack;
      ctx.fillText(truncateText(ctx, subText, contentMaxW), mainX, 188);

      /* 3. Recessed frosted quartz track + raised optical glass slider (x: 556..1504, y: 296..388) */
      var caps = capsuleLayout || computeScreenEffortCapsules(info, null, null);
      if (caps.track && caps.items.length > 0) {
        var trX = 556, trY = 296, trW = 948, trH = 92, trR = 20;
        drawRoundRectPath(ctx, trX, trY, trW, trH, trR);
        ctx.fillStyle = '#0C1018';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
        ctx.stroke();

        for (var ci = 0; ci < caps.items.length; ci++) {
          var item = caps.items[ci];
          var shrink = clamp(item.press, 0, 1) * 2.5;
          var bx = item.px + shrink;
          var by = trY + 6 + shrink * 0.6;
          var bw = item.pw - shrink * 2.0;
          var bh = trH - 12 - shrink * 1.2;
          var cxPill = bx + bw * 0.5;
          var cyPill = by + bh * 0.5;

          if (item.active) {
            var blockRgb = mixRgb([0.102, 0.125, 0.173], accentRgb, 0.20);
            drawRoundRectPath(ctx, bx, by, bw, bh, 15);
            ctx.fillStyle = rgb01ToCss(blockRgb, 0.95);
            ctx.fill();
            ctx.lineWidth = 1.2;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
            ctx.stroke();

            ctx.font = '600 24px ' + sansStack;
            ctx.fillStyle = rgb01ToCss(brightAccent, 1.0);
            ctx.beginPath();
            ctx.arc(cxPill - ctx.measureText(item.label).width * 0.5 - 14, cyPill + 1, 3.8, 0, TWO_PI);
            ctx.fill();

            ctx.fillStyle = '#F8FAFC';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(item.label, cxPill + 4, cyPill + 1);
          } else {
            ctx.fillStyle = item.hover > 0.2 ? fgPrimary : fgMuted;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = '500 24px ' + sansStack;
            ctx.fillText(item.label, cxPill, cyPill + 1);
          }
        }
      } else {
        drawRoundRectPath(ctx, mainX, 296, contentMaxW, 92, 20);
        ctx.fillStyle = 'rgba(12, 16, 24, 0.82)';
        ctx.fill();
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
        ctx.stroke();

        var effTitleStr = String(info.effortTitle || 'Thinking Level');
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = '500 22px ' + sansStack;
        ctx.fillStyle = fgMuted;
        ctx.fillText(
          info.isAvailable
            ? effTitleStr + ' · Direct Profile'
            : effTitleStr + ' · Locked Stealth Keycap',
          mainX + 32,
          342
        );
      }
      ctx.restore();
    }
    return {
      ATLAS_COLS: ATLAS_COLS,
      ATLAS_ROWS: ATLAS_ROWS,
      ATLAS_SIZE: ATLAS_SIZE,
      AUX_ATLAS_Y0: AUX_ATLAS_Y0,
      AUX_ATLAS_H: AUX_ATLAS_H,
      createOffscreenCanvas: createOffscreenCanvas,
      computeAuxListSigQuick: computeAuxListSigQuick,
      evictLegendAtlasCache: evictLegendAtlasCache,
      renderLegendAtlasCanvas: renderLegendAtlasCanvas,
      renderAuxAtlasCellsToContext: renderAuxAtlasCellsToContext,
      computeScreenEffortCapsules: computeScreenEffortCapsules,
      renderOledDeckCanvas: renderOledDeckCanvas,
    };
  }
  return { createTextureBuilders: createTextureBuilders };
});
