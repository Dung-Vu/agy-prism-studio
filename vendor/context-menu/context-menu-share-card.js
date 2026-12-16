// AGY Prism Studio -- Ch16 Markdown Export, Code Save, Image Helpers & Clipboard Diff (vendor/context-menu/context-menu-share-card.js)
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
  if (!G) return;

  const PORTAL_ID = 'ag-prism-overlay-portal';
  const STYLE_ID = 'ag-prism-share-card-css';
  const NO_TR_ATTRS = [
    ['translate', 'no'], ['data-no-translate', 'true'], ['data-ag-localization-skip', 'true'],
    ['data-agy-no-translate', 'true'], ['data-antigravity-zh-skip', '1'],
    ['data-ag-no-i18n', ''], ['data-agi18n-ignore', 'true'], ['data-ag-owned', '1'],
  ];

  const MODAL_CSS = [
    '.ag-prism-share-backdrop{position:fixed;inset:0;z-index:9994;display:flex;align-items:center;justify-content:center;padding:24px;background:color-mix(in srgb,var(--ag-prism-bg-canvas,#0e0e11) 62%,transparent);backdrop-filter:blur(10px);pointer-events:auto;}',
    '.ag-prism-share-dialog{position:relative;width:min(880px,94vw);max-height:88vh;display:flex;flex-direction:column;border-radius:16px;background:var(--ag-prism-bg-elevated,#16161b);border:1px solid var(--ag-prism-border-default,rgba(255,255,255,0.12));box-shadow:var(--ag-prism-shadow-popover,0 18px 48px rgba(0,0,0,0.45)),inset 0 1px 0 var(--ag-prism-glass-sheen,rgba(255,255,255,0.08));color:var(--ag-prism-text-primary,#f4f4f6);font-family:var(--ag-prism-font-sans,system-ui,sans-serif);}',
    '.ag-prism-share-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;border-bottom:1px solid var(--ag-prism-border-subtle,rgba(255,255,255,0.07));}',
    '.ag-prism-share-title{font-size:14px;font-weight:600;line-height:1.3;}',
    '.ag-prism-share-sub{font-size:12px;color:var(--ag-prism-text-muted,#8b8e9b);margin-top:2px;}',
    '.ag-prism-share-preview{overflow:auto;border-radius:12px;background:var(--ag-prism-bg-surface,#111115);padding:12px;display:flex;justify-content:center;align-items:flex-start;}',
    '.ag-prism-share-btn{appearance:none;border:0;border-radius:8px;padding:6px 10px;font-size:12px;line-height:1.2;cursor:pointer;background:transparent;color:var(--ag-prism-text-secondary,#b8bbc6);transition:background 140ms ease,color 140ms ease;}',
    '.ag-prism-share-btn:hover{background:var(--ag-prism-bg-hover,rgba(255,255,255,0.08));color:var(--ag-prism-text-primary,#fff);}',
    '.ag-prism-diff-modal-list{overflow:auto;padding:12px 18px;font-family:var(--ag-prism-font-mono,ui-monospace,monospace);font-size:12px;line-height:1.55;}',
    '.ag-prism-diff-modal-row{display:grid;grid-template-columns:40px 18px 1fr;gap:8px;padding:1px 8px;border-radius:4px;white-space:pre-wrap;word-break:break-word;}',
    '.ag-prism-diff-modal-row[data-type="add"]{background:color-mix(in srgb,var(--ag-prism-status-success,#34d399) 10%,transparent);}',
    '.ag-prism-diff-modal-row[data-type="del"]{background:color-mix(in srgb,var(--ag-prism-status-error,#f87171) 10%,transparent);}',
  ].join('');

  const t = (lang, key, vars) => G.__agPrismContextMenuI18n?.t?.(lang, key, vars) || key;

  function markOwned(el) {
    if (el?.setAttribute) for (const [k, v] of NO_TR_ATTRS) el.setAttribute(k, v);
    return el;
  }

  function mk(doc, tag, cls, text, ...kids) {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    for (const k of kids) if (k) el.appendChild(k);
    return el;
  }

  function ensureModalStyles(doc) {
    if (!doc?.createElement) return;
    let st = doc.getElementById?.(STYLE_ID);
    if (!st) {
      st = markOwned(doc.createElement('style'));
      st.id = STYLE_ID;
      st.textContent = MODAL_CSS;
      (doc.head || doc.documentElement || doc.body)?.appendChild?.(st);
    } else if (st.textContent !== MODAL_CSS) st.textContent = MODAL_CSS;
  }

  function ensurePortal(doc) {
    if (!doc?.body) return null;
    let p = doc.getElementById?.(PORTAL_ID);
    if (!p && doc.createElement) {
      p = markOwned(doc.createElement('div'));
      p.id = PORTAL_ID;
      if (p.style) p.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9990;contain:layout style';
      doc.body.appendChild(p);
    }
    return p || doc.body;
  }

  function cleanExportText(raw) {
    return String(raw ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function exportTurnsToMarkdown(turns, opts = {}) {
    const list = Array.isArray(turns) ? turns : [];
    const lang = opts.lang || 'en';
    const parts = [];
    for (const turn of list) {
      if (!turn || typeof turn !== 'object') continue;
      const role = turn.role === 'user' ? t(lang, 'userRole') : t(lang, 'assistantRole');
      const chunks = [turn.title ? `## ${role} - ${cleanExportText(turn.title)}` : `## ${role}`];
      const body = cleanExportText(turn.markdown || turn.text || '');
      if (body) chunks.push(body);
      for (const blk of Array.isArray(turn.codeBlocks) ? turn.codeBlocks : []) {
        const code = cleanExportText(blk?.code || '');
        if (!code || (body && body.includes(code))) continue;
        chunks.push('```' + String(blk?.lang || '').replace(/[^a-zA-Z0-9_+-]/g, '') + '\n' + code + '\n```');
      }
      for (const img of Array.isArray(turn.images) ? turn.images : []) {
        const nm = String(img?.name || img?.alt || 'image').replace(/[[\]()\r\n]/g, '').slice(0, 80);
        chunks.push(`![${nm}](image:${nm})`);
      }
      parts.push(chunks.join('\n\n'));
    }
    return parts.join('\n\n---\n\n');
  }

  function computeClipboardLineDiff(blockText, clipText) {
    const split = (s) => { const a = String(s ?? '').replace(/\r\n?/g, '\n').split('\n'); if (a.length === 1 && a[0] === '') a.pop(); return a; };
    const a = split(blockText), b = split(clipText), m = a.length, n = b.length, rows = [];
    let added = 0, removed = 0;
    if (m * n <= 120000 && m > 0 && n > 0) {
      const cols = n + 1, dp = new Int32Array((m + 1) * cols);
      for (let i = m - 1; i >= 0; i -= 1) {
        const r = i * cols, nr = (i + 1) * cols;
        for (let j = n - 1; j >= 0; j -= 1) dp[r + j] = a[i] === b[j] ? dp[nr + j + 1] + 1 : Math.max(dp[nr + j], dp[r + j + 1]);
      }
      let i = 0, j = 0;
      while (i < m && j < n) {
        if (a[i] === b[j]) { rows.push({ type: 'ctx', line: j + 1, text: a[i] }); i += 1; j += 1; }
        else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) { rows.push({ type: 'del', line: i + 1, text: a[i++] }); removed += 1; }
        else { rows.push({ type: 'add', line: j + 1, text: b[j++] }); added += 1; }
      }
      while (i < m) { rows.push({ type: 'del', line: i + 1, text: a[i++] }); removed += 1; }
      while (j < n) { rows.push({ type: 'add', line: j + 1, text: b[j++] }); added += 1; }
    } else {
      for (let i = 0; i < m; i += 1) { rows.push({ type: 'del', line: i + 1, text: a[i] }); removed += 1; }
      for (let j = 0; j < n; j += 1) { rows.push({ type: 'add', line: j + 1, text: b[j] }); added += 1; }
    }
    return { rows, stats: { added, removed }, identical: added === 0 && removed === 0 };
  }

  async function saveCodeBlockToFile(codeText, opts = {}) {
    const text = String(codeText ?? '');
    const extMap = { javascript: 'js', typescript: 'ts', python: 'py', rust: 'rs', bash: 'sh', shell: 'sh', json: 'json', yaml: 'yml', css: 'css', html: 'html', markdown: 'md' };
    const ext = extMap[String(opts.lang || '').toLowerCase()] || String(opts.ext || 'txt').replace(/[^a-z0-9]/gi, '') || 'txt';
    const filename = String(opts.filename || `snippet.${ext}`).replace(/[\\/:*?"<>|]/g, '_');
    const win = opts.win || G.window, doc = opts.doc || G.document;
    if (typeof win?.showSaveFilePicker === 'function') {
      try {
        const handle = await win.showSaveFilePicker({ suggestedName: filename });
        const writable = await handle.createWritable();
        await writable.write(text); await writable.close();
        return { ok: true, method: 'picker', filename };
      } catch (err) { if (err?.name === 'AbortError') return { ok: false, cancelled: true }; }
    }
    if (!doc?.createElement || typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function') return { ok: false, error: 'download_unavailable' };
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = markOwned(doc.createElement('a'));
    a.href = url; a.download = filename;
    doc.body?.appendChild?.(a); a.click?.(); a.remove?.();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 1500);
    return { ok: true, method: 'download', filename };
  }

  async function surfaceToPng(doc, srcObj, w, h) {
    const cv = doc.createElement('canvas');
    cv.width = Math.max(1, w || 1); cv.height = Math.max(1, h || 1);
    const ctx = cv.getContext?.('2d');
    if (!ctx || typeof cv.toBlob !== 'function') return null;
    ctx.drawImage(srcObj, 0, 0);
    return new Promise((res) => cv.toBlob((b) => res(b || null), 'image/png'));
  }

  async function resolvePngBlob(imgEl, src, doc, win) {
    if (imgEl && doc?.createElement && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
      try { const png = await surfaceToPng(doc, imgEl, imgEl.naturalWidth, imgEl.naturalHeight); if (png) return png; } catch {}
    }
    const fetchFn = win?.fetch || (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn || !src) return null;
    try {
      const resp = await fetchFn(src, { credentials: 'same-origin' });
      const rawBlob = resp?.ok ? await resp.blob() : null;
      if (!rawBlob) return null;
      if (rawBlob.type === 'image/png') return rawBlob;
      const createBmp = win?.createImageBitmap || (typeof createImageBitmap === 'function' ? createImageBitmap : null);
      if (createBmp && doc?.createElement) {
        const bmp = await createBmp(rawBlob);
        try { const png = await surfaceToPng(doc, bmp, bmp.width, bmp.height); if (png) return png; } finally { try { bmp.close?.(); } catch {} }
      }
      return rawBlob;
    } catch { return null; }
  }

  async function copyImageToClipboard(imgEl, src, { doc = G.document, win = G.window, lang = 'en', onToast = null } = {}) {
    const clip = win?.navigator?.clipboard, ItemCtor = win?.ClipboardItem || (typeof ClipboardItem !== 'undefined' ? ClipboardItem : null);
    const failRes = (reason) => { onToast?.(t(lang, 'copyFailedToast'), 'warn'); return { ok: false, reason }; };
    if (!clip || typeof clip.write !== 'function' || !ItemCtor) return failRes('clipboard_unavailable');
    const blob = await resolvePngBlob(imgEl, src, doc, win);
    if (!blob) return failRes('decode_failed');
    try {
      const mime = blob.type || 'image/png';
      await clip.write([new ItemCtor({ [mime]: blob })]);
      onToast?.(t(lang, 'copiedImageBitmapToast'), 'ok');
      return { ok: true, size: blob.size || 0, type: mime };
    } catch { return failRes('write_failed'); }
  }

  async function saveImageToFile(imgEl, src, alt, { doc = G.document, win = G.window, lang = 'en', onToast = null } = {}) {
    if (!doc?.createElement) return { ok: false };
    const cleanBase = String(alt || src?.split(/[?#]/)[0]?.split(/[\\/]/).pop() || 'image.png').replace(/[\\/:*?"<>|]+/g, '_').replace(/\.+$/, '') || 'image';
    const filename = /\.(?:png|jpe?g|webp|gif|svg)$/i.test(cleanBase) ? cleanBase : `${cleanBase}.png`;
    const blob = await resolvePngBlob(imgEl, src, doc, win);
    const U = win?.URL || (typeof URL !== 'undefined' ? URL : null);
    const href = blob && U?.createObjectURL ? U.createObjectURL(blob) : src;
    if (!href) { onToast?.(t(lang, 'copyFailedToast'), 'warn'); return { ok: false }; }
    const a = markOwned(doc.createElement('a'));
    a.href = href; a.download = filename; a.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    (doc.body || doc.documentElement)?.appendChild?.(a);
    try { a.click?.(); } finally {
      try { a.remove?.(); } catch {}
      if (blob && U?.revokeObjectURL && href !== src) setTimeout(() => { try { U.revokeObjectURL(href); } catch {} }, 4000);
    }
    onToast?.(t(lang, 'savedFileToast'), 'ok');
    return { ok: true, filename };
  }

  function makeModalShell(doc, titleText, subText, closeText) {
    const bd = markOwned(mk(doc, 'div', 'ag-prism-share-backdrop'));
    const dlg = markOwned(mk(doc, 'div', 'ag-prism-share-dialog'));
    dlg.setAttribute('data-ag-cs-prism-box', '1');
    dlg.setAttribute('data-ag-cs-prism-reflect', 'bottom');
    const destroy = () => bd.remove?.();
    const closeBtn = mk(doc, 'button', 'ag-prism-share-btn', closeText);
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', destroy);
    bd.addEventListener('click', (e) => { if (e.target === bd) destroy(); });
    const head = mk(doc, 'div', 'ag-prism-share-head', null,
      mk(doc, 'div', '', null, mk(doc, 'div', 'ag-prism-share-title', titleText), subText ? mk(doc, 'div', 'ag-prism-share-sub', subText) : null),
      closeBtn
    );
    dlg.appendChild(head);
    bd.appendChild(dlg);
    return { bd, dlg, destroy };
  }

  function openImageLightboxFallback({ src, alt, doc = G.document, lang = 'en', portal = null } = {}) {
    const host = portal || ensurePortal(doc);
    if (!host || !src) return null;
    ensureModalStyles(doc);
    const { bd, dlg, destroy: rm } = makeModalShell(doc, alt || 'Image', '', t(lang, 'close'));
    dlg.style.width = 'auto';
    bd.setAttribute('role', 'dialog'); bd.setAttribute('aria-modal', 'true');
    const img = mk(doc, 'img', '');
    img.src = src; img.alt = alt || 'image';
    img.style.cssText = 'max-width:88vw;max-height:78vh;object-fit:contain;border-radius:12px;display:block;';
    dlg.appendChild(mk(doc, 'div', 'ag-prism-share-preview', null, img));
    const onKey = (ev) => { if (ev?.key === 'Escape') { ev.preventDefault?.(); destroy(); } };
    const destroy = () => { rm(); try { doc.removeEventListener?.('keydown', onKey, true); } catch {} };
    doc.addEventListener?.('keydown', onKey, true);
    host.appendChild(bd);
    return { destroy };
  }

  function openClipboardDiffModal({ doc = G.document, lang = 'en', codeText = '', clipText = '' } = {}) {
    const portal = ensurePortal(doc);
    if (!portal) return null;
    ensureModalStyles(doc);
    const res = computeClipboardLineDiff(codeText, clipText);
    const sub = res.identical ? t(lang, 'diffNoChanges') : t(lang, 'diffStatsLabel', { a: res.stats.added, r: res.stats.removed });
    const { bd, dlg, destroy } = makeModalShell(doc, t(lang, 'diffModalTitle'), sub, t(lang, 'close'));
    const list = mk(doc, 'div', 'ag-prism-diff-modal-list');
    for (const r of res.rows.slice(0, 600)) {
      const row = mk(doc, 'div', 'ag-prism-diff-modal-row', null,
        mk(doc, 'span', '', String(r.line)),
        mk(doc, 'span', '', r.type === 'add' ? '+' : r.type === 'del' ? '-' : ' '),
        mk(doc, 'span', '', r.text)
      );
      row.setAttribute('data-type', r.type);
      list.appendChild(row);
    }
    dlg.appendChild(list);
    portal.appendChild(bd);
    return { destroy };
  }

  const api = {
    cleanExportText, exportTurnsToMarkdown, computeClipboardLineDiff, saveCodeBlockToFile,
    copyImageToClipboard, saveImageToFile, openImageLightboxFallback, openClipboardDiffModal,
  };
  G.__agPrismContextMenuShareCard = api;
  G.__agPrismContextMenuShare = api;
  if (typeof window !== 'undefined' && window && window !== G) {
    window.__agPrismContextMenuShareCard = api;
    window.__agPrismContextMenuShare = api;
  }
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
