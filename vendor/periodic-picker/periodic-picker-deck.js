// Pure geometry/orbit/formatting helpers & OLED/Bento deck payload builder for Ch8 3D Periodic Picker
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && typeof module.exports === 'object') module.exports = api;
  if (root && typeof root === 'object') root.__agPeriodicPickerDeck = api;
  if (typeof globalThis === 'object' && globalThis) globalThis.__agPeriodicPickerDeck = api;
  if (typeof window === 'object' && window) window.__agPeriodicPickerDeck = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';
  var ORBIT_FLING_WINDOW_MS = 50, ORBIT_MAX_VEL_RAD = 6.2, ORBIT_PITCH_RAD_PER_PX = 0.0046, ORBIT_YAW_RAD_PER_PX = 0.0046;
    function isNodeConnectedToDoc(docRef, node) {
      if (!node || typeof node !== 'object') return false;
      if (node.isConnected === false) return false;
      if (node.parentNode) {
        var cur = node;
        var guard = 0;
        while (cur && guard < 64) {
          if (cur.isConnected === false) return false;
          if (docRef && (cur === docRef || cur === docRef.body || cur === docRef.documentElement)) {
            return true;
          }
          cur = cur.parentNode;
          guard += 1;
        }
        return false;
      }
      if (node.isConnected === true) return true;
      return Boolean(docRef && (node === docRef || node === docRef.body || node === docRef.documentElement));
    }

    function smoothRimWeight(distPx, maxDistPx) {
      if (distPx <= 0) return 1;
      if (distPx >= maxDistPx) return 0;
      var u = 1 - distPx / maxDistPx;
      return u * u * (3 - 2 * u);
    }

    function attachCompareDeltas(rows, baseBench) {
      if (!Array.isArray(rows)) return [];
      var baseVals = baseBench && Array.isArray(baseBench.rawValues) ? baseBench.rawValues : null;
      var baseRows = baseBench && Array.isArray(baseBench.rows) ? baseBench.rows : null;
      var out = [];
      for (var i = 0; i < rows.length; i += 1) {
        var r = rows[i];
        var deltaText = '';
        var deltaDir = '';
        var sameMetric = !baseRows || !baseRows[i] || baseRows[i].label === r.label;
        if (sameMetric && baseVals && typeof r.raw === 'number' && typeof baseVals[i] === 'number') {
          var diff = r.raw - baseVals[i];
          if (Math.abs(diff) >= 0.05) {
            deltaDir = diff > 0 ? 'up' : 'down';
            var sign = diff > 0 ? '+' : '';
            deltaText = r.unit === 'pct' ? sign + diff.toFixed(1) + '%' : sign + Math.round(diff);
          }
        }
        out.push({
          label: r.label,
          valText: r.valText,
          fillPct: r.fillPct,
          deltaText: deltaText,
          deltaDir: deltaDir,
        });
      }
      return out;
    }
    function formatAntigravTierNote(activeEffortCode, isAvailable, isAuxSingle, langOrZh, isOrchActive, getPpI18nPackFn) {
      var pk = getPpI18nPackFn(langOrZh);
      if (isOrchActive && isAvailable) return pk.tierOrch;
      if (!isAvailable) return pk.tierLocked;
      if (isAuxSingle) return pk.tierAuxSingle;
      var code = String(activeEffortCode || 'high').toLowerCase();
      if (code.indexOf('xhigh') === 0 || code === 'max') return pk.tierXHigh;
      if (code.indexOf('high') === 0) return pk.tierHigh;
      if (code.indexOf('med') === 0) return pk.tierMed;
      return pk.tierLow;
    }

    function formatSwitchSpecText(effortCode, switchName, isAvailable, isAuxSingle) {
      if (!isAvailable) return '0.00U · Matte PBT Standby';
      var sw = switchName || 'Crystal Prism';
      if (isAuxSingle) return 'Adaptive · 0.76U ' + sw;
      var code = String(effortCode || 'high').toLowerCase();
      if (code.indexOf('xhigh') === 0 || code === 'max') return 'XHigh · 1.06U ' + sw;
      if (code.indexOf('high') === 0) return 'High · 0.88U ' + sw;
      if (code.indexOf('med') === 0) return 'Med · 0.64U ' + sw;
      return 'Low · 0.40U ' + sw;
    }

    function resolveEffortLitDots(effortCode, isAvailable) {
      if (!isAvailable) return 0;
      var code = String(effortCode || 'high').toLowerCase();
      if (code.indexOf('xhigh') === 0 || code === 'max') return 4;
      if (code.indexOf('high') === 0) return 3;
      if (code.indexOf('med') === 0) return 2;
      return 1;
    }

    function resolveEffortShortBadge(effortCode) {
      var code = String(effortCode || 'high').toLowerCase();
      if (code.indexOf('xhigh') === 0 || code === 'max') return 'XHigh';
      if (code.indexOf('high') === 0) return 'High';
      if (code.indexOf('med') === 0) return 'Med';
      if (code === 'low' || code === 'minimal') return 'Low';
      return 'High';
    }

    function fallbackKeyRect(slot, stageW, stageH) {
      var padX = stageW * 0.055;
      var padTop = stageH * 0.14;
      var cellW = ((stageW - padX * 2) * 0.84) / 18;
      var cellH = (stageH * 0.78) / 7;
      return {
        left: padX + (slot.col - 1) * cellW + 1,
        top: padTop + (slot.row - 1) * cellH + 1,
        width: Math.max(12, cellW - 2),
        height: Math.max(12, cellH - 2),
      };
    }

    function fallbackAuxKeyRect(auxIdx, stageW, stageH) {
      var col = auxIdx % 2;
      var row = Math.floor(auxIdx / 2);
      var baseLeft = stageW * 0.855;
      var baseTop = stageH * 0.44;
      var cellW = Math.max(24, stageW * 0.045);
      var cellH = Math.max(24, stageH * 0.11);
      return {
        left: baseLeft + col * (cellW + 4),
        top: baseTop + row * (cellH + 4),
        width: cellW,
        height: cellH,
      };
    }

    function pushOrbitSample(samples, x, y, tMs) {
      if (!Array.isArray(samples)) return;
      samples.push({ x: x, y: y, t: tMs });
      while (samples.length > 1 && tMs - samples[0].t > 56) samples.shift();
      while (samples.length > 16) samples.shift();
    }

    function computeOrbitFlingVelocity(samples, endX, endY, endMs) {
      if (!Array.isArray(samples) || samples.length < 1) return { velPitch: 0, velYaw: 0 };
      var lastSample = samples[samples.length - 1];
      if (endMs - lastSample.t > 52) return { velPitch: 0, velYaw: 0 };
      var anchor = samples[0];
      for (var i = samples.length - 1; i >= 0; i -= 1) {
        anchor = samples[i];
        if (endMs - samples[i].t >= ORBIT_FLING_WINDOW_MS) break;
      }
      var dtSec = (endMs - anchor.t) / 1000;
      if (dtSec < 0.004 || dtSec > 0.1) return { velPitch: 0, velYaw: 0 };
      var vx = (endX - anchor.x) / dtSec;
      var vy = (endY - anchor.y) / dtSec;
      return {
        velPitch: Math.max(-ORBIT_MAX_VEL_RAD, Math.min(ORBIT_MAX_VEL_RAD, vy * ORBIT_PITCH_RAD_PER_PX)),
        velYaw: Math.max(-ORBIT_MAX_VEL_RAD, Math.min(ORBIT_MAX_VEL_RAD, vx * ORBIT_YAW_RAD_PER_PX)),
      };
    }

    function hasPointerCoords(ev) {
      if (!ev) return false;
      return (Number(ev.clientX) || 0) !== 0 || (Number(ev.clientY) || 0) !== 0;
    }

    function resolvePickedControlAction(picked) {
      if (!picked || picked.kind !== 'control') return null;
      return picked.action || picked.id || null;
    }
      function buildCurrentDeckPayload(ctx, langOrZh) {
        var catalog = ctx.catalog, EFFORT_LABELS = ctx.EFFORT_LABELS, ELEMENTS_90 = ctx.ELEMENTS_90;
        var ELEMENT_LORE = ctx.ELEMENT_LORE, ELEMENT_SPEC_PROFILES = ctx.ELEMENT_SPEC_PROFILES;
        var GROUP_META = ctx.GROUP_META, SLOT_BY_Z = ctx.SLOT_BY_Z;
        var activeHostCtx = ctx.activeHostCtx, selectedZ = ctx.selectedZ, orchLatched = ctx.orchLatched;
        var blindFlashZ = ctx.blindFlashZ, hoveredAuxIndex = ctx.hoveredAuxIndex, hoveredZ = ctx.hoveredZ;
        var inspectedBlindAuxIndex = ctx.inspectedBlindAuxIndex, inspectedBlindZ = ctx.inspectedBlindZ;
        var auxSlots = ctx.auxSlots, fullAuxSlots = ctx.fullAuxSlots, effectiveAuxAll = ctx.effectiveAuxAll;
        var availableByZ = ctx.availableByZ, fullAvailableByZ = ctx.fullAvailableByZ, fullAvailableEntries = ctx.fullAvailableEntries;
        var selectedGlobalAuxIndex = ctx.selectedGlobalAuxIndex, activeEffortByZ = ctx.activeEffortByZ;
        var hoveredEffort = ctx.hoveredEffort, pressedEffort = ctx.pressedEffort, dragEffortProgress = ctx.dragEffortProgress;
        var getPpI18nPack = ctx.getPpI18nPack, resolveActivePlannerTopologyLabel = ctx.resolveActivePlannerTopologyLabel;
        var resolveGlobalAuxIndexFromLocal = ctx.resolveGlobalAuxIndexFromLocal, isGlobalOrchToggleSlot = ctx.isGlobalOrchToggleSlot;
        var resolveCommittedCompareBaseline = ctx.resolveCommittedCompareBaseline, resolveInspectedElementZ = ctx.resolveInspectedElementZ;
        var resolveLevelForAuxWithMemory = ctx.resolveLevelForAuxWithMemory, resolveLevelForElementWithMemory = ctx.resolveLevelForElementWithMemory;
        var langCode = typeof langOrZh === 'string' ? langOrZh : 'en';
        var catLang = langCode === 'vi' ? 'vi' : false;
        var pk = getPpI18nPack(langCode);
        var grpLbl = function (gKey, gInf) { return (catalog.getGroupLabel && catalog.getGroupLabel(gKey, catLang)) || gInf.en; };
        var effLbl = function (eff) { return (catalog.getLocalizedEffortLabel && catalog.getLocalizedEffortLabel(eff, catLang)) || EFFORT_LABELS[eff] || eff || pk.effDefault; };
        var currentSessionOpt = activeHostCtx && activeHostCtx.selectedModel;
        var currentParsed = catalog.parseElementModelLabel(currentSessionOpt);
        var sessionBanner = null;
        if (selectedZ === null && !orchLatched && currentSessionOpt && currentSessionOpt.label && !currentParsed) {
          var rawName = String(currentSessionOpt.label);
          sessionBanner = pk.sessPre + rawName + pk.sessSuf;
        }

        var runnerBench1H = orchLatched ? catalog.resolveBenchmarkMetrics(1, 'high', catLang, true) : null;
        var activePlannerTopo = resolveActivePlannerTopologyLabel();

        var blindFlashSlot = blindFlashZ !== null ? SLOT_BY_Z.get(blindFlashZ) || null : null;
        var blindFlashBannerText = blindFlashSlot
          ? blindFlashSlot.numLabel + ' ' + blindFlashSlot.symbol + ' · ' + blindFlashSlot.name + ' · ' + blindFlashSlot.mass + ' · STANDBY'
          : '';

        /* Priority: 1) Hovered Aux -> 2) Hovered Element -> 3) Inspected Blind -> 4) Selected Aux -> 5) Selected/Default Element */
        var inspectAuxSlot = null;
        var inspectGlobalAuxIdx = null;
        var isHoverPreview = false;
        var hoveredGlobalAux = resolveGlobalAuxIndexFromLocal(hoveredAuxIndex);
        var effectiveHoverAuxLocal =
          hoveredAuxIndex !== null && isGlobalOrchToggleSlot(hoveredGlobalAux, auxSlots[hoveredAuxIndex]) && orchLatched
            ? null
            : hoveredAuxIndex;

        if (effectiveHoverAuxLocal !== null && auxSlots[effectiveHoverAuxLocal]) {
          inspectAuxSlot = auxSlots[effectiveHoverAuxLocal];
          inspectGlobalAuxIdx = inspectAuxSlot._globalAuxIndex;
          isHoverPreview = inspectGlobalAuxIdx !== selectedGlobalAuxIndex;
        } else if (hoveredZ !== null && availableByZ.has(hoveredZ)) {
          inspectAuxSlot = null;
          isHoverPreview = hoveredZ !== selectedZ;
        } else if (inspectedBlindZ !== null) {
          inspectAuxSlot = null;
          isHoverPreview = true;
        } else if (inspectedBlindAuxIndex !== null && auxSlots[inspectedBlindAuxIndex]) {
          inspectAuxSlot = auxSlots[inspectedBlindAuxIndex];
          inspectGlobalAuxIdx = inspectAuxSlot._globalAuxIndex;
          isHoverPreview = true;
        } else if (blindFlashZ !== null && !availableByZ.has(blindFlashZ)) {
          inspectAuxSlot = null;
          isHoverPreview = false;
        } else if (selectedGlobalAuxIndex !== null && effectiveAuxAll[selectedGlobalAuxIndex]) {
          inspectAuxSlot = effectiveAuxAll[selectedGlobalAuxIndex];
          inspectGlobalAuxIdx = selectedGlobalAuxIndex;
          isHoverPreview = false;
        }

        var baseline = !orchLatched && isHoverPreview ? resolveCommittedCompareBaseline(catLang) : null;

        if (inspectAuxSlot) {
          var fullOrigAux =
            inspectGlobalAuxIdx !== null && inspectGlobalAuxIdx >= 0 ? fullAuxSlots[inspectGlobalAuxIdx] : inspectAuxSlot;
          var isNonPlannerAuxLocked = Boolean(
            orchLatched &&
              inspectGlobalAuxIdx !== null &&
              inspectGlobalAuxIdx > 0 &&
              fullOrigAux &&
              fullOrigAux.available &&
              !inspectAuxSlot.available
          );

          var activeAuxEff = '';
          if (inspectAuxSlot.available && inspectAuxSlot.levels && inspectAuxSlot.levels.length > 0) {
            var chosenAuxLvl = resolveLevelForAuxWithMemory(inspectAuxSlot, inspectGlobalAuxIdx, '');
            activeAuxEff = chosenAuxLvl ? chosenAuxLvl.effort : inspectAuxSlot.levels[0].effort;
          }
          var auxLevelsOut = [];
          if (inspectAuxSlot.available && Array.isArray(inspectAuxSlot.levels)) {
            for (var ai = 0; ai < inspectAuxSlot.levels.length; ai += 1) {
              var alv = inspectAuxSlot.levels[ai];
              auxLevelsOut.push({
                effort: alv.effort,
                label: alv.label,
                active: alv.effort === activeAuxEff,
                option: alv.option,
              });
            }
          }

          var isOrchTogglePreview = isGlobalOrchToggleSlot(inspectGlobalAuxIdx, inspectAuxSlot);
          var isOrchAuxPlanner = Boolean(orchLatched && !isOrchTogglePreview && inspectAuxSlot.available);
          var auxBenchKey = isOrchTogglePreview ? 6 : inspectAuxSlot.id;
          var auxBenchKnown = Boolean(inspectAuxSlot.available || isNonPlannerAuxLocked);
          var auxBench = catalog.resolveBenchmarkMetrics(auxBenchKey, activeAuxEff || 'high', catLang, auxBenchKnown);
          var auxHasBench = Boolean(auxBench && auxBench.isKnownBenchmark);
          var useAuxCompare = Boolean(
            auxHasBench &&
              baseline &&
              inspectAuxSlot.available &&
              !isOrchTogglePreview &&
              !(baseline.kind === 'aux' && baseline.key === inspectGlobalAuxIdx)
          );
          var auxRowsWithDelta = auxHasBench
            ? (useAuxCompare ? attachCompareDeltas(auxBench.rows, baseline.bench) : auxBench.rows)
            : [];

          var auxDisplayTitle = isOrchAuxPlanner
            ? 'Orch · ' + inspectAuxSlot.title.replace(/^Claude\s+/i, '')
            : inspectAuxSlot.title;
          var auxOledBadge = isOrchAuxPlanner ? 'ORCH · ' + inspectAuxSlot.badgeCode : inspectAuxSlot.shortLabel;
          var auxCardBadge = isOrchAuxPlanner
            ? 'ORCH · ' + inspectAuxSlot.badgeCode + ' · DUAL-CORE'
            : inspectAuxSlot.badgeCode + ' · ' + inspectAuxSlot.roleTag;
          var auxStateText = isNonPlannerAuxLocked
            ? pk.nonPlanner
            : !inspectAuxSlot.available
            ? pk.reserved
            : isOrchTogglePreview
            ? pk.clickOrch
            : isHoverPreview
            ? pk.compare
            : pk.active;

          var auxSingle = auxLevelsOut.length <= 1;
          var auxDisp = catalog.resolveAuxSlotDisplay ? catalog.resolveAuxSlotDisplay(inspectAuxSlot, catLang) : null;
          var auxTag9 = (auxDisp && auxDisp.tagline) || inspectAuxSlot.taglineEn;
          var auxMicroTags = (auxDisp && auxDisp.scenes && auxDisp.scenes.length ? auxDisp.scenes : inspectAuxSlot.scenesEn);
          var auxOptRef = inspectAuxSlot.defaultOption || null;
          for (var aoi = 0; aoi < auxLevelsOut.length; aoi += 1) {
            if (auxLevelsOut[aoi] && auxLevelsOut[aoi].active && auxLevelsOut[aoi].option) {
              auxOptRef = auxLevelsOut[aoi].option;
              break;
            }
          }
          var auxModelId = (auxOptRef && (auxOptRef.modelId || auxOptRef.value)) || inspectAuxSlot.id || '';

          return {
            inspectKind: 'aux',
            auxSlot: inspectAuxSlot,
            globalAuxIndex: inspectGlobalAuxIdx,
            slot: null,
            availEntry: null,
            bentoSpec: {
              kind: 'aux',
              auxIndex: inspectGlobalAuxIdx,
              z: null,
              modelId: auxModelId,
              isKnownBenchmark: auxHasBench,
              badge: auxCardBadge,
              stateText: auxStateText,
              title: auxDisplayTitle,
              shortTag: inspectAuxSlot.shortLabel || inspectAuxSlot.badgeCode,
              microTags: Array.isArray(auxMicroTags) ? auxMicroTags.slice(0, 3) : [],
              tagline: isNonPlannerAuxLocked ? pk.notInOrch : auxTag9,
              scores: auxHasBench ? auxBench.ratios : null,
              benchRows: auxRowsWithDelta,
              compactText: auxBench ? auxBench.compactText : '',
              runnerRatios: auxHasBench && isOrchAuxPlanner && runnerBench1H && runnerBench1H.isKnownBenchmark ? runnerBench1H.ratios : null,
              compareRatios: useAuxCompare ? baseline.bench.ratios : null,
              compareTag: useAuxCompare ? baseline.shortTag : '',
              accentHex: isOrchAuxPlanner ? '#8B5CF6' : inspectAuxSlot.accentHex,
              secondaryHex: isOrchAuxPlanner ? '#F5B942' : inspectAuxSlot.secondaryHex || inspectAuxSlot.accentHex,
              accentHexLight: isOrchAuxPlanner ? '#6D28D9' : inspectAuxSlot.accentHexLight || inspectAuxSlot.accentHex,
              secondaryHexLight: isOrchAuxPlanner ? '#B45309' : inspectAuxSlot.secondaryHexLight || inspectAuxSlot.secondaryHex || inspectAuxSlot.accentHexLight,
              glowRgba: isOrchAuxPlanner ? 'rgba(139, 92, 246, 0.30)' : inspectAuxSlot.glowRgba,
              isAvailable: inspectAuxSlot.available,
              levels: auxLevelsOut,
              activeEffort: activeAuxEff,
              activeEffortLabel: effLbl(activeAuxEff),
              tierNote: isNonPlannerAuxLocked
                ? pk.tierNonPlanner
                : isOrchTogglePreview
                ? pk.tierOrchSwitch
                : formatAntigravTierNote(activeAuxEff, inspectAuxSlot.available, auxSingle, langCode, isOrchAuxPlanner, getPpI18nPack),
              switchSpec: formatSwitchSpecText(activeAuxEff, inspectAuxSlot.shortLabel + ' Switch', inspectAuxSlot.available, auxSingle),
              litDots: resolveEffortLitDots(activeAuxEff, inspectAuxSlot.available),
              plannerTopoLabel: activePlannerTopo,
              telemetrySeed: 20 + Math.max(0, Number(inspectGlobalAuxIdx) || 0) * 3,
            },
            deckInfo: {
              z: 0,
              lang: langCode,
              isAuxModel: true,
              auxId: inspectAuxSlot.oledAuxId || inspectAuxSlot.id,
              auxSlotId: inspectAuxSlot.id,
              auxIndex: inspectAuxSlot.slotIndex,
              globalAuxIndex: inspectGlobalAuxIdx,
              orchLatched: isOrchAuxPlanner,
              orchUnsupported: isNonPlannerAuxLocked,
              badgeText: auxOledBadge,
              badgeCode: inspectAuxSlot.badgeCode,
              roleTag: inspectAuxSlot.roleTag,
              numLabel: inspectAuxSlot.badgeCode,
              groupCode: 'AUX',
              symbol: inspectAuxSlot.shortLabel,
              elementEn: inspectAuxSlot.title,
              mass: '512K',
              title: auxDisplayTitle,
              chemLabel: inspectAuxSlot.badgeCode + ' · ' + inspectAuxSlot.title,
              subtitle: auxTag9,
              sessionBanner: sessionBanner,
              blindFlash: Boolean(blindFlashBannerText && !isHoverPreview),
              blindFlashBanner: !isHoverPreview ? blindFlashBannerText : '',
              isAvailable: Boolean(inspectAuxSlot.available),
              unreleasedText: isNonPlannerAuxLocked
                ? pk.unrelNonPlanner
                : inspectAuxSlot.available
                ? ''
                : pk.unrelAuxBlind,
              effortTitle: pk.thinkMode,
              levels: auxLevelsOut,
              hoveredEffort: hoveredEffort,
              pressedEffort: pressedEffort,
              dragEffortProgress: dragEffortProgress,
            },
          };
        }

        var inspectZ = resolveInspectedElementZ();
        var slot = SLOT_BY_Z.get(inspectZ) || ELEMENTS_90[5];
        var availEntry = availableByZ.get(inspectZ) || null;
        var fullElemEntry = fullAvailableByZ.get(inspectZ) || null;
        var groupInfo = GROUP_META[slot.group] || GROUP_META.transition || { en: '' };
        var elProf = ELEMENT_SPEC_PROFILES[slot.z] || ELEMENT_SPEC_PROFILES.fallback;
        var elDisp = catalog.resolveElementDisplay ? catalog.resolveElementDisplay(slot, catLang) : null;
        var elTag9 = (elDisp && elDisp.tagline) || elProf.taglineEn;

        if (availEntry) {
          var lore = ELEMENT_LORE[slot.z];
          var subtitle = lore
            ? ((elDisp && elDisp.lore) || lore.en)
            : pk.grpPre + slot.col + pk.grpSuf + ' · ' + grpLbl(slot.group, groupInfo) + ' · ' + pk.elemSeriesSuf;

          var activeEff = selectedZ === slot.z ? activeEffortByZ.get(slot.z) || '' : '';
          if (!activeEff) {
            var defLvl = resolveLevelForElementWithMemory(availEntry, '');
            activeEff = defLvl ? defLvl.effort : '';
          }
          var levelsOut = [];
          var activeElOpt = availEntry.defaultOption || null;
          for (var li = 0; li < availEntry.levels.length; li += 1) {
            var lv = availEntry.levels[li];
            if (lv.effort === activeEff) activeElOpt = lv.option;
            levelsOut.push({
              effort: lv.effort,
              label: lv.label,
              active: lv.effort === activeEff,
              option: lv.option,
            });
          }

          var elBench = catalog.resolveBenchmarkMetrics(slot.z, activeEff, catLang, true);
          var elHasBench = Boolean(elBench && elBench.isKnownBenchmark);
          var isOrchElemPlanner = Boolean(orchLatched);
          var useElemCompare = Boolean(elHasBench && baseline && !(baseline.kind === 'element' && baseline.key === slot.z));
          var elemRowsWithDelta = elHasBench
            ? (useElemCompare ? attachCompareDeltas(elBench.rows, baseline.bench) : elBench.rows)
            : [];
          var elemDisplayTitle = isOrchElemPlanner ? 'Orch · ' + (availEntry.name || slot.name) : availEntry.baseName;
          var elemOledBadge = isOrchElemPlanner ? 'ORCH · ' + slot.numLabel + slot.symbol : slot.numLabel + slot.symbol;
          var elemCardBadge = isOrchElemPlanner
            ? 'ORCH · ' + slot.numLabel + ' ' + slot.symbol + ' · +1H'
            : slot.numLabel + ' ' + slot.symbol + ' · ' + elProf.roleTag;
          var elMicroTags = (elDisp && elDisp.scenes && elDisp.scenes.length ? elDisp.scenes : elProf.scenesEn);

          return {
            inspectKind: 'element',
            auxSlot: null,
            globalAuxIndex: null,
            slot: slot,
            availEntry: availEntry,
            bentoSpec: {
              kind: 'element',
              auxIndex: null,
              z: slot.z,
              modelId: (activeElOpt && (activeElOpt.modelId || activeElOpt.value)) || '',
              isKnownBenchmark: elHasBench,
              badge: elemCardBadge,
              stateText:
                selectedZ === slot.z
                  ? hoveredGlobalAux === 0 && orchLatched
                    ? pk.orchLatched
                    : pk.active
                  : pk.compare,
              title: elemDisplayTitle,
              shortTag: slot.numLabel + slot.symbol,
              microTags: Array.isArray(elMicroTags) ? elMicroTags.slice(0, 3) : [],
              tagline: elTag9,
              scores: elHasBench ? elBench.ratios : null,
              benchRows: elemRowsWithDelta,
              compactText: elBench ? elBench.compactText : '',
              runnerRatios: elHasBench && isOrchElemPlanner && runnerBench1H && runnerBench1H.isKnownBenchmark ? runnerBench1H.ratios : null,
              compareRatios: useElemCompare ? baseline.bench.ratios : null,
              compareTag: useElemCompare ? baseline.shortTag : '',
              accentHex: isOrchElemPlanner ? '#8B5CF6' : elProf.accentHex,
              secondaryHex: isOrchElemPlanner ? '#F5B942' : elProf.secondaryHex || elProf.accentHex,
              accentHexLight: isOrchElemPlanner ? '#6D28D9' : elProf.accentHexLight || elProf.accentHex,
              secondaryHexLight: isOrchElemPlanner ? '#B45309' : elProf.secondaryHexLight || elProf.accentHexLight || elProf.accentHex,
              glowRgba: isOrchElemPlanner ? 'rgba(139, 92, 246, 0.28)' : elProf.glowRgba,
              isAvailable: true,
              levels: levelsOut,
              activeEffort: activeEff,
              activeEffortLabel: effLbl(activeEff),
              tierNote: formatAntigravTierNote(activeEff, true, levelsOut.length <= 1, langCode, isOrchElemPlanner, getPpI18nPack),
              switchSpec: formatSwitchSpecText(activeEff, elProf.switchSpecEn, true, levelsOut.length <= 1),
              litDots: resolveEffortLitDots(activeEff, true),
              plannerTopoLabel: activePlannerTopo,
              telemetrySeed: slot.z,
            },
            deckInfo: {
              z: slot.z,
              lang: langCode,
              isAuxModel: false,
              orchLatched: isOrchElemPlanner,
              orchUnsupported: false,
              badgeText: elemOledBadge,
              roleTag: elProf.roleTag,
              numLabel: slot.numLabel,
              groupCode: 'G' + slot.col,
              symbol: slot.symbol,
              elementEn: availEntry.name || slot.name,
              mass: slot.mass,
              title: elemDisplayTitle,
              chemLabel: slot.numLabel + ' ' + slot.symbol + ' · ' + availEntry.name,
              subtitle: subtitle,
              sessionBanner: sessionBanner,
              blindFlash: Boolean(blindFlashBannerText && !isHoverPreview),
              blindFlashBanner: !isHoverPreview ? blindFlashBannerText : '',
              isAvailable: true,
              unreleasedText: '',
              effortTitle: pk.thinkDepth,
              levels: levelsOut,
              hoveredEffort: hoveredEffort,
              pressedEffort: pressedEffort,
              dragEffortProgress: dragEffortProgress,
            },
          };
        }

        if (orchLatched && fullElemEntry) {
          var lockedElBench = catalog.resolveBenchmarkMetrics(slot.z, 'high', catLang, true);
          var lockedHasBench = Boolean(lockedElBench && lockedElBench.isKnownBenchmark);
          return {
            inspectKind: 'blind-element',
            auxSlot: null,
            globalAuxIndex: null,
            slot: slot,
            availEntry: null,
            bentoSpec: {
              kind: 'blind-element',
              auxIndex: null,
              z: slot.z,
              isKnownBenchmark: lockedHasBench,
              badge: slot.numLabel + ' ' + slot.symbol + ' · NON-PLANNER',
              stateText: pk.nonPlanner,
              title: fullElemEntry.baseName,
              shortTag: slot.numLabel + slot.symbol,
              microTags: pk.orchLockedTags,
              tagline: slot.z === 1 ? pk.orch1HTagline : pk.notInOrch,
              scores: lockedHasBench ? lockedElBench.ratios : null,
              benchRows: lockedHasBench ? lockedElBench.rows : [],
              compactText: lockedHasBench ? lockedElBench.compactText : '',
              runnerRatios: null,
              compareRatios: null,
              compareTag: '',
              accentHex: elProf.accentHex,
              accentHexLight: elProf.accentHexLight || elProf.accentHex,
              glowRgba: elProf.glowRgba,
              isAvailable: false,
              levels: [],
              activeEffort: '',
              tierNote: pk.tierNonPlanner,
              switchSpec: '0.00U · Orch Locked',
              litDots: 0,
              plannerTopoLabel: activePlannerTopo,
              telemetrySeed: slot.z,
            },
            deckInfo: {
              z: slot.z,
              lang: langCode,
              isAuxModel: false,
              orchLatched: false,
              orchUnsupported: true,
              badgeText: slot.numLabel + slot.symbol,
              numLabel: slot.numLabel,
              groupCode: 'G' + slot.col,
              symbol: slot.symbol,
              elementEn: fullElemEntry.name || slot.name,
              mass: slot.mass,
              title: fullElemEntry.baseName,
              chemLabel: slot.numLabel + ' ' + slot.symbol + ' · ' + (fullElemEntry.name || slot.name),
              subtitle: elTag9,
              sessionBanner: sessionBanner,
              blindFlash: false,
              blindFlashBanner: '',
              isAvailable: false,
              unreleasedText: pk.unrelNonPlanner,
              effortTitle: pk.plannerStatus,
              levels: [],
              hoveredEffort: null,
              pressedEffort: null,
            },
          };
        }

        var isBlindFlashNow = Boolean(blindFlashZ === slot.z);
        var chemFlashStr = slot.numLabel + ' ' + slot.symbol + ' · ' + slot.name + ' · ' + slot.mass + ' · STANDBY';
        var unrelText = isBlindFlashNow
          ? chemFlashStr
          : fullAvailableEntries.length === 0
          ? pk.unrelNoModels
          : pk.unrelStandby;
        var blindBench = catalog.resolveBenchmarkMetrics(slot.z, '', catLang, false);

        return {
          inspectKind: 'blind-element',
          auxSlot: null,
          globalAuxIndex: null,
          slot: slot,
          availEntry: null,
          bentoSpec: {
            kind: 'blind-element',
            auxIndex: null,
            z: slot.z,
            isKnownBenchmark: false,
            badge: slot.numLabel + ' ' + slot.symbol + ' · STANDBY',
            stateText: pk.standby,
            title: slot.numLabel + ' ' + slot.symbol + ' · ' + slot.name,
            shortTag: slot.numLabel + slot.symbol,
            microTags: [pk.grpPre + slot.col + pk.grpSuf, slot.mass + ' u', 'STANDBY'],
            tagline: pk.grpPre + slot.col + pk.grpSuf + ' · ' + grpLbl(slot.group, groupInfo) + ' · ' + pk.blindDescSuf,
            scores: null,
            benchRows: [],
            compactText: blindBench ? blindBench.compactText : '',
            runnerRatios: null,
            compareRatios: null,
            compareTag: '',
            accentHex: '#94A3B8',
            accentHexLight: '#475569',
            glowRgba: 'rgba(148, 163, 184, 0.22)',
            isAvailable: false,
            levels: [],
            activeEffort: '',
            tierNote: formatAntigravTierNote('', false, false, langCode, false, getPpI18nPack),
            switchSpec: '0.00U · Matte PBT Standby',
            litDots: 0,
            plannerTopoLabel: activePlannerTopo,
            telemetrySeed: slot.z,
          },
          deckInfo: {
            z: slot.z,
            lang: langCode,
            isAuxModel: false,
            orchLatched: false,
            orchUnsupported: false,
            blindFlash: isBlindFlashNow,
            blindFlashBanner: isBlindFlashNow ? chemFlashStr : '',
            numLabel: slot.numLabel,
            groupCode: 'G' + slot.col,
            symbol: slot.symbol,
            elementEn: slot.name,
            mass: slot.mass,
            title: isBlindFlashNow
              ? slot.numLabel + ' ' + slot.symbol + ' · ' + slot.name
              : slot.numLabel + ' ' + slot.symbol + ' · ' + slot.name + ' — Standby',
            chemLabel: slot.name,
            subtitle: pk.grpPre + slot.col + pk.grpSuf + ' · ' + grpLbl(slot.group, groupInfo) + ' · ' + slot.mass + ' u · ' + pk.blindSubSuf,
            sessionBanner: sessionBanner,
            isAvailable: false,
            unreleasedText: unrelText,
            effortTitle: pk.elemStatus,
            levels: [],
            hoveredEffort: null,
            pressedEffort: null,
          },
        };
      }
  return {
    isNodeConnectedToDoc: isNodeConnectedToDoc,
    smoothRimWeight: smoothRimWeight,
    attachCompareDeltas: attachCompareDeltas,
    formatAntigravTierNote: formatAntigravTierNote,
    formatSwitchSpecText: formatSwitchSpecText,
    resolveEffortLitDots: resolveEffortLitDots,
    resolveEffortShortBadge: resolveEffortShortBadge,
    fallbackKeyRect: fallbackKeyRect,
    fallbackAuxKeyRect: fallbackAuxKeyRect,
    pushOrbitSample: pushOrbitSample,
    computeOrbitFlingVelocity: computeOrbitFlingVelocity,
    hasPointerCoords: hasPointerCoords,
    resolvePickedControlAction: resolvePickedControlAction,
    buildCurrentDeckPayload: buildCurrentDeckPayload,
  };
});
