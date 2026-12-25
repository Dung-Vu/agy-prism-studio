// AGY Prism Studio -- Ch25 Composer Drafts Stateless DOM & Text Helpers
// Stateless editor read/write, plain-text normalization, scope resolution, and split-pane detection
(function (root) {
  'use strict';
  var G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
  if (!G) return;

  var MAX_CLIENT_TEXT = 32768;
  var SCOPE_RE = /^[A-Za-z0-9._:@+%\/-]{1,256}$/;

  // @host-compat composerEditor
  var ROOT_SEL = '[id="antigravity.agentSidePanelInputBox"],[data-testid="agent-input-box"]';
  var ED_SEL = '[data-lexical-editor="true"],[contenteditable="true"],textarea';
  var PANE_SEL = '[data-testid="conversation-view"],.conversation-view,.agy-conversation,[data-testid="chat-panel"],[data-tiling-pane]';
  var EXCL_SEL = '[data-side-panel-focus-scope="true"],[data-testid="side-question-panel"],[data-testid="side-question-tab-conversation"],[data-testid="subagent-tab-conversation"],[data-testid="subagent-tab-composer"],[role="dialog"],[aria-modal="true"],[data-ag-owned="1"],[data-ag-prism-sidebar-owned="1"],[data-ag-prism-omni-owned="1"]';
  var CASCADE_SEL = '[data-cascade-id]';
  var PROJECT_ATTRS = ['data-project-id', 'data-workspace-id'];
  var BLOCK_TAGS = { P: 1, DIV: 1, LI: 1, BLOCKQUOTE: 1, PRE: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1 };

  var isFn = (val) => typeof val === 'function';
  var isStr = (val) => typeof val === 'string';
  var closestSafe = (el, sel) => (el && el.closest ? el.closest(sel) : null);
  var isExcluded = (el) => Boolean(closestSafe(el, EXCL_SEL));
  var getAttr = (el, key) => String((el && el.getAttribute && el.getAttribute(key)) || '').trim();
  var isLexAttr = (el) => getAttr(el, 'data-lexical-editor') === 'true';
  var normNewlines = (text) => String(text).replace(/\r\n?/g, '\n');
  var pickCtor = (win, name) => (win && win[name]) || G[name] || null;
  var findLexCmd = (lx, n) => { for (var k of (lx?._commands?.keys?.() || [])) if (k?.type === n) return k; return null; };
  var lxUpd = (lx, fn) => (isFn(lx?.update) ? lx.update(fn, { discrete: true }) : fn());
  var lxCmd = (lx, n, a) => { var c = findLexCmd(lx, n); return c ? lx.dispatchCommand(c, a) : 0; };
  var selectEdRange = (doc, ed, collapse) => {
    if (!doc || !isFn(doc.createRange) || !isFn(doc.getSelection)) return;
    var sel = doc.getSelection(), rng = sel && isFn(sel.removeAllRanges) && isFn(sel.addRange) ? doc.createRange() : null;
    if (rng) { rng.selectNodeContents(ed); if (collapse && isFn(rng.collapse)) rng.collapse(false); sel.removeAllRanges(); sel.addRange(rng); }
  };
  function focusSafe(el) {
    try { el.focus({ preventScroll: true }); } catch { try { el.focus(); } catch {} }
  }

  function isVisible(el) {
    if (!el || el.hidden === true || el.isConnected === false) return false;
    var st = el.style;
    if (st && (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0')) return false;
    return !closestSafe(el, '[hidden],.hidden');
  }

  function extractBlockPlainText(rootNode) {
    var out = '';
    var walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) { out += String(node.textContent || node.nodeValue || ''); return; }
      var tag = String(node.tagName || '').toUpperCase();
      if (tag === 'BR') { out += '\n'; return; }
      var kids = node.childNodes;
      if (!kids || !kids.length) return;
      for (var idx = 0; idx < kids.length; idx++) {
        var child = kids[idx], childTag = String((child && child.tagName) || '').toUpperCase();
        var isBlk = Boolean(child && child.nodeType !== 3 && BLOCK_TAGS[childTag]);
        if (isBlk && out.length > 0 && out.charAt(out.length - 1) !== '\n') out += '\n';
        walk(child);
        if (isBlk && idx + 1 < kids.length && out.charAt(out.length - 1) !== '\n') out += '\n';
      }
    };
    walk(rootNode);
    return out;
  }

  var readEditorPlainText = (ed) => {
    if (!ed) return '';
    if (isStr(ed.value)) return normNewlines(ed.value);
    var d = normNewlines(ed.childNodes && ed.childNodes.length ? extractBlockPlainText(ed) : ed.textContent || ''), lx = ed.__lexicalTextContent;
    return isStr(lx) && (!isEmptyText(lx) || isEmptyText(d)) ? normNewlines(lx) : d;
  };

  function stripForSave(text) {
    var norm = normNewlines(text == null ? '' : text).replace(/\u0000/g, '');
    return norm.length > MAX_CLIENT_TEXT ? norm.slice(0, MAX_CLIENT_TEXT) : norm;
  }

  function isEmptyText(text) {
    return String(text || '').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim() === '';
  }

  function sanitizeScopeId(raw) {
    var trimmed = String(raw == null ? '' : raw).trim();
    return (!trimmed || trimmed.length > 256 || /[\u0000\r\n]/.test(trimmed) || !SCOPE_RE.test(trimmed)) ? '' : trimmed;
  }

  function safeLocation(win, doc) {
    var loc = (win && win.location) || (doc && doc.location) || null;
    return loc ? { pathname: String(loc.pathname || ''), hash: String(loc.hash || ''), search: String(loc.search || '') } : null;
  }

  function parseQuery(raw) {
    try {
      var queryText = String(raw || '');
      if (!queryText) return null;
      if (queryText.charAt(0) === '#') queryText = queryText.slice(1);
      var qIdx = queryText.indexOf('?');
      if (qIdx >= 0) queryText = queryText.slice(qIdx + 1);
      return (!queryText || typeof URLSearchParams !== 'function') ? null : new URLSearchParams(queryText);
    } catch { return null; }
  }

  function findUniqueAttr(list, attr) {
    var unique = '', node = null, dup = false;
    for (var idx = 0; idx < list.length; idx++) {
      if (isExcluded(list[idx])) continue;
      var val = getAttr(list[idx], attr);
      if (!val) continue;
      if (!unique) { unique = val; node = list[idx]; }
      else if (unique === val) dup = true;
      else return { val: '', node: null };
    }
    return { val: unique, node: dup ? null : node };
  }

  function pickLocalAttr(el, rootEl, attr) {
    var sel = '[' + attr + ']';
    var direct = getAttr(el, attr) || getAttr(closestSafe(el, sel), attr) ||
      getAttr(rootEl, attr) || getAttr(closestSafe(rootEl, sel), attr);
    if (direct) return direct;
    var pane = closestSafe(el, PANE_SEL) || closestSafe(rootEl, PANE_SEL) || null;
    if (!pane || isExcluded(pane)) return '';
    return getAttr(pane, attr) || (isFn(pane.querySelectorAll) ? findUniqueAttr(pane.querySelectorAll(sel), attr).val : '');
  }

  function resolveDraftScopeKey(doc, win, rootEl, edEl, totalCount, cachedDocCid, docOut) {
    var count = typeof totalCount === 'number' ? totalCount : 1;
    var localCid = sanitizeScopeId(pickLocalAttr(edEl, rootEl, 'data-cascade-id'));
    if (localCid) return 'c:' + localCid;
    for (var pIdx = 0; pIdx < PROJECT_ATTRS.length; pIdx++) {
      var localPid = sanitizeScopeId(pickLocalAttr(edEl, rootEl, PROJECT_ATTRS[pIdx]));
      if (localPid) return 'home:' + localPid;
    }
    if (count !== 1) return '';

    var loc = safeLocation(win, doc);
    if (loc) {
      var match = /\/c\/([a-zA-Z0-9_-]+)/.exec(loc.pathname + loc.hash);
      var urlCid = match ? sanitizeScopeId(match[1]) : '';
      if (urlCid) return 'c:' + urlCid;
    }
    var cleanDocCid = '';
    if (cachedDocCid) {
      cleanDocCid = sanitizeScopeId(cachedDocCid);
    } else if (cachedDocCid !== false && doc && isFn(doc.querySelectorAll)) {
      var hit = findUniqueAttr(doc.querySelectorAll(CASCADE_SEL), 'data-cascade-id');
      cleanDocCid = sanitizeScopeId(hit.val);
      if (cleanDocCid && docOut) { docOut.cid = cleanDocCid; docOut.node = hit.node; }
    }
    if (cleanDocCid) return 'c:' + cleanDocCid;
    var project = '';
    if (loc) {
      for (var qi = 0; qi < 2; qi++) {
        var params = parseQuery(qi === 0 ? loc.search : loc.hash);
        if (params) {
          project = params.get('project') || params.get('workspace') || params.get('folder') || '';
          if (project) break;
        }
      }
    }
    if (!project && doc && isFn(doc.querySelector)) {
      for (var attrIdx = 0; attrIdx < PROJECT_ATTRS.length; attrIdx++) {
        var host = doc.querySelector('[' + PROJECT_ATTRS[attrIdx] + ']');
        if (host && !isExcluded(host)) {
          project = getAttr(host, PROJECT_ATTRS[attrIdx]);
          if (project) break;
        }
      }
    }
    var pid = sanitizeScopeId(project);
    return pid ? 'home:' + pid : '';
  }

  function findComposers(doc) {
    var out = [], seen = new Set();
    if (!doc || !isFn(doc.querySelectorAll)) return out;
    var roots = doc.querySelectorAll(ROOT_SEL);
    for (var idx = 0; idx < roots.length; idx++) {
      var rootEl = roots[idx];
      if (!rootEl || isExcluded(rootEl)) continue;
      var editors = rootEl.querySelectorAll(ED_SEL);
      for (var edIdx = 0; edIdx < editors.length; edIdx++) {
        var ed = editors[edIdx];
        if (ed && !seen.has(ed) && !isExcluded(ed) && (isVisible(ed) || ed === doc.activeElement)) {
          seen.add(ed);
          out.push({ rootEl: rootEl, editor: ed });
        }
      }
    }
    return out;
  }

  function findComposer(doc) { return findComposers(doc)[0] || null; }

  function wrMl(doc, ed, text, keep) {
    if (!keep) while (ed.firstChild) ed.removeChild(ed.firstChild);
    for (var ln of text.split('\n')) {
      var p = doc.createElement('p');
      p.appendChild(ln === '' ? doc.createElement('br') : doc.createTextNode(ln));
      ed.appendChild(p);
    }
  }

  function allowAndFocus(win, doc, ed) {
    try { ((win && win.__agPrismStrictInputFocus) || G.__agPrismStrictInputFocus)?.allowReturnFocus?.(doc, ed, 320); } catch {}
    focusSafe(ed);
  }

  function collapseEnd(win, doc, ed) {
    selectEdRange(doc, ed, true);
    try { evOut(win, doc, 'selectionchange'); } catch {}
  }

  function makePaste(win, ed, fillFn) {
    var DT = pickCtor(win, 'DataTransfer'), CEv = pickCtor(win, 'ClipboardEvent');
    if (!DT || !CEv || !isFn(ed.dispatchEvent)) return null;
    var dt = new DT();
    if (fillFn(dt) === false) return null;
    var ev = new CEv('paste', { bubbles: true, cancelable: true, clipboardData: dt });
    if (ev.clipboardData !== dt) { try { Object.defineProperty(ev, 'clipboardData', { value: dt, configurable: true }); } catch {} }
    ed.dispatchEvent(ev);
    return ev;
  }

  function evOut(w, el, tp, ct, init) { var C = pickCtor(w, ct || 'Event') || pickCtor(w, 'Event'); if (C && isFn(el?.dispatchEvent)) el.dispatchEvent(new C(tp, init || { bubbles: true })); }
  function exLn(d, s) {
    if (!isFn(d?.execCommand)) return false;
    try {
      var ls = s.split('\n'), i = 0;
      for (; i < ls.length; i++) {
        if (i > 0 && !d.execCommand('insertLineBreak', false, '')) break;
        if (ls[i] !== '' && !d.execCommand('insertText', false, ls[i])) break;
      }
      return i === ls.length;
    } catch { return false; }
  }
  function setInp(w, ed, nv, c) {
    var ok = 0;
    try { var d = Object.getOwnPropertyDescriptor(w?.['HTML' + (/^I/i.test(ed.tagName) ? 'Input' : 'TextArea') + 'Element']?.prototype, 'value'); if (d?.set) { d.set.call(ed, nv); ok = 1; } } catch {}
    if (!ok) ed.value = nv;
    try { ed.selectionStart = ed.selectionEnd = c; } catch {}
    evOut(w, ed, 'input');
  }

  function pasteDom(w, d, ed, p) {
    var ev = makePaste(w, ed, (dt) => isFn(dt.setData) && dt.setData('text/plain', p));
    return Boolean((ev && ev.defaultPrevented && p !== '') || exLn(d, p));
  }

  function writeEditorPlainText(w, d, ed, text, opts) {
    if (!ed || !isStr(text)) return false;
    try {
      if (isStr(ed.value)) { setInp(w, ed, text, text.length); return true; }
      var ua = Boolean(opts?.user);
      if (ua) allowAndFocus(w, d, ed);
      var pa = d.activeElement || null, isOt = (el) => Boolean(el && el !== ed && el !== d.body && el !== d.documentElement);
      var lex = ed.__lexicalEditor, isLx = Boolean(isLexAttr(ed) || ed.dataset?.lexicalEditor === 'true' || ('__lexicalTextContent' in ed));
      var nm = normNewlines(text), em = isEmptyText(nm), ok = false, df = false;
      var sfs = () => { if (pa !== ed && isFn(ed.focus)) { df = true; focusSafe(ed); } selectEdRange(d, ed, false); };
      var rfc = () => { if (ua) return; if (isOt(pa) && isFn(pa.focus)) { if (d.activeElement === ed) focusSafe(pa); } else if ((df || (pa !== ed && d.activeElement === ed)) && isFn(ed.blur)) try { ed.blur(); } catch {} };
      if (ua || !isOt(pa)) {
        if (isLx) {
          var ht = (c) => em ? isEmptyText(c) : (c === nm || c.indexOf(nm) >= 0);
          var rEx = () => { if (!isFn(d.execCommand)) return false; try { sfs(); if (!em) return exLn(d, nm); try { d.execCommand('selectAll', false); } catch {} d.execCommand('delete', false); return ht(readEditorPlainText(ed)); } catch { return false; } };
          var pAcc = false;
          if (em) {
            if (lex && isFn(lex.dispatchCommand)) try {
              sfs(); focusSafe(lex);
              lxUpd(lex, () => {
                lxCmd(lex, 'CLEAR_EDITOR_COMMAND');
                if (!ht(readEditorPlainText(ed))) { lxCmd(lex, 'SELECT_ALL_COMMAND'); lxCmd(lex, 'REMOVE_TEXT_COMMAND'); }
                if (!ht(readEditorPlainText(ed))) lxCmd(lex, 'CONTROLLED_TEXT_INSERTION_COMMAND', '');
              });
              ok = ht(readEditorPlainText(ed));
            } catch {}
            if (!ok) ok = rEx();
          } else {
            try { var pe = makePaste(w, ed, (dt) => { if (isFn(dt.setData)) dt.setData('text/plain', text); sfs(); return 1; }); if (pe) { if (ht(readEditorPlainText(ed))) ok = true; else if (pe.defaultPrevented) { ok = true; pAcc = true; } } } catch {}
            if (!ok && rEx()) ok = true;
          }
          rfc();
          if (pAcc && !em && isFn(d.execCommand)) Promise.resolve().then(() => { if (ed.isConnected === false || ht(readEditorPlainText(ed))) return; var ca = d.activeElement || null; if (isOt(ca)) return; pa = ca; df = false; rEx(); rfc(); });
        } else try { if (isFn(d.execCommand) && isFn(d.createRange) && isFn(d.getSelection)) { sfs(); if (d.execCommand('insertText', false, text)) ok = true; rfc(); } } catch {}
      }
      if (!ok) {
        if (em && lex) return false;
        if (text.indexOf('\n') >= 0 && isFn(d.createElement) && isFn(d.createTextNode) && isFn(ed.appendChild) && isFn(ed.removeChild)) wrMl(d, ed, text); else ed.textContent = text;
        if (!lex && '__lexicalTextContent' in ed) try { ed.__lexicalTextContent = text; } catch {}
        evOut(w, ed, 'input', 'InputEvent', { bubbles: true, data: text, inputType: 'insertReplacementText' });
      }
      return true;
    } catch { return false; }
  }

  function writePlainAt(w, d, ed, t, ap, sr) {
    if (!ed || !isStr(t) || !t) return false;
    try {
      allowAndFocus(w, d, ed);
      var n = normNewlines(t), p = n;
      if (ap) { var cur = readEditorPlainText(ed); p = (isEmptyText(cur) ? '' : /\n\n$/.test(cur) || /^\n/.test(n) ? '' : /\n$/.test(cur) ? '\n' : '\n\n') + n; }
      if (isStr(ed.value)) {
        var v = String(ed.value || ''), a = ap ? v.length : (ed.selectionStart ?? v.length), b = ap ? v.length : (ed.selectionEnd ?? a);
        if (!ap && isFn(ed.setRangeText)) { ed.setRangeText(p, a, b, 'end'); evOut(w, ed, 'input'); }
        else setInp(w, ed, v.slice(0, a) + p + v.slice(b), a + p.length);
        return true;
      }
      var sel = d?.getSelection?.() || w?.getSelection?.() || null;
      if (ap) collapseEnd(w, d, ed);
      else if (sr && sel?.removeAllRanges && (!ed.contains || ed.contains(sr.startContainer))) { try { sel.removeAllRanges(); sel.addRange(sr); evOut(w, d, 'selectionchange'); } catch {} }
      else if (sel && (!sel.rangeCount || (ed.contains && !ed.contains(sel.getRangeAt(0).startContainer)))) collapseEnd(w, d, ed);
      var lx = !ap && ed.__lexicalEditor;
      if (findLexCmd(lx, 'CONTROLLED_TEXT_INSERTION_COMMAND')) { var hd = 0; lxUpd(lx, () => { hd = lxCmd(lx, 'CONTROLLED_TEXT_INSERTION_COMMAND', p); }); if (hd) return true; }
      if (pasteDom(w, d, ed, p)) return true;
      if (!ap && sel?.rangeCount > 0 && d?.createTextNode) {
        var rng = sel.getRangeAt(0), tn = rng.deleteContents && rng.insertNode && d.createTextNode(p);
        if (tn) { rng.deleteContents(); rng.insertNode(tn); if (rng.setStartAfter) { rng.setStartAfter(tn); rng.collapse(true); sel.removeAllRanges(); sel.addRange(rng); } evOut(w, ed, 'input', 'InputEvent', { bubbles: true, data: p, inputType: 'insertFromPaste' }); return true; }
      }
      if (d?.createElement && p.indexOf('\n') >= 0 && ed.appendChild) wrMl(d, ed, p, true);
      else if (d?.createTextNode && ed.appendChild) ed.appendChild(d.createTextNode(p));
      else ed.textContent = String(ed.textContent || '') + p;
      evOut(w, ed, 'input', 'InputEvent', { bubbles: true, data: p, inputType: 'insertText' });
      return true;
    } catch { return false; }
  }
  function insertOrReplaceEditorPlainText(w, d, e, t, r) { return writePlainAt(w, d, e, t, false, r); }
  function appendEditorPlainText(w, d, e, t) { return writePlainAt(w, d, e, t, true, null); }

  var domApi = {
    readEditorPlainText: readEditorPlainText, writeEditorPlainText: writeEditorPlainText,
    appendEditorPlainText: appendEditorPlainText, insertOrReplaceEditorPlainText: insertOrReplaceEditorPlainText,
    stripForSave: stripForSave, isEmptyText: isEmptyText, sanitizeScopeId: sanitizeScopeId,
    safeLocation: safeLocation, resolveDraftScopeKey: resolveDraftScopeKey,
    findComposers: findComposers, findComposer: findComposer, isVisible: isVisible, isExcluded: isExcluded,
  };
  G.__agPrismComposerDraftsDom = domApi;
  if (typeof window !== 'undefined' && window && window !== G) window.__agPrismComposerDraftsDom = domApi;
  if (typeof module === 'object' && module.exports) module.exports = domApi;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
