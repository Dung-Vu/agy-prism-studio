// AGY Prism Studio - Standard 2D Periodic Table View, Astrolabe FX & I18N (vi + en)
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && typeof module.exports === 'object') module.exports = api;
  if (root && typeof root === 'object') root.__agPeriodic2dView = api;
  if (typeof globalThis === 'object' && globalThis) globalThis.__agPeriodic2dView = api;
  if (typeof window === 'object' && window) window.__agPeriodic2dView = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var EFF_K = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  function mkEff(s) { return mkObj(EFF_K, s.split('|')); }

  var GRP_K = ['nonmetal', 'noble', 'alkali', 'alkaline', 'metalloid', 'halogen', 'post-transition', 'transition', 'lanthanoid', 'actinoid'];
  var AUX_K = ['claude-opus', 'claude-sonnet', 'claude-haiku', 'flash', 'gpt-oss', 'codex'];
  function mkObj(ks, vs) { var o = {}; for (var i = 0; i < ks.length; i += 1) o[ks[i]] = vs[i]; return o; }
  function mkPack(a, eff, g, el, ax) {
    return {
      pickerAria: a[0], emptyTitle: a[1], closeAria: a[2], ctx512k: a[3], thinkAria: a[4],
      orchShort: '#0 ORCH', orchActive: a[5], orchTitle: a[6], orchLockedNote: a[7], orch1hNote: a[8],
      noTiersNote: a[9], grpPre: a[10], grpSuf: a[11], noModels: a[12], effLabels: eff,
      groups: mkObj(GRP_K, g), elSub: { 1: el[0], 2: el[1], 6: el[2], 10: el[3], 18: el[4] }, auxSub: mkObj(AUX_K, ax),
    };
  }

  var I18N_PACKS = {
    en: mkPack(
      ['Periodic Table Model Picker', 'Periodic Table', 'Close model picker (Esc)', '512K context', 'Thinking Level', '#0 ORCH · ACTIVE', 'Dual-core planning & 1H background execution', '#0 Orchestrator active · Planners only (click #0 to turn off)', '#0 Orchestrator active · 1H runs background steps (click #0 to turn off)', 'Adaptive reasoning · No thinking tiers', 'Group ', '', 'No live models detected'],
      mkEff('Off|Min|Low|Medium|High|Extra|Max'),
      ['Reactive Nonmetal', 'Noble Gas', 'Alkali Metal', 'Alkaline Earth', 'Metalloid', 'Halogen', 'Post-Transition', 'Transition Metal', 'Lanthanoid', 'Actinoid'],
      ['Fast lightweight reasoning & high throughput', 'Fast & efficient execution core', 'Deep reasoning & complex engineering', 'Low-latency multimodal & UI building', 'Balanced reasoning & visual verification'],
      ['Deep code audit, architecture & writing', 'Everyday coding & fast iteration', 'Lightweight low-latency assistant', 'Fast lightweight responses', 'General reasoning & open tasks', 'Focused code generation & refactoring']
    ),
    vi: mkPack(
      ["Trình chọn Model Bảng tuần hoàn","Bảng tuần hoàn","Đóng trình chọn model (Esc)","Context 512K","Mức độ suy nghĩ","#0 ORCH · BẬT","Lập kế hoạch lõi kép & chạy nền 1H","#0 Orchestrator đang bật · Chỉ dùng Planner (nhấp #0 để tắt)","#0 Orchestrator đang bật · 1H chạy tác vụ nền (nhấp #0 để tắt)","Suy luận thích ứng · Không chia mức suy nghĩ","Nhóm ","","Không phát hiện model nào"],
      mkEff("Off|Min|Low|Medium|High|Extra|Max"),
      ["Phi kim hoạt động","Khí hiếm","Kim loại kiềm","Kim loại kiềm thổ","Á kim","Halogen","Hậu chuyển tiếp","Kim loại chuyển tiếp","Lanthanoid","Actinoid"],
      ["Suy luận nhẹ, nhanh & thông lượng cao","Lõi thực thi nhanh và hiệu quả cao","Suy luận sâu & kỹ thuật phức tạp","Đa phương thức độ trễ thấp & dựng UI","Suy luận cân bằng & kiểm tra thị giác"],
      ["Rà soát code sâu, kiến trúc & soạn thảo","Lập trình hằng ngày & lặp nhanh","Trợ lý nhẹ, độ trễ thấp","Phản hồi nhẹ, cực nhanh","Suy luận tổng quát & tác vụ mở","Chuyên sinh code & tái cấu trúc"]
    ),
  };

  function normalizePeriodicLang(raw) {
    var s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!s || s === 'auto') return '';
    if (/^vi(?:$|-)/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';
    if (/^en(?:$|-)/.test(s) || s === 'english') return 'en';
    return '';
  }

  function resolveLocale(doc, rt) {
    try {
      var de = doc && doc.documentElement;
      var nA = normalizePeriodicLang((de && de.getAttribute && (de.getAttribute('data-ag-cs-lang') || de.getAttribute('lang'))) || '');
      if (nA) return nA;
      var nav = rt && 'navigator' in rt ? rt.navigator : typeof navigator !== 'undefined' ? navigator : null;
      var nN = normalizePeriodicLang((nav && nav.language) || '');
      if (nN) return nN;
    } catch (e) {}
    return 'en';
  }

  function getI18nPack(lang) { return I18N_PACKS[normalizePeriodicLang(lang) || 'en'] || I18N_PACKS.en; }
  function clearChildren(n) { if (!n) return; while (n.firstChild) n.removeChild(n.firstChild); }
  function sa(el, k, v) { var s = String(v); if (el.getAttribute(k) !== s) el.setAttribute(k, s); }
  function mkCloseSvg(doc, mkSvg) {
    var s = mkSvg(doc, 'svg', { width: '12', height: '12', viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': 'true' });
    s.appendChild(mkSvg(doc, 'path', { d: 'M3 3L9 9M9 3L3 9', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round' }));
    return s;
  }
  function auxCode(slot, fn) { return typeof fn === 'function' ? fn(slot.id, slot.title || slot.shortLabel) : String(slot.badgeCode || 'AX').slice(0, 2).toUpperCase(); }
  function fmtAuxBtn(slot, orch, pk, fn) { return slot.id === 'orchestrator' ? (orch ? pk.orchActive : pk.orchShort) : auxCode(slot, fn) + ' · ' + (slot.shortLabel || slot.title || 'Aux'); }
  function fmtAuxTitle(slot, orch, pk, fn) { return slot.id === 'orchestrator' ? (orch ? pk.orchActive : pk.orchShort) + ' · Orchestrator' : auxCode(slot, fn) + ' · ' + (slot.title || slot.shortLabel || 'Aux'); }
  function auxSub(slot, pk) { return !slot ? '' : slot.nativeDescription || (pk.auxSub && pk.auxSub[slot.id]) || slot.title || slot.shortLabel || ''; }
  function fmtCtx(tel, pk) { return tel && tel.available && tel.usedLabel && tel.maxLabel ? tel.usedLabel + ' / ' + tel.maxLabel : pk.ctx512k; }

  function createPeriodic2dView(opts) {
    var doc = opts.doc, rt = opts.root || (doc && doc.defaultView) || null;
    var cat = opts.catalog, sty = opts.styleApi, cb = opts.callbacks || {};
    var mkEl = sty.mkEl, mkSvg = sty.mkSvg;
    var reqRaf = rt && typeof rt.requestAnimationFrame === 'function' ? rt.requestAnimationFrame.bind(rt) : null;
    var cRaf = rt && typeof rt.cancelAnimationFrame === 'function' ? rt.cancelAnimationFrame.bind(rt) : null;
    var setT = rt && typeof rt.setTimeout === 'function' ? rt.setTimeout.bind(rt) : setTimeout;
    var clrT = rt && typeof rt.clearTimeout === 'function' ? rt.clearTimeout.bind(rt) : clearTimeout;

    var rootEl = sty.markPeriodicOwnedRoot(mkEl(doc, 'div', 'ag-pp2d-root'));
    rootEl.id = sty.ROOT_ID; sa(rootEl, 'id', sty.ROOT_ID); sa(rootEl, 'role', 'region');
    sa(rootEl, 'aria-modal', 'false'); sa(rootEl, 'data-picker-variant', 'standard');
    sa(rootEl, 'data-open', '0'); sa(rootEl, 'data-motion', 'standard');

    var drawerEl = mkEl(doc, 'div', 'ag-pp2d-drawer');
    var shellEl = mkEl(doc, 'div', 'ag-pp2d-shell');
    sa(shellEl, 'data-ag-cs-prism-box', '1');
    sa(shellEl, 'data-ag-cs-prism-reflect', 'top');
    var veilEl = mkEl(doc, 'div', 'ag-pp2d-veil'); sa(veilEl, 'aria-hidden', 'true');
    var spotEl = mkEl(doc, 'div', 'ag-pp2d-spot'); sa(spotEl, 'aria-hidden', 'true');
    var gridEl = mkEl(doc, 'div', 'ag-pp2d-grid'); sa(gridEl, 'role', 'grid');

    var wellEl = mkEl(doc, 'div', 'ag-pp2d-well'); sa(wellEl, 'data-testid', 'ag-pp-well');
    var wTitle = mkEl(doc, 'div', 'ag-pp2d-well-title'); sa(wTitle, 'data-testid', 'ag-pp-well-title');
    var wSub = mkEl(doc, 'div', 'ag-pp2d-well-sub muted'); sa(wSub, 'data-testid', 'ag-pp-well-sub');
    var effRow = mkEl(doc, 'div', 'ag-pp2d-effort-row');
    var effBar = mkEl(doc, 'div', 'ag-pp2d-effort-bar'); sa(effBar, 'role', 'radiogroup'); sa(effBar, 'data-testid', 'ag-pp-effort-bar');
    var effCur = mkEl(doc, 'span', 'ag-pp2d-effort-cursor'); sa(effCur, 'aria-hidden', 'true');
    var effNote = mkEl(doc, 'div', 'ag-pp2d-effort-note muted'); sa(effNote, 'data-testid', 'ag-pp-effort-note'); effNote.hidden = true;
    effRow.appendChild(effBar); effRow.appendChild(effNote);
    wellEl.appendChild(wTitle); wellEl.appendChild(wSub); wellEl.appendChild(effRow);
    gridEl.appendChild(wellEl);

    var els90 = cat && Array.isArray(cat.ELEMENTS_90) ? cat.ELEMENTS_90 : [];
    var cellByZ = new Map(), cellByRC = new Map(), rcByZ = new Map(), nearCells = [];
    var curMotion = 'standard', fxTimers = new Set(), spotRaf = 0, spotHideTm = 0, shellRect = null, pendX = 0, pendY = 0;
    var swapFlip = false, auxBtnByIdx = new Map();

    function trackTimer(fn, ms) {
      var id = setT(function () { fxTimers.delete(id); fn(); }, ms);
      fxTimers.add(id); return id;
    }
    function setPrismReflect(active) {
      if (active) { sa(shellEl, 'data-ag-cs-prism-box', '1'); sa(shellEl, 'data-ag-cs-prism-reflect', 'top'); }
      else { shellEl.removeAttribute('data-ag-cs-prism-box'); }
    }
    function clearNear() {
      for (var i = 0; i < nearCells.length; i += 1) nearCells[i].removeAttribute('data-near');
      nearCells.length = 0;
    }
    function updateNear(z, isBlind) {
      clearNear();
      if (curMotion !== 'ultra' || !isBlind || z === null || z === undefined) return;
      var pos = rcByZ.get(z);
      if (!pos) return;
      for (var dr = -1; dr <= 1; dr += 1) {
        for (var dc = -1; dc <= 1; dc += 1) {
          if (!dr && !dc) continue;
          var hit = cellByRC.get((pos.row + dr) + ':' + (pos.col + dc));
          if (!hit || hit.cell.getAttribute('data-available') === '1' || hit.cell.getAttribute('data-orch-locked') === '1') continue;
          sa(hit.cell, 'data-near', Math.abs(dr) + Math.abs(dc) === 1 ? '1' : '2');
          nearCells.push(hit.cell);
        }
      }
    }
    function cancelSpotRaf() { if (spotRaf && cRaf) cRaf(spotRaf); spotRaf = 0; }
    function clearSpotHide() { if (spotHideTm) { clrT(spotHideTm); fxTimers.delete(spotHideTm); spotHideTm = 0; } }
    function hideSpot(immediate) {
      cancelSpotRaf(); clearSpotHide(); shellRect = null; sty.setStyleVar(spotEl, '--p2-spot-op', '0');
      if (immediate) rootEl.removeAttribute('data-spot');
      else if (rootEl.getAttribute('data-spot') === '1') spotHideTm = trackTimer(function () { spotHideTm = 0; rootEl.removeAttribute('data-spot'); }, 190);
    }
    function flushSpot() {
      spotRaf = 0;
      if (curMotion !== 'ultra' || !shellRect) { hideSpot(true); return; }
      clearSpotHide(); sa(rootEl, 'data-spot', '1');
      sty.setStyleVar(spotEl, '--p2-mx', Math.round(pendX - shellRect.left) + 'px');
      sty.setStyleVar(spotEl, '--p2-my', Math.round(pendY - shellRect.top) + 'px');
      sty.setStyleVar(spotEl, '--p2-spot-op', '1');
    }
    function queueSpot(ev) {
      if (curMotion !== 'ultra' || !ev) return;
      if (!shellRect && typeof shellEl.getBoundingClientRect === 'function') shellRect = shellEl.getBoundingClientRect();
      if (!shellRect || shellRect.width <= 0) return;
      pendX = Number(ev.clientX) || 0; pendY = Number(ev.clientY) || 0;
      if (!spotRaf) { if (reqRaf) spotRaf = reqRaf(flushSpot); else flushSpot(); }
    }

    for (var i = 0; i < els90.length; i += 1) {
      (function (sl) {
        var c = mkEl(doc, 'button', 'ag-pp2d-cell is-blind'); c.type = 'button';
        sa(c, 'data-z', sl.z); sa(c, 'data-symbol', sl.symbol); sa(c, 'data-group', sl.group);
        sa(c, 'data-available', '0'); sa(c, 'data-orch-locked', '0'); sa(c, 'aria-label', sl.z + ' ' + sl.symbol + ' ' + sl.name);
        sty.setStyleVar(c, 'grid-column', String(sl.col)); sty.setStyleVar(c, 'grid-row', String(sl.row));
        c.appendChild(mkEl(doc, 'span', 'ag-pp2d-num', sl.numLabel || String(sl.z)));
        c.appendChild(mkEl(doc, 'span', 'ag-pp2d-sym', sl.symbol));
        var onH = function () {
          updateNear(sl.z, c.getAttribute('data-available') !== '1' && c.getAttribute('data-orch-locked') !== '1');
          if (cb.onElementHover) cb.onElementHover(sl.z);
        };
        c.addEventListener('pointerenter', onH); c.addEventListener('focus', onH);
        c.addEventListener('click', function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); if (cb.onElementClick) cb.onElementClick(sl.z); });
        cellByZ.set(sl.z, c); cellByRC.set(sl.row + ':' + sl.col, { cell: c, z: sl.z }); rcByZ.set(sl.z, { row: sl.row, col: sl.col });
        gridEl.appendChild(c);
      })(els90[i]);
    }
    gridEl.addEventListener('pointerenter', function (ev) {
      if (curMotion !== 'ultra') return;
      if (typeof shellEl.getBoundingClientRect === 'function') shellRect = shellEl.getBoundingClientRect();
      queueSpot(ev);
    });
    gridEl.addEventListener('pointermove', queueSpot);
    gridEl.addEventListener('pointerleave', function () { hideSpot(); clearNear(); if (cb.onHoverClear) cb.onHoverClear(); });

    var auxRail = mkEl(doc, 'div', 'ag-pp2d-aux-rail'); sa(auxRail, 'data-testid', 'ag-pp-aux-rail');
    var auxList = mkEl(doc, 'div', 'ag-pp2d-aux-list'), auxMeta = mkEl(doc, 'div', 'ag-pp2d-aux-meta');
    var closeBtn = mkEl(doc, 'button', 'ag-pp2d-close-btn');
    closeBtn.type = 'button'; sa(closeBtn, 'data-testid', 'ag-pp-close-btn'); closeBtn.appendChild(mkCloseSvg(doc, mkSvg));
    closeBtn.addEventListener('click', function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); if (cb.onClose) cb.onClose(); });
    auxMeta.appendChild(closeBtn); auxRail.appendChild(auxList); auxRail.appendChild(auxMeta);
    auxList.addEventListener('pointerleave', function () { if (cb.onHoverClear) cb.onHoverClear(); });
    shellEl.appendChild(veilEl); shellEl.appendChild(spotEl); shellEl.appendChild(gridEl); shellEl.appendChild(auxRail);
    drawerEl.appendChild(shellEl); rootEl.appendChild(drawerEl);

    var lastCellsSig = '', lastAuxSig = '', lastEffSig = '', lastCurKey = '', cursorRaf = 0, effBtns = new Map(), actEffBtn = null;

    function cancelCursorRaf() { if (cursorRaf && cRaf) cRaf(cursorRaf); cursorRaf = 0; }

    function measureCursorNow() {
      cursorRaf = 0;
      if (!actEffBtn || effBar.hidden) { lastCurKey = ''; effBar.removeAttribute('data-cursor-ready'); return; }
      var w = Number(actEffBtn.offsetWidth) || 0, x = Number(actEffBtn.offsetLeft) || 0;
      if (w <= 0) { lastCurKey = ''; effBar.removeAttribute('data-cursor-ready'); return; }
      var ins = Math.min(6, Math.floor(w * 0.16));
      var tx = x + ins, cw = Math.max(8, w - ins * 2), cKey = tx + ':' + cw;
      if (cKey === lastCurKey && effBar.getAttribute('data-cursor-ready') === '1') return;
      lastCurKey = cKey;
      sty.setStyleVar(effCur, 'transform', 'translateX(' + tx + 'px)');
      sty.setStyleVar(effCur, 'width', cw + 'px');
      sa(effBar, 'data-cursor-ready', '1');
    }

    function posCursor(btn, syncNow) {
      actEffBtn = btn || null;
      if (!actEffBtn || effBar.hidden) { cancelCursorRaf(); lastCurKey = ''; effBar.removeAttribute('data-cursor-ready'); return; }
      if (syncNow || !reqRaf) { cancelCursorRaf(); measureCursorNow(); return; }
      if (!cursorRaf) cursorRaf = reqRaf(measureCursorNow);
    }

    function syncCells(st) {
      var av = st.availableByZ, fu = st.fullAvailableByZ, orch = Boolean(st.orchLatched);
      var selZ = st.selectedAuxIndex === null ? st.selectedZ : null;
      var sig = (orch ? '1' : '0') + '|' + (selZ === null ? '' : selZ) + '|';
      if (av && av.size) av.forEach(function (_v, z) { sig += z + ','; });
      sig += '|';
      if (orch && fu && fu.size) fu.forEach(function (_v, z) { sig += z + ','; });
      if (sig === lastCellsSig) return;
      lastCellsSig = sig;
      var avIdx = 0;
      cellByZ.forEach(function (c, z) {
        var isAv = Boolean(av && av.has(z)), isLk = Boolean(orch && fu && fu.has(z) && !isAv), isSel = isAv && selZ === z;
        var keepPr = c.classList && c.classList.contains('is-press'), keepSh = c.classList && c.classList.contains('is-sheen');
        var cls = 'ag-pp2d-cell ' + (isAv ? 'is-avail' : isLk ? 'is-orch-locked' : 'is-blind') + (isSel ? ' is-selected' : '') + (keepPr ? ' is-press' : '') + (keepSh ? ' is-sheen' : '');
        if (c.className !== cls) c.className = cls;
        sa(c, 'data-available', isAv ? '1' : '0'); sa(c, 'data-orch-locked', isLk ? '1' : '0');
        if (isAv) {
          sty.setStyleVar(c, '--p2-stagger', Math.min(72, avIdx * 24) + 'ms'); avIdx += 1;
          c.removeAttribute('aria-disabled'); sa(c, 'aria-pressed', isSel ? 'true' : 'false');
        } else {
          sty.setStyleVar(c, '--p2-stagger', ''); sa(c, 'aria-disabled', 'true'); c.removeAttribute('aria-pressed');
        }
      });
    }

    function syncAux(st, pk) {
      var list = Array.isArray(st.effectiveAuxAll) ? st.effectiveAuxAll : [];
      var orch = Boolean(st.orchLatched), selA = st.selectedAuxIndex;
      var vis = [], sig = [st.lang, orch ? '1' : '0', String(selA)];
      for (var i = 0; i < list.length; i += 1) {
        var s = list[i];
        if (!s || !s.id || String(s.id).indexOf('blind-') === 0 || (!s.available && !s.orchLocked)) continue;
        vis.push({ slot: s, idx: i }); sig.push(s.id + ':' + (s.available ? 1 : 0) + ':' + (s.orchLocked ? 1 : 0));
      }
      var next = sig.join('|');
      if (next === lastAuxSig) return;
      lastAuxSig = next; auxBtnByIdx.clear(); clearChildren(auxList);
      for (var k = 0; k < vis.length; k += 1) {
        (function (sl, idx) {
          var isO = sl.id === 'orchestrator', isLk = Boolean(!isO && sl.orchLocked), isS = Boolean(!isO && sl.available && selA === idx);
          var b = mkEl(doc, 'button', 'ag-pp2d-aux-btn', fmtAuxBtn(sl, orch, pk, st.resolveAuxCode)); b.type = 'button';
          sa(b, 'data-aux-id', sl.id); sa(b, 'data-aux-index', idx); sa(b, 'data-available', sl.available ? '1' : '0'); sa(b, 'data-orch-locked', isLk ? '1' : '0');
          if (isO) { sa(b, 'data-latched', orch ? '1' : '0'); sa(b, 'aria-pressed', orch ? 'true' : 'false'); if (orch) b.classList.add('is-orch-latched'); }
          else if (isLk) { b.classList.add('is-orch-locked'); sa(b, 'aria-disabled', 'true'); }
          else { if (isS) b.classList.add('is-selected'); sa(b, 'aria-pressed', isS ? 'true' : 'false'); }
          var onAh = function () { clearNear(); if (cb.onAuxHover) cb.onAuxHover(idx); };
          b.addEventListener('pointerenter', onAh); b.addEventListener('focus', onAh);
          b.addEventListener('click', function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); if (cb.onAuxClick) cb.onAuxClick(idx); });
          auxBtnByIdx.set(idx, b); auxList.appendChild(b);
        })(vis[k].slot, vis[k].idx);
      }
    }

    function syncEffort(levels, actEff, note, pk, key) {
      if (note) { effRow.hidden = false; effBar.hidden = true; effNote.hidden = false; effNote.textContent = note; posCursor(null); return; }
      if (!Array.isArray(levels) || levels.length < 2) {
        effBar.hidden = true; posCursor(null);
        if (Array.isArray(levels) && levels.length === 1) { effRow.hidden = false; effNote.hidden = false; effNote.textContent = pk.noTiersNote; }
        else { effNote.hidden = true; effNote.textContent = ''; effRow.hidden = true; }
        return;
      }
      var wasHidden = effBar.hidden;
      effRow.hidden = false; effNote.hidden = true; effBar.hidden = false; sa(effBar, 'aria-label', pk.thinkAria);
      var sig = key + ':' + levels.map(function (lv) { return lv.effort; }).join(',');
      var rebuilt = sig !== lastEffSig;
      if (rebuilt) {
        lastEffSig = sig; lastCurKey = ''; effBtns.clear(); clearChildren(effBar);
        for (var i = 0; i < levels.length; i += 1) {
          (function (lv) {
            var b = mkEl(doc, 'button', 'ag-pp2d-effort-btn', (pk.effLabels && pk.effLabels[lv.effort]) || lv.label || lv.effort);
            b.type = 'button'; sa(b, 'role', 'radio'); sa(b, 'data-ag-pp-effort', lv.effort);
            b.addEventListener('click', function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); if (cb.onEffortClick) cb.onEffortClick(lv.effort); });
            effBtns.set(lv.effort, b); effBar.appendChild(b);
          })(levels[i]);
        }
        effBar.appendChild(effCur);
      }
      var prevBtn = actEffBtn;
      actEffBtn = null;
      effBtns.forEach(function (b, code) {
        var isA = code === actEff;
        var cls = isA ? 'ag-pp2d-effort-btn is-active' : 'ag-pp2d-effort-btn';
        if (b.className !== cls) b.className = cls;
        sa(b, 'aria-checked', isA ? 'true' : 'false');
        if (isA) actEffBtn = b;
      });
      if (rebuilt || wasHidden || actEffBtn !== prevBtn || effBar.getAttribute('data-cursor-ready') !== '1') posCursor(actEffBtn);
    }

    function syncWell(st, pk) {
      var ctxSuf = fmtCtx(st.telemetry, pk), orch = Boolean(st.orchLatched);
      var byZ = cat && cat.SLOT_BY_Z;
      if (st.hoveredZ !== null && (!st.availableByZ || !st.availableByZ.has(st.hoveredZ))) {
        var hs = byZ && byZ.get(st.hoveredZ);
        if (hs) {
          if (orch && st.fullAvailableByZ && st.fullAvailableByZ.has(st.hoveredZ)) {
            var le = st.fullAvailableByZ.get(st.hoveredZ);
            wTitle.textContent = hs.z + hs.symbol + ' · ' + ((le && le.baseName) || hs.name);
            wSub.textContent = ((pk.elSub && pk.elSub[hs.z]) || hs.name) + ' · ' + ctxSuf;
            syncEffort([], '', hs.z === 1 ? pk.orch1hNote : pk.orchLockedNote, pk, 'lock-' + hs.z);
          } else {
            wTitle.textContent = hs.numLabel + ' · ' + hs.symbol + ' · ' + hs.name;
            wSub.textContent = hs.mass + ' u · ' + pk.grpPre + hs.col + pk.grpSuf + ' · ' + ((pk.groups && pk.groups[hs.group]) || hs.group);
            syncEffort([], '', '', pk, 'blind-' + hs.z);
          }
          return;
        }
      }
      if (st.hoveredAuxIndex !== null && st.effectiveAuxAll && st.effectiveAuxAll[st.hoveredAuxIndex]) {
        var ha = st.effectiveAuxAll[st.hoveredAuxIndex];
        wTitle.textContent = fmtAuxTitle(ha, orch, pk, st.resolveAuxCode);
        if (ha.id === 'orchestrator') { wSub.textContent = pk.orchTitle + ' · ' + ctxSuf; syncEffort([], '', '', pk, 'aux-orch'); return; }
        wSub.textContent = auxSub(ha, pk) + ' · ' + ctxSuf;
        if (ha.orchLocked) syncEffort([], '', pk.orchLockedNote, pk, 'aux-lock-' + ha.id);
        else syncEffort(ha.levels, st.getEffortForAux(st.hoveredAuxIndex, ha), '', pk, 'aux-' + ha.id);
        return;
      }
      var fZ = st.hoveredZ !== null && st.availableByZ && st.availableByZ.has(st.hoveredZ) ? st.hoveredZ : (st.selectedAuxIndex === null ? st.selectedZ : null);
      if (fZ !== null && st.availableByZ && st.availableByZ.has(fZ)) {
        var en = st.availableByZ.get(fZ);
        var pre = orch ? (st.formatOrchElBadge ? st.formatOrchElBadge(fZ) : '0·' + fZ + en.symbol) : fZ + en.symbol;
        wTitle.textContent = orch ? pre + ' · Orchestrator (' + en.name + ' + 1H)' : pre + ' · ' + en.baseName;
        wSub.textContent = (orch ? pk.orchTitle : (pk.elSub && pk.elSub[fZ]) || en.name) + ' · ' + ctxSuf;
        syncEffort(en.levels, st.getEffortForZ(fZ, en), '', pk, 'el-' + fZ);
        return;
      }
      if (st.selectedAuxIndex !== null && st.effectiveAuxAll && st.effectiveAuxAll[st.selectedAuxIndex]) {
        var saSlot = st.effectiveAuxAll[st.selectedAuxIndex];
        var ap = orch ? (st.formatOrchAuxBadge ? st.formatOrchAuxBadge(saSlot.id, saSlot.shortLabel || saSlot.title) : '0·' + saSlot.shortLabel) : '';
        wTitle.textContent = orch ? ap + ' · Orchestrator (' + saSlot.title + ' + 1H)' : fmtAuxTitle(saSlot, orch, pk, st.resolveAuxCode);
        wSub.textContent = (orch ? pk.orchTitle : auxSub(saSlot, pk)) + ' · ' + ctxSuf;
        syncEffort(saSlot.levels, st.getEffortForAux(st.selectedAuxIndex, saSlot), '', pk, 'sel-aux-' + saSlot.id);
        return;
      }
      wTitle.textContent = pk.emptyTitle; wSub.textContent = pk.noModels; syncEffort([], '', '', pk, 'none');
    }

    function triggerEnterFx() {
      if (curMotion !== 'ultra') return;
      sa(rootEl, 'data-enter', '1');
      trackTimer(function () { rootEl.removeAttribute('data-enter'); }, 260);
    }

    function triggerSelectFx(kind, targetId) {
      if (curMotion === 'off' || curMotion === 'subtle') return;
      swapFlip = !swapFlip; wellEl.classList.remove('is-swap-a'); wellEl.classList.remove('is-swap-b');
      var swCls = swapFlip ? 'is-swap-a' : 'is-swap-b'; wellEl.classList.add(swCls);
      trackTimer(function () { wellEl.classList.remove(swCls); }, 160);

      var targetEl = kind === 'cell' ? cellByZ.get(targetId) : kind === 'aux' ? auxBtnByIdx.get(targetId) : null;
      if (targetEl) {
        targetEl.classList.remove('is-press'); targetEl.classList.add('is-press');
        trackTimer(function () { targetEl.classList.remove('is-press'); }, 240);
        if (curMotion === 'ultra') {
          var rip = mkEl(doc, 'span', 'ag-pp2d-ripple'); sa(rip, 'aria-hidden', 'true');
          targetEl.appendChild(rip); trackTimer(function () { sty.safeRemove(rip); }, 330);
          if (kind === 'cell') {
            targetEl.classList.remove('is-sheen'); targetEl.classList.add('is-sheen');
            trackTimer(function () { targetEl.classList.remove('is-sheen'); }, 300);
          }
        }
      }
    }

    function stopFx() {
      hideSpot(true); clearNear(); cancelCursorRaf();
      fxTimers.forEach(function (id) { clrT(id); });
      fxTimers.clear(); rootEl.removeAttribute('data-enter'); rootEl.removeAttribute('data-spot');
    }

    function sync(st) {
      var pk = getI18nPack(st.lang), pf = st.profile || { id: 'obsidian-dark', theme: 'dark', accent: 'follow', corners: 'balanced', isMono: false };
      var nextM = st.motionTier || 'standard';
      if (nextM !== curMotion) { curMotion = nextM; if (curMotion !== 'ultra') { hideSpot(true); clearNear(); rootEl.removeAttribute('data-enter'); } }
      sa(rootEl, 'aria-label', pk.pickerAria); sa(rootEl, 'data-motion', curMotion);
      sa(rootEl, 'data-kit', pf.id); sa(rootEl, 'data-theme', pf.theme);
      sa(rootEl, 'data-accent', pf.accent || 'follow'); sa(rootEl, 'data-corners', pf.corners || 'balanced');
      sa(rootEl, 'data-mono', pf.isMono ? '1' : '0'); sa(rootEl, 'data-orch-latched', st.orchLatched ? '1' : '0');
      sa(rootEl, 'data-compact', st.compactTier || 'wide'); sa(rootEl, 'data-short-viewport', st.shortViewport ? '1' : '0');
      var actZ = st.hoveredZ !== null && st.availableByZ && st.availableByZ.has(st.hoveredZ) ? st.hoveredZ : (st.selectedAuxIndex === null && st.selectedZ !== null && st.availableByZ && st.availableByZ.has(st.selectedZ) ? st.selectedZ : null);
      var actAux = Boolean((st.hoveredAuxIndex !== null && st.effectiveAuxAll && st.effectiveAuxAll[st.hoveredAuxIndex] && st.effectiveAuxAll[st.hoveredAuxIndex].id !== 'orchestrator') || (st.hoveredZ === null && st.hoveredAuxIndex === null && st.selectedAuxIndex !== null));
      if (actZ !== null) sa(rootEl, 'data-active-z', actZ); else rootEl.removeAttribute('data-active-z');
      if (actAux) sa(rootEl, 'data-active-kind', 'aux'); else rootEl.removeAttribute('data-active-kind');
      sa(closeBtn, 'aria-label', pk.closeAria); closeBtn.title = pk.closeAria;
      syncCells(st); syncAux(st, pk); syncWell(st, pk);
    }

    return {
      rootEl: rootEl, drawerEl: drawerEl, shellEl: shellEl, gridEl: gridEl, wellEl: wellEl, spotEl: spotEl, cellByZ: cellByZ,
      sync: sync, setPrismReflect: setPrismReflect, triggerEnterFx: triggerEnterFx, triggerSelectFx: triggerSelectFx, stopFx: stopFx,
      refreshCursor: function (syncNow) { shellRect = null; lastCurKey = ''; posCursor(actEffBtn, Boolean(syncNow)); },
      destroy: function () { setPrismReflect(false); stopFx(); sty.safeRemove(rootEl); cellByZ.clear(); cellByRC.clear(); rcByZ.clear(); auxBtnByIdx.clear(); effBtns.clear(); actEffBtn = null; lastCellsSig = ''; lastAuxSig = ''; lastEffSig = ''; lastCurKey = ''; },
    };
  }

  function classifyDirectAuxBadge(rawLbl, mid, oFn) {
    var h = (String(rawLbl || '') + ' ' + String(mid || '')).toLowerCase();
    if (!h.trim()) return null;
    if (/orchestrator/.test(h)) return { kind: 'aux', auxId: 'orchestrator', shortLabel: oFn ? oFn() : '0·6C', miniKey: 'orchestrator' };
    if (/\bopus\b/.test(h)) return { kind: 'aux', auxId: 'claude-opus', shortLabel: 'OP', miniKey: 'claude' };
    if (/\bsonnet\b/.test(h)) return { kind: 'aux', auxId: 'claude-sonnet', shortLabel: 'SN', miniKey: 'claude' };
    if (/\bhaiku\b/.test(h)) return { kind: 'aux', auxId: 'claude-haiku', shortLabel: 'HK', miniKey: 'claude' };
    if (/\b(?:claude|anthropic)\b/.test(h)) return { kind: 'aux', auxId: 'claude-sonnet', shortLabel: 'CL', miniKey: 'claude' };
    if (/\bflash\b/.test(h)) return { kind: 'aux', auxId: 'flash', shortLabel: 'FL', miniKey: 'flash' };
    if (/\bcodex\b/.test(h)) return { kind: 'aux', auxId: 'codex', shortLabel: 'CX', miniKey: 'gpt' };
    if (/\b(?:gpt|openai)\b|\bo[134](?:-[a-z0-9]+)?\b/.test(h)) return { kind: 'aux', auxId: 'gpt-oss', shortLabel: 'GP', miniKey: 'gpt' };
    return null;
  }

  function placeMiniBadge(btn, badge) {
    var g = typeof btn.querySelector === 'function' ? btn.querySelector('[data-testid="model-selector-icon"]') : null;
    if (g && g.parentNode === btn && typeof btn.insertBefore === 'function') {
      if (badge.parentNode !== btn || g.nextSibling !== badge) { if (g.nextSibling) btn.insertBefore(badge, g.nextSibling); else btn.appendChild(badge); }
      return;
    }
    if (typeof btn.insertBefore === 'function' && btn.firstChild) { if (btn.firstChild !== badge) btn.insertBefore(badge, btn.firstChild); return; }
    if (badge.parentNode !== btn && typeof btn.appendChild === 'function') btn.appendChild(badge);
  }

  return {
    I18N_PACKS: I18N_PACKS, normalizePeriodicLang: normalizePeriodicLang, resolveLocale: resolveLocale,
    getI18nPack: getI18nPack, createPeriodic2dView: createPeriodic2dView,
    classifyDirectAuxBadge: classifyDirectAuxBadge, placeMiniBadge: placeMiniBadge,
  };
});
