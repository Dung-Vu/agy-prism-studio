import fs from 'node:fs';
import path from 'node:path';

function patchOnce(src, before, after, label) {
  if (src.includes(after)) return src;
  if (!src.includes(before)) throw new Error(`Anchor missing in ${label}: ${before.slice(0, 120)}`);
  return src.replace(before, after);
}

function applyEffortSlider(rootDir, getVi, writeUtf8Lf) {
  // effort-i18n.js
  const eiPath = path.join(rootDir, 'vendor', 'effort-slider', 'effort-i18n.js');
  let ei = fs.readFileSync(eiPath, 'utf8');
  const eiKeys = ['motionLbl', 'fastLbl', 'fastHint', 'quickLbl', 'quickHint', 'fullLbl', 'fullHint', 'ticksLbl', 'hiLbl', 'hiHint', 'dimLbl', 'dimHint', 'hidLbl', 'hidHint', 'copyBtn', 'copiedBtn', 'resetBtn', 'closeBtn'];
  ei = patchOnce(
    ei,
    "    tr: pack([\n      'Animasyon',",
    `    vi: pack([\n${eiKeys.map((k) => `      ${JSON.stringify(getVi(`effort-ui:${k}`))},`).join('\n')}\n    ]),\n    tr: pack([\n      'Animasyon',`,
    'effort-i18n L'
  );
  writeUtf8Lf(eiPath, ei);

  // upstream-client.js
  const ucPath = path.join(rootDir, 'vendor', 'effort-slider', 'upstream-client.js');
  let uc = fs.readFileSync(ucPath, 'utf8');
  const effKeys = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  const effViObj = {};
  for (const k of effKeys) effViObj[k] = getVi(`effort-label:${k}`);
  uc = patchOnce(
    uc,
    'var AG_EFFORT_LABELS = { off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra", max: "Max" };',
    `var AG_EFFORT_LABELS = { off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra", max: "Max" };\nvar AG_EFFORT_LABELS_VI = ${JSON.stringify(effViObj)};\nfunction _dispEffLbl(k) { var n = String(k || ""); return _normSliderLang(getPrismRootAttr(null, null, "data-ag-cs-lang")) === "vi" && AG_EFFORT_LABELS_VI[n] ? AG_EFFORT_LABELS_VI[n] : (AG_EFFORT_LABELS[n] || n); }`,
    'upstream-client AG_EFFORT_LABELS_VI'
  );
  const viAliases = `;xhigh:${effViObj.xhigh.toLowerCase()};high:${effViObj.high.toLowerCase()};medium:${effViObj.medium.toLowerCase()};low:${effViObj.low.toLowerCase()};minimal:${effViObj.minimal.toLowerCase()};max:${effViObj.max.toLowerCase()};off:${effViObj.off.toLowerCase()}`;
  uc = patchOnce(
    uc,
    'fixed:fixed|固定".split(";")',
    `fixed:fixed|固定${viAliases}".split(";")`,
    'upstream-client _EFF_ALIAS'
  );
  uc = patchOnce(
    uc,
    `_F({ key: "motion", label: "动画效果", labelEn: "Animation", defaultValue: "fast", options: _F([\n` +
    `_F({ value: "fast", label: "快速动画", labelEn: "Fast", hint: "拨过 1/3 即切档 · ~70ms 快速吸附", hintEn: "Snaps after 1/3 travel (~70ms)" }),\n` +
    `_F({ value: "quick", label: "简洁动画", labelEn: "Instant", hint: "无过渡 · 直接跳档", hintEn: "No transition, immediate jump" }),\n` +
    `_F({ value: "full", label: "完整动画", labelEn: "Full", hint: "匀变速追赶 + 星尘渐亮", hintEn: "Smooth physics catch-up + starfield" })\n` +
    `]) }),\n` +
    `_F({ key: "ticks", label: "已到达档位的刻度点", labelEn: "Reached Tick Marks", defaultValue: "highlight", options: _F([\n` +
    `_F({ value: "highlight", label: "亮白显示", labelEn: "Bright", hint: "默认 · 已滑过档位高亮", hintEn: "Default: highlight reached ticks" }),\n` +
    `_F({ value: "dim", label: "与未到达同色", labelEn: "Muted", hint: "所有刻度点保持柔和半透明", hintEn: "Keep all ticks softly muted" }),\n` +
    `_F({ value: "hidden", label: "隐藏", labelEn: "Hidden", hint: "不显示任何刻度点", hintEn: "Hide all tick marks" })\n` +
    `]) })`,
    `_F({ key: "motion", label: "动画效果", labelEn: "Animation", labelVi: ${JSON.stringify(getVi('effort-schema:motion:label'))}, defaultValue: "fast", options: _F([\n` +
    `_F({ value: "fast", label: "快速动画", labelEn: "Fast", labelVi: ${JSON.stringify(getVi('effort-schema:motion:fast:label'))}, hint: "拨过 1/3 即切档 · ~70ms 快速吸附", hintEn: "Snaps after 1/3 travel (~70ms)", hintVi: ${JSON.stringify(getVi('effort-schema:motion:fast:hint'))} }),\n` +
    `_F({ value: "quick", label: "简洁动画", labelEn: "Instant", labelVi: ${JSON.stringify(getVi('effort-schema:motion:quick:label'))}, hint: "无过渡 · 直接跳档", hintEn: "No transition, immediate jump", hintVi: ${JSON.stringify(getVi('effort-schema:motion:quick:hint'))} }),\n` +
    `_F({ value: "full", label: "完整动画", labelEn: "Full", labelVi: ${JSON.stringify(getVi('effort-schema:motion:full:label'))}, hint: "匀变速追赶 + 星尘渐亮", hintEn: "Smooth physics catch-up + starfield", hintVi: ${JSON.stringify(getVi('effort-schema:motion:full:hint'))} })\n` +
    `]) }),\n` +
    `_F({ key: "ticks", label: "已到达档位的刻度点", labelEn: "Reached Tick Marks", labelVi: ${JSON.stringify(getVi('effort-schema:ticks:label'))}, defaultValue: "highlight", options: _F([\n` +
    `_F({ value: "highlight", label: "亮白显示", labelEn: "Bright", labelVi: ${JSON.stringify(getVi('effort-schema:ticks:highlight:label'))}, hint: "默认 · 已滑过档位高亮", hintEn: "Default: highlight reached ticks", hintVi: ${JSON.stringify(getVi('effort-schema:ticks:highlight:hint'))} }),\n` +
    `_F({ value: "dim", label: "与未到达同色", labelEn: "Muted", labelVi: ${JSON.stringify(getVi('effort-schema:ticks:dim:label'))}, hint: "所有刻度点保持柔和半透明", hintEn: "Keep all ticks softly muted", hintVi: ${JSON.stringify(getVi('effort-schema:ticks:dim:hint'))} }),\n` +
    `_F({ value: "hidden", label: "隐藏", labelEn: "Hidden", labelVi: ${JSON.stringify(getVi('effort-schema:ticks:hidden:label'))}, hint: "不显示任何刻度点", hintEn: "Hide all tick marks", hintVi: ${JSON.stringify(getVi('effort-schema:ticks:hidden:hint'))} })\n` +
    `]) })`,
    'upstream-client SETTINGS_SCHEMA'
  );
  uc = patchOnce(uc, 'tr:"Çaba kaydırıcısı ayarları"};', `tr:"Çaba kaydırıcısı ayarları",vi:${JSON.stringify(getVi('effort:settingsTitle'))}};`, 'upstream-client SET_TITLE_I18N');
  uc = patchOnce(uc, 'tr:"Çaba kaydırıcısı"};', `tr:"Çaba kaydırıcısı",vi:${JSON.stringify(getVi('effort:settingsHeading'))}};`, 'upstream-client SET_HEAD_I18N');
  uc = patchOnce(uc, 'tr:"Sabit"};', `tr:"Sabit",vi:${JSON.stringify(getVi('effort:fixed'))}};`, 'upstream-client FIXED_I18N');
  uc = patchOnce(uc, 'tr:"Akıl yürütme çabası"};', `tr:"Akıl yürütme çabası",vi:${JSON.stringify(getVi('effort:effortTitle'))}};`, 'upstream-client EFFORT_TITLE_I18N');
  uc = patchOnce(
    uc,
    'if (/^tr/.test(s) || s === "turkish" || s === "türkçe" || s === "turkce") return "tr";',
    'if (/^tr/.test(s) || s === "turkish" || s === "türkçe" || s === "turkce") return "tr";\nif (/^vi/.test(s) || s === "vietnamese" || s === "tieng viet" || s === "tieng-viet" || s === "tiếng việt") return "vi";',
    'upstream-client _normSliderLang'
  );
  uc = patchOnce(uc, '(zh ? sc.label : (sc.labelEn || sc.label))', '(lk === "vi" && sc.labelVi ? sc.labelVi : zh ? sc.label : (sc.labelEn || sc.label))', 'upstream-client schema label');
  uc = patchOnce(uc, '(zh ? op.label : (op.labelEn || op.label))', '(lk === "vi" && op.labelVi ? op.labelVi : zh ? op.label : (op.labelEn || op.label))', 'upstream-client schema opt label');
  uc = patchOnce(uc, '(zh ? op.hint : (op.hintEn || op.hint))', '(lk === "vi" && op.hintVi ? op.hintVi : zh ? op.hint : (op.hintEn || op.hint))', 'upstream-client schema opt hint');
  uc = patchOnce(uc, 'label: AG_EFFORT_LABELS[k] || k,', 'label: _dispEffLbl(k),', 'upstream-client levels label');
  uc = patchOnce(uc, 'currentLabel: AG_EFFORT_LABELS[ck] || activeEffort,', 'currentLabel: _dispEffLbl(ck || activeEffort),', 'upstream-client currentLabel');
  uc = patchOnce(uc, 'return AG_EFFORT_LABELS[String(effortKey || "").toLowerCase()] || String(effortKey || "");', 'return _dispEffLbl(String(effortKey || "").toLowerCase());', 'upstream-client _extEffLbl');
  uc = patchOnce(uc, '_setEffTxt(g.nextElementSibling, AG_EFFORT_LABELS[gr] || gr);', '_setEffTxt(g.nextElementSibling, _dispEffLbl(gr));', 'upstream-client _setEffTxt group');
  uc = patchOnce(uc, '_setEffTxt(os, AG_EFFORT_LABELS[or] || or);', '_setEffTxt(os, _dispEffLbl(or));', 'upstream-client _setEffTxt orch');
  writeUtf8Lf(ucPath, uc);

  // slider-coexist.js
  const scPath = path.join(rootDir, 'vendor', 'effort-slider', 'slider-coexist.js');
  let sc = fs.readFileSync(scPath, 'utf8');
  sc = patchOnce(
    sc,
    "thinking:thinking|深度思考|思考中|思考'.split(';')",
    `thinking:thinking|深度思考|思考中|思考${viAliases}'.split(';')`,
    'slider-coexist EFF_MAP'
  );
  writeUtf8Lf(scPath, sc);
}

function applyPeriodicPicker(rootDir, getVi, writeUtf8Lf) {
  // periodic-i18n-9loc.js
  const p9Path = path.join(rootDir, 'vendor', 'periodic-picker', 'periodic-i18n-9loc.js');
  let p9 = fs.readFileSync(p9Path, 'utf8');
  const grpKeys = ['nonmetal', 'noble', 'alkali', 'alkaline', 'metalloid', 'halogen', 'post-transition', 'transition', 'lanthanoid', 'actinoid'];
  const effKeys = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  const elKeys = ['1', '6', '10', '18', 'fallback'];
  const auxKeys = ['orchestrator', 'flash', 'claude-opus', 'claude-sonnet', 'gpt-oss', 'blind'];
  const viGroups = grpKeys.map((k) => getVi(`periodic9:groups:${k}`));
  const viEff = effKeys.map((k) => getVi(`periodic9:eff:${k}`)).join('|');
  const viElTag = elKeys.map((k) => getVi(`periodic9:elTag:${k}`));
  const viElLore = ['1', '6', '10', '18'].map((k) => getVi(`periodic9:elLore:${k}`));
  const viElScenes = elKeys.map((k) => [0, 1, 2].map((i) => getVi(`periodic9:elScenes:${k}:${i}`)).join('|'));
  const viAuxTag = auxKeys.map((k) => getVi(`periodic9:auxTag:${k}`));
  const viAuxScenes = auxKeys.map((k) => [0, 1, 2].map((i) => getVi(`periodic9:auxScenes:${k}:${i}`)).join('|'));
  const viPackCode = `    vi: mkLocale(\n      ${JSON.stringify(viGroups)},\n      ${JSON.stringify(viEff)},\n      ${JSON.stringify(viElTag)},\n      ${JSON.stringify(viElLore)},\n      ${JSON.stringify(viElScenes)},\n      ${JSON.stringify(viAuxTag)},\n      ${JSON.stringify(viAuxScenes)}\n    ),`;
  p9 = patchOnce(
    p9,
    "    tr: mkLocale(\n      ['Ametal',",
    `${viPackCode}\n    tr: mkLocale(\n      ['Ametal',`,
    'periodic-i18n-9loc PACKS'
  );
  writeUtf8Lf(p9Path, p9);

  // periodic-picker.js
  const ppPath = path.join(rootDir, 'vendor', 'periodic-picker', 'periodic-picker.js');
  let pp = fs.readFileSync(ppPath, 'utf8');
  const ppKeys = ['tierOrch', 'tierLocked', 'tierAuxSingle', 'tierXHigh', 'tierHigh', 'tierMed', 'tierLow', 'sessPre', 'sessSuf', 'nonPlanner', 'reserved', 'clickOrch', 'compare', 'active', 'orchLatched', 'standby', 'effDefault', 'notInOrch', 'orch1HTagline', 'orchLockedTags', 'tierNonPlanner', 'tierOrchSwitch', 'unrelNonPlanner', 'unrelAuxBlind', 'unrelNoModels', 'unrelStandby', 'thinkDepth', 'thinkMode', 'plannerStatus', 'elemStatus', 'grpPre', 'grpSuf', 'elemSeriesSuf', 'blindDescSuf', 'blindSubSuf', 'synced', 'pickerAria', 'hudAria', 'resetTitle', 'resetLbl', 'muteOn', 'muteOff', 'muteInit', 'closeLbl'];
  const ppRow = ppKeys.map((k) => k === 'orchLockedTags' ? [0, 1, 2].map((i) => getVi(`pp:orchLockedTags:${i}`)).join('~') : getVi(`pp:${k}`)).join('|');
  pp = patchOnce(
    pp,
    "        tr: 'Rutin adımlar",
    `        vi: ${JSON.stringify(ppRow)},\n        tr: 'Rutin adımlar`,
    'periodic-picker PP_I18N'
  );
  pp = patchOnce(
    pp,
    "if (lo === 'tr' || lo.indexOf('tr-') === 0 || lo === 'turkish' || lo === 'türkçe') return PP_I18N.tr;",
    "if (lo === 'tr' || lo.indexOf('tr-') === 0 || lo === 'turkish' || lo === 'türkçe') return PP_I18N.tr;\n        if (lo === 'vi' || lo.indexOf('vi-') === 0 || lo === 'vietnamese' || lo === 'tieng viet' || lo === 'tiếng việt') return PP_I18N.vi;",
    'periodic-picker getPpI18nPack'
  );
  pp = patchOnce(
    pp,
    "var sAuxEffLabel = EFFORT_LABELS[sAuxEff] || 'High';",
    "var curP9 = i18n9Mod && i18n9Mod.getPack ? i18n9Mod.getPack(zh) : null;\n          var sAuxEffLabel = (curP9 && curP9.eff && curP9.eff[sAuxEff]) || EFFORT_LABELS[sAuxEff] || 'High';",
    'periodic-picker sAuxEffLabel'
  );
  pp = patchOnce(
    pp,
    "var cEffLabel = EFFORT_LABELS[cEff || 'high'] || 'High';",
    "var curP9c = i18n9Mod && i18n9Mod.getPack ? i18n9Mod.getPack(zh) : null;\n        var cEffLabel = (curP9c && curP9c.eff && curP9c.eff[cEff || 'high']) || EFFORT_LABELS[cEff || 'high'] || 'High';",
    'periodic-picker cEffLabel'
  );
  pp = patchOnce(
    pp,
    "var runnerBench1H = orchLatched ? catalog.resolveBenchmarkMetrics(1, 'high', zh, true) : null;",
    "var catLang = zh ? true : (langCode === 'vi' ? 'vi' : false);\n        var runnerBench1H = orchLatched ? catalog.resolveBenchmarkMetrics(1, 'high', catLang, true) : null;",
    'periodic-picker catLang'
  );
  pp = patchOnce(pp, "var baseline = !orchLatched && isHoverPreview ? resolveCommittedCompareBaseline(zh) : null;", "var baseline = !orchLatched && isHoverPreview ? resolveCommittedCompareBaseline(catLang) : null;", 'periodic-picker baseline catLang');
  pp = patchOnce(pp, "var auxBench = catalog.resolveBenchmarkMetrics(auxBenchKey, activeAuxEff || 'high', zh, auxBenchKnown);", "var auxBench = catalog.resolveBenchmarkMetrics(auxBenchKey, activeAuxEff || 'high', catLang, auxBenchKnown);", 'periodic-picker auxBench catLang');
  pp = patchOnce(pp, "var elBench = catalog.resolveBenchmarkMetrics(slot.z, activeEff, zh, true);", "var elBench = catalog.resolveBenchmarkMetrics(slot.z, activeEff, catLang, true);", 'periodic-picker elBench catLang');
  pp = patchOnce(pp, "var lockedElBench = catalog.resolveBenchmarkMetrics(slot.z, 'high', zh, true);", "var lockedElBench = catalog.resolveBenchmarkMetrics(slot.z, 'high', catLang, true);", 'periodic-picker lockedElBench catLang');
  pp = patchOnce(pp, "var blindBench = catalog.resolveBenchmarkMetrics(slot.z, '', zh, false);", "var blindBench = catalog.resolveBenchmarkMetrics(slot.z, '', catLang, false);", 'periodic-picker blindBench catLang');
  writeUtf8Lf(ppPath, pp);

  // bento-ui.js
  const btPath = path.join(rootDir, 'vendor', 'periodic-picker', 'bento-ui.js');
  let bt = fs.readFileSync(btPath, 'utf8');
  const btSimple = ['detailsOpen', 'detailsClose', 'teleOff', 'teleOffTitle', 'teleDisabledTitle', 'teleOffSub', 'badgeDisabled', 'badgeOffline', 'badgeTight', 'badgeOptimal', 'kv', 'free', 'specBtn', 'flipToSpec', 'flipToTele', 'metaKicker', 'metaModel', 'metaEffort', 'metaDefault', 'metaId', 'metaNote', 'ttHead', 'infoAria', 'locked', 'hoverTag', 'activeTag', 'orchTopo', 'planner', 'runner', 'inFlowDock', 'stage3d', 'dockReturn', 'stageExpand', 'unmute', 'mute', 'closeDock', 'auxPrev', 'auxNext', 'pagePre', 'pageSuf'];
  const btObj = {};
  for (const k of btSimple) btObj[k] = getVi(`bento:${k}`);
  btObj.ttLines = [0, 1, 2, 3, 4].map((i) => getVi(`bento:ttLines:${i}`));
  btObj.radarAxes = [0, 1, 2, 3, 4].map((i) => getVi(`bento:radarAxes:${i}`));
  btObj.radarVerts = [0, 1, 2, 3, 4].map((i) => getVi(`bento:radarVerts:${i}`));
  // Build preserving exact key order as tr
  const orderedBt = {
    detailsOpen: btObj.detailsOpen, detailsClose: btObj.detailsClose, teleOff: btObj.teleOff, teleOffTitle: btObj.teleOffTitle, teleDisabledTitle: btObj.teleDisabledTitle, teleOffSub: btObj.teleOffSub,
    badgeDisabled: btObj.badgeDisabled, badgeOffline: btObj.badgeOffline, badgeTight: btObj.badgeTight, badgeOptimal: btObj.badgeOptimal, kv: btObj.kv, free: btObj.free,
    specBtn: btObj.specBtn, flipToSpec: btObj.flipToSpec, flipToTele: btObj.flipToTele, metaKicker: btObj.metaKicker, metaModel: btObj.metaModel, metaEffort: btObj.metaEffort,
    metaDefault: btObj.metaDefault, metaId: btObj.metaId, metaNote: btObj.metaNote, ttHead: btObj.ttHead, infoAria: btObj.infoAria, ttLines: btObj.ttLines,
    locked: btObj.locked, hoverTag: btObj.hoverTag, activeTag: btObj.activeTag, orchTopo: btObj.orchTopo, planner: btObj.planner, runner: btObj.runner,
    inFlowDock: btObj.inFlowDock, stage3d: btObj.stage3d, dockReturn: btObj.dockReturn, stageExpand: btObj.stageExpand, unmute: btObj.unmute, mute: btObj.mute,
    closeDock: btObj.closeDock, auxPrev: btObj.auxPrev, auxNext: btObj.auxNext, pagePre: btObj.pagePre, pageSuf: btObj.pageSuf, radarAxes: btObj.radarAxes, radarVerts: btObj.radarVerts,
  };
  bt = patchOnce(
    bt,
    "  tr: { detailsOpen: 'Ayrıntılar ▾',",
    `  vi: ${JSON.stringify(orderedBt)},\n  tr: { detailsOpen: 'Ayrıntılar ▾',`,
    'bento-ui BENTO_I18N'
  );
  bt = patchOnce(
    bt,
    "if (/^tr(?:$|-)/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';",
    "if (/^tr(?:$|-)/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';\n      if (/^vi(?:$|-)/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tieng-viet' || s === 'tiếng việt') return 'vi';",
    'bento-ui normalizePeriodicLang'
  );
  writeUtf8Lf(btPath, bt);

  // oled-cyber-screen.js
  const olPath = path.join(rootDir, 'vendor', 'periodic-picker', 'oled-cyber-screen.js');
  let ol = fs.readFileSync(olPath, 'utf8');
  ol = patchOnce(
    ol,
    "tr:{nonPlanner:'NON-PLANNER · ORCH KİLİTLİ',standbyAux:'STANDBY · AYRILMIŞ YUVA',synced:'EŞİTLENDİ'},",
    `tr:{nonPlanner:'NON-PLANNER · ORCH KİLİTLİ',standbyAux:'STANDBY · AYRILMIŞ YUVA',synced:'EŞİTLENDİ'},\n      vi:{nonPlanner:${JSON.stringify(getVi('oled:nonPlanner'))},standbyAux:${JSON.stringify(getVi('oled:standbyAux'))},synced:${JSON.stringify(getVi('oled:synced'))}},`,
    'oled-cyber-screen OLED_I18N'
  );
  ol = patchOnce(
    ol,
    "if (/^tr(?:$|-)/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';",
    "if (/^tr(?:$|-)/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';\n      if (/^vi(?:$|-)/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';",
    'oled-cyber-screen normalizeOledLang'
  );
  writeUtf8Lf(olPath, ol);

  // periodic-2d-view.js
  const p2Path = path.join(rootDir, 'vendor', 'periodic-picker', 'periodic-2d-view.js');
  let p2 = fs.readFileSync(p2Path, 'utf8');
  const p2Ui = ['pickerAria', 'emptyTitle', 'closeAria', 'ctx512k', 'thinkAria', 'orchActive', 'orchTitle', 'orchLockedNote', 'orch1hNote', 'noTiersNote', 'grpPre', 'grpSuf', 'noModels'].map((k) => getVi(`p2d:${k}`));
  const p2Eff = effKeys.map((k) => getVi(`p2d:effLabels:${k}`)).join('|');
  const p2Grp = grpKeys.map((k) => getVi(`p2d:groups:${k}`));
  const p2El = ['1', '6', '10', '18'].map((k) => getVi(`p2d:elSub:${k}`));
  const p2Aux = ['claude-opus', 'claude-sonnet', 'claude-haiku', 'flash', 'gpt-oss', 'codex'].map((k) => getVi(`p2d:auxSub:${k}`));
  p2 = patchOnce(
    p2,
    "    tr: mkPack(\n      ['Periyodik Tablo Model Seçici',",
    `    vi: mkPack(\n      ${JSON.stringify(p2Ui)},\n      mkEff(${JSON.stringify(p2Eff)}),\n      ${JSON.stringify(p2Grp)},\n      ${JSON.stringify(p2El)},\n      ${JSON.stringify(p2Aux)}\n    ),\n    tr: mkPack(\n      ['Periyodik Tablo Model Seçici',`,
    'periodic-2d-view I18N_PACKS'
  );
  p2 = patchOnce(
    p2,
    "if (/^tr(?:$|-)/.test(s) || s === 'turkish') return 'tr';",
    "if (/^tr(?:$|-)/.test(s) || s === 'turkish') return 'tr';\n    if (/^vi(?:$|-)/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';",
    'periodic-2d-view normalizePeriodicLang'
  );
  writeUtf8Lf(p2Path, p2);

  // model-catalog.js (catalog:* 75 keys)
  const mcPath = path.join(rootDir, 'vendor', 'periodic-picker', 'model-catalog.js');
  let mc = fs.readFileSync(mcPath, 'utf8');
  const effVi = Object.fromEntries(effKeys.map((k) => [k, getVi(`catalog:eff:${k}`)]));
  const grpVi = Object.fromEntries(grpKeys.map((k) => [k, getVi(`catalog:group:${k}`)]));
  const loreVi = Object.fromEntries(['1', '6', '10', '18'].map((k) => [k, getVi(`catalog:lore:${k}`)]));
  const radarVi = Object.fromEntries(['aa', 'term', 'sci', 'swe', 'tps'].map((k) => [k, { l: getVi(`catalog:radar:${k}`), v: getVi(`catalog:radarVert:${k}`) }]));
  const elSpecVi = Object.fromEntries(elKeys.map((k) => [k, { tagline: getVi(`catalog:elSpec:${k}:tagline`), scenes: [0, 1, 2].map((i) => getVi(`catalog:elSpec:${k}:scene:${i}`)) }]));
  const auxVi = Object.fromEntries(auxKeys.map((k) => [k, { tagline: getVi(`catalog:aux:${k}:tagline`), scenes: [0, 1, 2].map((i) => getVi(`catalog:aux:${k}:scene:${i}`)) }]));

  const viCatBlock = `    var EFFORT_LABELS_VI = ${JSON.stringify(effVi)};\n    var CATALOG_VI = ${JSON.stringify({ grp: grpVi, lore: loreVi, radar: radarVi, elSpec: elSpecVi, aux: auxVi })};\n    function _isCatVi(v) { return typeof v === 'string' && /^vi(?:\\b|-)|^vietnamese$|^tieng[- ]viet$|^tiếng[- ]việt$/i.test(v.trim()); }`;
  mc = patchOnce(
    mc,
    "    var EFFORT_LABELS_ZH = {\n      off: '关闭',\n      minimal: '极低',\n      low: '低思考',\n      medium: '中思考',\n      high: '高思考',\n      xhigh: '超高',\n      max: '极高',\n    };",
    `    var EFFORT_LABELS_ZH = {\n      off: '关闭',\n      minimal: '极低',\n      low: '低思考',\n      medium: '中思考',\n      high: '高思考',\n      xhigh: '超高',\n      max: '极高',\n    };\n${viCatBlock}`,
    'model-catalog EFFORT_LABELS_VI'
  );
  mc = patchOnce(
    mc,
    "    function resolveBenchmarkMetrics(benchKey, effortCode, zh, isAvailable) {\n      var useZh = Boolean(zh);",
    "    function resolveBenchmarkMetrics(benchKey, effortCode, zh, isAvailable) {\n      var useVi = _isCatVi(zh);\n      var useZh = useVi ? false : Boolean(zh);",
    'model-catalog resolveBenchmarkMetrics vi flag'
  );
  mc = patchOnce(mc, "compactText: useZh ? '未开放席位' : 'Locked Slot',", "compactText: useVi ? 'Vị trí đang khóa' : useZh ? '未开放席位' : 'Locked Slot',", 'model-catalog locked compactText');
  mc = patchOnce(mc, "compactText: useZh ? '暂无权威跑分数据' : 'No Benchmark Data',", "compactText: useVi ? 'Chưa có dữ liệu benchmark' : useZh ? '暂无权威跑分数据' : 'No Benchmark Data',", 'model-catalog nobench compactText');
  mc = patchOnce(mc, "label: useZh ? '吞吐速率' : 'Velocity',", "label: useVi ? CATALOG_VI.radar.tps.l : useZh ? '吞吐速率' : 'Velocity',", 'model-catalog velocity label');
  mc = patchOnce(
    mc,
    "    function getGroupLabel(group, zh) {\n      var meta = GROUP_META[group] || GROUP_META.transition;\n      return zh ? meta.zh : meta.en;\n    }",
    "    function getGroupLabel(group, zh) {\n      if (_isCatVi(zh)) return CATALOG_VI.grp[group] || CATALOG_VI.grp.transition;\n      var meta = GROUP_META[group] || GROUP_META.transition;\n      return zh ? meta.zh : meta.en;\n    }",
    'model-catalog getGroupLabel'
  );
  mc = patchOnce(
    mc,
    "    function getElementLore(z, zh) {\n      var slot = SLOT_BY_Z.get(Number(z));\n      var lore = ELEMENT_LORE[Number(z)];\n      if (lore) return zh ? lore.zh : lore.en;",
    "    function getElementLore(z, zh) {\n      var slot = SLOT_BY_Z.get(Number(z));\n      var useVi = _isCatVi(zh);\n      var lore = ELEMENT_LORE[Number(z)];\n      if (useVi && CATALOG_VI.lore[String(Number(z))]) return CATALOG_VI.lore[String(Number(z))];\n      if (lore) return !useVi && zh ? lore.zh : lore.en;\n      if (useVi) {\n        return slot ? ('Nhóm ' + slot.col + ' · ' + getGroupLabel(slot.group, 'vi') + ' · Dòng nguyên tố Google') : 'Dòng nguyên tố hóa học Google';\n      }",
    'model-catalog getElementLore'
  );
  mc = patchOnce(
    mc,
    "    function getRadarAxes(zh) {\n      return RADAR_AXES.map(function (ax) {\n        return {\n          key: ax.key,\n          label: zh ? ax.zh : ax.en,\n          vertexLabel: zh ? ax.vertexZh : ax.vertexEn,\n        };\n      });\n    }",
    "    function getRadarAxes(zh) {\n      var useVi = _isCatVi(zh);\n      return RADAR_AXES.map(function (ax) {\n        var rv = useVi ? CATALOG_VI.radar[ax.key] : null;\n        return {\n          key: ax.key,\n          label: rv ? rv.l : (zh ? ax.zh : ax.en),\n          vertexLabel: rv ? rv.v : (zh ? ax.vertexZh : ax.vertexEn),\n        };\n      });\n    }",
    'model-catalog getRadarAxes'
  );
  mc = patchOnce(
    mc,
    "    function resolveElementDisplay(slotOrZ, zh) {\n      var useZh = Boolean(zh);\n      var slot =\n        typeof slotOrZ === 'object' && slotOrZ\n          ? slotOrZ\n          : SLOT_BY_Z.get(Number(slotOrZ)) || ELEMENTS_90[5];\n      var prof = getElementSpecProfile(slot.z);\n      return {\n        z: slot.z,\n        symbol: slot.symbol,\n        name: slot.name,\n        displayName: useZh ? slot.name + ' (' + slot.zh + ')' : slot.name,\n        groupLabel: getGroupLabel(slot.group, useZh),\n        lore: getElementLore(slot.z, useZh),\n        roleTag: prof.roleTag,\n        switchSpec: useZh ? prof.switchSpecZh : prof.switchSpecEn,\n        tagline: useZh ? prof.taglineZh : prof.taglineEn,\n        scenes: (useZh ? prof.scenesZh : prof.scenesEn).slice(),\n      };\n    }",
    "    function resolveElementDisplay(slotOrZ, zh) {\n      var useVi = _isCatVi(zh);\n      var useZh = useVi ? false : Boolean(zh);\n      var slot =\n        typeof slotOrZ === 'object' && slotOrZ\n          ? slotOrZ\n          : SLOT_BY_Z.get(Number(slotOrZ)) || ELEMENTS_90[5];\n      var prof = getElementSpecProfile(slot.z);\n      var viProf = useVi ? (CATALOG_VI.elSpec[String(slot.z)] || CATALOG_VI.elSpec.fallback) : null;\n      return {\n        z: slot.z,\n        symbol: slot.symbol,\n        name: slot.name,\n        displayName: useZh ? slot.name + ' (' + slot.zh + ')' : slot.name,\n        groupLabel: getGroupLabel(slot.group, useVi ? 'vi' : useZh),\n        lore: getElementLore(slot.z, useVi ? 'vi' : useZh),\n        roleTag: prof.roleTag,\n        switchSpec: useZh ? prof.switchSpecZh : prof.switchSpecEn,\n        tagline: viProf ? viProf.tagline : (useZh ? prof.taglineZh : prof.taglineEn),\n        scenes: (viProf ? viProf.scenes : (useZh ? prof.scenesZh : prof.scenesEn)).slice(),\n      };\n    }",
    'model-catalog resolveElementDisplay'
  );
  mc = patchOnce(
    mc,
    "    function resolveAuxSlotDisplay(slot, zh) {\n      var useZh = Boolean(zh);",
    "    function resolveAuxSlotDisplay(slot, zh) {\n      var useVi = _isCatVi(zh);\n      var useZh = useVi ? false : Boolean(zh);",
    'model-catalog resolveAuxSlotDisplay vi flag'
  );
  mc = patchOnce(
    mc,
    "        tagline: nativeDesc || (useZh ? slot.taglineZh || slot.taglineEn || '' : slot.taglineEn || ''),\n        scenes: (useZh ? slot.scenesZh || slot.scenesEn || [] : slot.scenesEn || []).slice(),",
    "        tagline: nativeDesc || (useVi && CATALOG_VI.aux[slot.id] ? CATALOG_VI.aux[slot.id].tagline : (useZh ? slot.taglineZh || slot.taglineEn || '' : slot.taglineEn || '')),\n        scenes: (useVi && CATALOG_VI.aux[slot.id] ? CATALOG_VI.aux[slot.id].scenes : (useZh ? slot.scenesZh || slot.scenesEn || [] : slot.scenesEn || [])).slice(),",
    'model-catalog resolveAuxSlotDisplay fields'
  );
  mc = patchOnce(
    mc,
    "    function getLocalizedEffortLabel(effortCode, zh) {\n      var code = String(effortCode || '').toLowerCase();\n      if (zh && EFFORT_LABELS_ZH[code]) return EFFORT_LABELS_ZH[code];",
    "    function getLocalizedEffortLabel(effortCode, zh) {\n      var code = String(effortCode || '').toLowerCase();\n      if (_isCatVi(zh) && EFFORT_LABELS_VI[code]) return EFFORT_LABELS_VI[code];\n      if (!_isCatVi(zh) && zh && EFFORT_LABELS_ZH[code]) return EFFORT_LABELS_ZH[code];",
    'model-catalog getLocalizedEffortLabel'
  );
  mc = patchOnce(mc, "      EFFORT_LABELS_ZH: EFFORT_LABELS_ZH,", "      EFFORT_LABELS_ZH: EFFORT_LABELS_ZH,\n      EFFORT_LABELS_VI: EFFORT_LABELS_VI,", 'model-catalog export EFFORT_LABELS_VI');
  writeUtf8Lf(mcPath, mc);
}

export function applyViPicker(ctx) {
  const { rootDir, getVi, writeUtf8Lf } = ctx;
  applyEffortSlider(rootDir, getVi, writeUtf8Lf);
  applyPeriodicPicker(rootDir, getVi, writeUtf8Lf);
}
