// AGY Prism Studio — Omni Streaming Workbench Frontend (workbench-page.mjs)
import { WORKBENCH_I18N_VI } from './workbench-i18n-vi.mjs';
import { WORKBENCH_CSS } from './workbench-styles.mjs';
import { createWorkbenchSvgTools } from './workbench-svg-safe.mjs';
import { createWorkbenchMdStage } from './workbench-md-stage.mjs';
import { createWorkbenchSvgStage } from './workbench-svg-stage.mjs';
import { createWorkbenchDataStage } from './workbench-data-stage.mjs';

const EXT_KIND_MAP = Object.freeze({
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video', mkv: 'video', ogv: 'video', avi: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', opus: 'audio', m4a: 'audio', aac: 'audio', flac: 'audio', weba: 'audio',
  svg: 'svg', svgz: 'svg', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', ico: 'image', avif: 'image', bmp: 'image', apng: 'image',
  html: 'html', htm: 'html', xhtml: 'html', pdf: 'pdf',
  csv: 'table', tsv: 'table', tab: 'table', jsonl: 'table', ndjson: 'table',
  ttf: 'font', otf: 'font', woff: 'font', woff2: 'font', mmd: 'mermaid', mermaid: 'mermaid',
  md: 'markdown', mdx: 'markdown',
  json: 'data', jsonc: 'data', yaml: 'data', yml: 'data',
});

const SUPPORTED_KINDS = new Set(['video', 'audio', 'svg', 'image', 'html', 'pdf', 'table', 'font', 'mermaid', 'markdown', 'data', 'text']);

export function detectWorkbenchKind(filePath = '', mime = '') {
  const cleanPath = String(filePath || '').split(/[?#]/)[0].trim();
  const dotIdx = cleanPath.lastIndexOf('.'), slashIdx = Math.max(cleanPath.lastIndexOf('/'), cleanPath.lastIndexOf('\\'));
  const ext = dotIdx > slashIdx ? cleanPath.slice(dotIdx + 1).toLowerCase() : '';
  if (ext && Object.prototype.hasOwnProperty.call(EXT_KIND_MAP, ext)) return EXT_KIND_MAP[ext];
  const m = String(mime || '').split(';')[0].trim().toLowerCase();
  if (!m) return 'text';
  if (m === 'image/svg+xml') return 'svg';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m.startsWith('image/')) return 'image';
  if (m === 'text/html' || m === 'application/xhtml+xml') return 'html';
  if (m === 'application/pdf') return 'pdf';
  if (m === 'text/markdown' || m === 'text/x-markdown') return 'markdown';
  if (m === 'application/json' || m === 'text/yaml' || m === 'application/yaml' || m === 'application/x-yaml') return 'data';
  if (m === 'text/csv' || m === 'text/tab-separated-values' || m.includes('jsonl') || m.includes('ndjson')) return 'table';
  if (m.startsWith('font/') || m.includes('opentype') || m.includes('truetype') || m.includes('font-woff')) return 'font';
  return 'text';
}

/**
 * RFC4180-compliant CSV / TSV parser supporting quoted fields, embedded newlines, and escaped quotes.
 */
export function parseDelimitedTable(text = '', delimiterHint = '') {
  const raw = String(text || '').replace(/^\uFEFF/, '');
  if (!raw.trim()) return { headers: [], rows: [], delimiter: delimiterHint || ',' };

  let delim = delimiterHint;
  if (!delim) {
    const firstLineEnd = raw.indexOf('\n');
    const sample = firstLineEnd >= 0 ? raw.slice(0, firstLineEnd) : raw.slice(0, 2048);
    const tabs = (sample.match(/\t/g) || []).length;
    const commas = (sample.match(/,/g) || []).length;
    delim = tabs > commas ? '\t' : ',';
  }

  const allRows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const len = raw.length;

  for (let i = 0; i < len; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && raw[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && i + 1 < len && raw[i + 1] === '\n') i += 1;
      row.push(field); allRows.push(row); row = []; field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    allRows.push(row);
  }

  while (
    allRows.length > 0 &&
    allRows[allRows.length - 1].length === 1 &&
    allRows[allRows.length - 1][0] === ''
  ) {
    allRows.pop();
  }
  if (allRows.length === 0) return { headers: [], rows: [], delimiter: delim };

  let maxCols = 0;
  for (let i = 0; i < allRows.length; i++) {
    if (allRows[i].length > maxCols) maxCols = allRows[i].length;
  }
  const firstRow = allRows[0];
  const headers = [];
  for (let c = 0; c < maxCols; c++) {
    const h = firstRow[c] !== undefined ? String(firstRow[c]).trim() : '';
    headers.push(h || `Col ${c + 1}`);
  }
  const rows = [];
  for (let r = 1; r < allRows.length; r++) {
    const src = allRows[r];
    const norm = new Array(maxCols);
    for (let c = 0; c < maxCols; c++) {
      norm[c] = src[c] !== undefined ? src[c] : '';
    }
    rows.push(norm);
  }
  return { headers, rows, delimiter: delim };
}

/**
 * Fault-tolerant JSONL / NDJSON parser collecting union column keys without throwing on malformed lines.
 */
export function parseJsonLinesTable(text = '') {
  const raw = String(text || '').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/);
  const parsedObjects = [];
  const colSet = new Set();
  let malformedCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    try {
      const val = JSON.parse(trimmed);
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        for (const k of Object.keys(val)) colSet.add(k);
        parsedObjects.push(val);
      } else {
        colSet.add('value');
        parsedObjects.push({ value: val });
      }
    } catch {
      malformedCount += 1;
      colSet.add('_raw_invalid');
      parsedObjects.push({ _raw_invalid: trimmed.slice(0, 500) });
    }
  }

  const headers = Array.from(colSet);
  const rows = parsedObjects.map((obj) =>
    headers.map((h) => {
      const v = obj[h];
      if (v === undefined || v === null) return '';
      if (typeof v === 'object') {
        try {
          return JSON.stringify(v);
        } catch {
          return String(v);
        }
      }
      return String(v);
    })
  );
  return { headers, rows, malformedCount };
}

/**
 * Formats seconds as mm:ss.SSS (or hh:mm:ss.SSS when >= 3600s).
 */
export function formatTimecodeMs(seconds) {
  const safe = Number.isFinite(Number(seconds)) && Number(seconds) >= 0 ? Number(seconds) : 0;
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60) % 60;
  const hr = Math.floor(totalSec / 3600);
  const pad2 = (n) => (n < 10 ? `0${n}` : String(n));
  const pad3 = (n) => (n < 10 ? `00${n}` : n < 100 ? `0${n}` : String(n));
  if (hr > 0) return `${pad2(hr)}:${pad2(min)}:${pad2(sec)}.${pad3(ms)}`;
  return `${pad2(min)}:${pad2(sec)}.${pad3(ms)}`;
}

// 2-language table: [vi, en]
const WORKBENCH_EN_BASE = {
  viewCanvas: 'Canvas',
  viewSource: 'Source',
  viewPreview: 'Preview',
  viewSplit: 'Split',
  viewTable: 'Table',
  viewRaw: 'Raw Text',
  bgChecker: 'Checker',
  bgCheckerLight: 'Light Checker',
  bgCheckerDark: 'Dark Checker',
  bgDark: 'Dark',
  bgLight: 'Light',
  fitWin: 'Fit',
  zoom100: '1:1',
  copySvg: 'Copy SVG',
  copyText: 'Copy',
  prevFrame: '-1F',
  nextFrame: '+1F',
  playPause: 'Play / Pause',
  loopOne: 'Loop',
  setPointA: 'Set A',
  setPointB: 'Set B',
  clearAB: 'Clear A-B',
  saveFrame: 'Save Frame',
  copyFrame: 'Copy Frame',
  addMarker: '+ Marker',
  copyMarkers: 'Copy Timecodes',
  vpDesktop: 'Desktop',
  vpTablet: 'Tablet',
  vpMobile: 'Mobile',
  reloadBtn: 'Reload',
  filterPh: 'Filter rows…',
  loadMore: 'Load More',
  prevPage: 'Prev',
  nextPage: 'Next',
  rowsUnit: 'rows',
  colsUnit: 'cols',
  fontPh: 'Type sample text…',
  fontLiga: 'Ligatures',
  wrapLines: 'Wrap',
  copiedOk: 'Copied to clipboard',
  savedPng: 'PNG exported',
  loading: 'Loading…',
  emptyData: 'No content to display',
  loadError: 'Failed to load file',
  waitingMermaid: 'Waiting for diagram payload…',
  sandboxIsolated: 'Sandbox Isolated',
  mdFrontmatter: 'Frontmatter',
  mdToc: 'Contents',
  fullscreen: 'Fullscreen',
  exportAlpha: 'Alpha PNG',
  exportWithBg: 'Solid PNG',
  copyPng: 'Copy PNG',
  expandAll: 'Expand',
  collapseAll: 'Collapse',
  copyPath: 'Path',
  fullWidth: 'Full width',
  narrowWidth: 'Comfortable width',
  openEditor: 'Open in editor',
  exportMenu: 'Copy / Export',
  consoleErrors: 'Console Errors',
  clearErrors: 'Clear',
};
export const WORKBENCH_I18N = Object.fromEntries(
  Object.entries(WORKBENCH_EN_BASE).map(([k, enVal]) => [k, [WORKBENCH_I18N_VI[k] ?? enVal, enVal]])
);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeSafeJson(val) {
  return JSON.stringify(val)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function extractFileName(filePath = '') {
  const clean = String(filePath || '').split(/[?#]/)[0];
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function bootPrismWorkbench(INIT_STATE, I18N_TABLE) {
  const LANG_IDX = { vi: 0, en: 1 };
  const normalizeLang = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return 'vi';
    const lo = s.toLowerCase().replace(/_/g, '-');
    if (/^vi(?:$|-)|^vietnamese|^tiếng việt|^tieng viet|^tieng-viet/.test(lo)) return 'vi';
    return 'en';
  };
  const urlQs = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
  const readHashParams = () =>
    new URLSearchParams(typeof location !== 'undefined' && location.hash ? location.hash.slice(1) : '');
  const hashQs = readHashParams();

  const state = {
    baseUrl: INIT_STATE.baseUrl || (typeof location !== 'undefined' ? location.origin : ''),
    token: INIT_STATE.token || urlQs.get('token') || '',
    path: INIT_STATE.path || urlQs.get('path') || '',
    name: INIT_STATE.name || hashQs.get('title') || urlQs.get('name') || urlQs.get('title') || '',
    kind: INIT_STATE.kind || urlQs.get('kind') || 'auto',
    theme: INIT_STATE.theme || urlQs.get('theme') || 'dark',
    palette: INIT_STATE.palette || urlQs.get('palette') || 'obsidian',
    lightPreset: INIT_STATE.lightPreset || urlQs.get('lightPreset') || 'crystal',
    accent: INIT_STATE.accent || urlQs.get('accent') || 'follow',
    corners: INIT_STATE.corners || urlQs.get('corners') || 'balanced',
    lang: INIT_STATE.lang || urlQs.get('lang') || 'vi',
    embed: INIT_STATE.embed || urlQs.get('embed') || '',
    rawContent: INIT_STATE.rawContent || hashQs.get('raw') || urlQs.get('raw') || '',
    sandboxUrl: INIT_STATE.sandboxUrl || '',
    meta: INIT_STATE.meta || null,
    textBuffer: '',
    truncated: false,
    nextOffset: 0,
    onThemeRefresh: null,
    cleanupFn: null,
  };

  function tr(key) {
    const row = I18N_TABLE[key];
    if (!row) return key;
    const norm = normalizeLang(state.lang);
    const idx = Object.prototype.hasOwnProperty.call(LANG_IDX, norm) ? LANG_IDX[norm] : 0;
    return row[idx] !== undefined ? row[idx] : row[0];
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1073741824) return `${(n / 1048576).toFixed(2)} MB`;
    return `${(n / 1073741824).toFixed(2)} GB`;
  }

  function buildApiUrl(route, extraParams = {}) {
    const base = String(state.baseUrl || '').replace(/\/$/, '');
    const qs = new URLSearchParams();
    if (state.token) qs.set('token', state.token);
    if (state.path && extraParams.path === undefined) qs.set('path', state.path);
    for (const [k, v] of Object.entries(extraParams)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    return `${base}${route}?${qs.toString()}`;
  }

  const htmlEl = document.documentElement;
  const titleEl = document.getElementById('wb-title');
  const pillsEl = document.getElementById('wb-meta-pills');
  const toolsEl = document.getElementById('wb-mode-tools');
  const stageEl = document.getElementById('wb-stage');
  const toastEl = document.getElementById('wb-toast');
  let toastTimer = 0;

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.setAttribute('data-open', '1');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.removeAttribute('data-open');
    }, 1800);
  }

  async function copyPlainText(txt) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(String(txt || ''));
        showToast(tr('copiedOk'));
        return true;
      }
    } catch {}
    const ta = document.createElement('textarea');
    ta.value = String(txt || '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(tr('copiedOk'));
    } catch {}
    ta.remove();
    return true;
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function applyThemeAttrs() {
    htmlEl.setAttribute('data-wb-theme', state.theme === 'light' ? 'light' : 'dark');
    htmlEl.setAttribute('data-wb-palette', state.palette || 'obsidian');
    htmlEl.setAttribute('data-wb-light-preset', state.lightPreset === 'alabaster' ? 'alabaster' : 'crystal');
    htmlEl.setAttribute('data-wb-accent', state.accent || 'follow');
    htmlEl.setAttribute('data-wb-corners', state.corners || 'balanced');
    htmlEl.setAttribute('lang', state.lang || 'zh-CN');
    if (state.embed) htmlEl.setAttribute('data-wb-embed', state.embed);
    else htmlEl.removeAttribute('data-wb-embed');
  }

  function setMetaPills(items) {
    pillsEl.replaceChildren();
    for (const txt of items) {
      if (!txt) continue;
      pillsEl.appendChild(el('span', 'wb-pill', txt));
    }
  }

  const {
    mountSafeSvgDom,
    serializeSafeSvgNode,
    readSvgDimensionsFromElement,
  } = createWorkbenchSvgTools({ triggerBlobDownload, showToast, tr });

  function isTrustedParentOrigin(raw) {
    try {
      const u = new URL(String(raw || ''));
      if (!u.origin || u.origin === 'null') return '';
      if (u.protocol === 'vscode-file:' || u.protocol === 'app:') return u.origin;
      if ((u.protocol === 'http:' || u.protocol === 'https:') && /^(?:127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname)) return u.origin;
    } catch {}
    return '';
  }

  function resolveParentOrigin() {
    const cands = [
      typeof location !== 'undefined' && location.ancestorOrigins ? location.ancestorOrigins[0] : '',
      urlQs.get('parentOrigin') || '',
      typeof document !== 'undefined' ? document.referrer : '',
    ];
    for (const c of cands) {
      const ok = isTrustedParentOrigin(c);
      if (ok) return ok;
    }
    return '';
  }

  function postToParent(msg) {
    try {
      if (!window.parent || window.parent === window) return;
      const origin = resolveParentOrigin();
      if (origin) window.parent.postMessage(msg, origin);
      else if (typeof location === 'undefined' || !location.protocol || location.protocol === 'about:') window.parent.postMessage(msg, '*');
    } catch {}
  }

  const mkWbIconBtn = (paths, label, sz = 16) => {
    const b = el('button', 'wb-btn wb-icon-btn');
    b.type = 'button';
    if (label) { b.title = label; b.setAttribute('aria-label', label); }
    if (typeof document.createElementNS === 'function') {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'wb-btn-svg');
      for (const [k, v] of [['width', String(sz)], ['height', String(sz)], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.8'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
      for (const d of paths) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); svg.appendChild(p); }
      b.appendChild(svg);
    }
    return b;
  };

  const mdStageApi = createWorkbenchMdStage({
    el, tr, copyPlainText, showToast, formatBytes,
    onOpenExternal: () => postToParent({ type: 'ag-prism-workbench-aux-action', action: 'open-editor', path: state.path }),
  });
  const emitState = (st) => postToParent({ type: 'ag-prism-workbench-state', kind: state.kind, canAnnotate: Boolean(st?.canAnnotate), mode: st?.mode || '' });
  const svgStageApi = createWorkbenchSvgStage({
    el,
    tr,
    copyPlainText,
    showToast,
    formatBytes,
    triggerBlobDownload,
    mountSafeSvgDom,
    readSvgDimensionsFromElement,
    serializeSafeSvgNode,
    onStateChange: emitState,
  });
  const dataStageApi = createWorkbenchDataStage({ el, tr, copyPlainText, formatBytes });

  // ── Engine 2 & 5: Pan-Zoom Vector / Bitmap / Mermaid Stage ───────────────
  function mountPanZoomStage({ isVector, svgMarkup, imgUrl, rawSource }) {
    if (isVector) {
      return svgStageApi.mountSvgStage({ svgMarkup, rawSource, state, toolsEl, stageEl, setMetaPills });
    }
    return dataStageApi.mountImageStage({ imgUrl, state, toolsEl, stageEl, setMetaPills });
  }

  // ── Engine 1: Video & Audio Streaming Stage (Frame Step, A-B, PNG, WebAudio Waveform) ─
  function mountMediaStage(isAudio) {
    toolsEl.replaceChildren();
    stageEl.replaceChildren();

    const streamUrl = buildApiUrl('/stream');
    const wrap = el('div', 'wb-media-wrap');
    const mediaEl = document.createElement(isAudio ? 'audio' : 'video');
    mediaEl.crossOrigin = 'anonymous';
    mediaEl.controls = true;
    mediaEl.preload = 'metadata';
    mediaEl.src = streamUrl;

    let pointA = null;
    let pointB = null;
    const markers = [];
    let rafId = 0;
    let audioCtx = null;
    let wavePeaks = null;
    let analyser = null;
    let timeDomainBuf = null;
    let waveCanvas = null;

    if (isAudio) {
      mediaEl.className = 'wb-audio-el';
      const vp = el('div', 'wb-audio-viewport');
      const card = el('div', 'wb-wave-card');
      waveCanvas = el('canvas', 'wb-wave-canvas');
      card.append(waveCanvas, mediaEl);
      vp.appendChild(card);
      wrap.appendChild(vp);
    } else {
      mediaEl.className = 'wb-video';
      mediaEl.playsInline = true;
      const vp = el('div', 'wb-video-viewport');
      vp.appendChild(mediaEl);
      wrap.appendChild(vp);
    }

    const deck = el('div', 'wb-media-deck');
    const row = el('div', 'wb-toolbar-row');
    const markerBar = el('div', 'wb-markers');

    const tcReadout = el('span', 'wb-mono-readout', '00:00.000 / 00:00.000');

    if (!isAudio) {
      const btnPrevF = el('button', 'wb-btn', tr('prevFrame'));
      const btnNextF = el('button', 'wb-btn', tr('nextFrame'));
      btnPrevF.type = btnNextF.type = 'button';
      const stepFrame = (dir) => {
        mediaEl.pause();
        const dur = Number.isFinite(mediaEl.duration) ? mediaEl.duration : Infinity;
        mediaEl.currentTime = Math.max(0, Math.min(dur, (mediaEl.currentTime || 0) + dir * (1 / 30)));
      };
      btnPrevF.onclick = () => stepFrame(-1);
      btnNextF.onclick = () => stepFrame(1);
      row.append(btnPrevF, btnNextF);
    }

    const rateSel = el('select', 'wb-select');
    for (const r of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]) {
      const opt = el('option', '', `${r}x`);
      opt.value = String(r);
      if (r === 1) opt.selected = true;
      rateSel.appendChild(opt);
    }
    rateSel.onchange = () => {
      mediaEl.playbackRate = Number(rateSel.value) || 1;
    };

    const btnLoop = el('button', 'wb-btn', tr('loopOne'));
    btnLoop.type = 'button';
    btnLoop.onclick = () => {
      mediaEl.loop = !mediaEl.loop;
      btnLoop.setAttribute('data-active', mediaEl.loop ? '1' : '0');
    };

    const btnA = el('button', 'wb-btn', tr('setPointA'));
    const btnB = el('button', 'wb-btn', tr('setPointB'));
    const btnClearAB = el('button', 'wb-btn', tr('clearAB'));
    btnA.type = btnB.type = btnClearAB.type = 'button';
    const syncAbUi = () => {
      btnA.textContent = pointA !== null ? `A ${formatTimecodeMs(pointA)}` : tr('setPointA');
      btnB.textContent = pointB !== null ? `B ${formatTimecodeMs(pointB)}` : tr('setPointB');
      btnA.setAttribute('data-active', pointA !== null ? '1' : '0');
      btnB.setAttribute('data-active', pointB !== null ? '1' : '0');
      drawWaveformOnce();
    };
    btnA.onclick = () => {
      pointA = mediaEl.currentTime || 0;
      if (pointB !== null && pointB <= pointA) pointB = null;
      syncAbUi();
    };
    btnB.onclick = () => {
      const nowT = mediaEl.currentTime || 0;
      if (pointA === null) pointA = 0;
      if (nowT > pointA + 0.02) pointB = nowT;
      syncAbUi();
    };
    btnClearAB.onclick = () => {
      pointA = null;
      pointB = null;
      syncAbUi();
    };

    row.append(tcReadout, rateSel, btnLoop, btnA, btnB, btnClearAB);

    if (!isAudio) {
      const captureFrameBlob = (cb) => {
        if ((typeof mediaEl.readyState === 'number' && mediaEl.readyState < 2) || !mediaEl.videoWidth || !mediaEl.videoHeight) {
          showToast(tr('emptyData'));
          return;
        }
        const vw = mediaEl.videoWidth;
        const vh = mediaEl.videoHeight;
        const cv = document.createElement('canvas');
        cv.width = vw;
        cv.height = vh;
        const ctx = cv.getContext('2d');
        if (!ctx) return;
        try {
          ctx.drawImage(mediaEl, 0, 0, vw, vh);
          cv.toBlob((blob) => blob && cb(blob, vw, vh), 'image/png');
        } catch {
          showToast(tr('loadError'));
        }
      };
      const btnSaveFrame = el('button', 'wb-btn', tr('saveFrame'));
      const btnCopyFrame = el('button', 'wb-btn', tr('copyFrame'));
      btnSaveFrame.type = btnCopyFrame.type = 'button';
      btnSaveFrame.onclick = () => {
        captureFrameBlob((blob, vw, vh) => {
          const stamp = formatTimecodeMs(mediaEl.currentTime || 0).replace(/[:.]/g, '-');
          triggerBlobDownload(blob, `frame-${stamp}.png`);
          showToast(`${tr('savedPng')} (${vw}×${vh})`);
        });
      };
      btnCopyFrame.onclick = () => {
        captureFrameBlob(async (blob) => {
          try {
            if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
              await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
              showToast(tr('copiedOk'));
              return;
            }
          } catch {}
          triggerBlobDownload(blob, 'frame.png');
          showToast(tr('savedPng'));
        });
      };
      row.append(btnSaveFrame, btnCopyFrame);
    }

    const renderMarkers = () => {
      markerBar.replaceChildren();
      for (let i = 0; i < markers.length; i++) {
        const t = markers[i];
        const chip = el('button', 'wb-marker-chip', `#${i + 1} ${formatTimecodeMs(t)}`);
        chip.type = 'button';
        chip.onclick = () => {
          mediaEl.currentTime = t;
          updateTimecode();
          drawWaveformOnce();
        };
        markerBar.appendChild(chip);
      }
    };

    const btnMark = el('button', 'wb-btn', tr('addMarker'));
    const btnCopyMarks = el('button', 'wb-btn', tr('copyMarkers'));
    btnMark.type = btnCopyMarks.type = 'button';
    btnMark.onclick = () => {
      markers.push(mediaEl.currentTime || 0);
      markers.sort((a, b) => a - b);
      renderMarkers();
      drawWaveformOnce();
    };
    btnCopyMarks.onclick = () => {
      const list = markers.length > 0 ? markers.map((t) => formatTimecodeMs(t)).join('\n') : formatTimecodeMs(mediaEl.currentTime || 0);
      void copyPlainText(list);
    };
    row.append(btnMark, btnCopyMarks);

    deck.append(row, markerBar);
    wrap.appendChild(deck);
    stageEl.appendChild(wrap);

    function drawWaveformOnce() {
      if (!isAudio || !waveCanvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = waveCanvas.clientWidth || 640;
      const cssH = waveCanvas.clientHeight || 112;
      const pw = Math.max(4, Math.round(cssW * dpr));
      const ph = Math.max(4, Math.round(cssH * dpr));
      if (waveCanvas.width !== pw || waveCanvas.height !== ph) {
        waveCanvas.width = pw;
        waveCanvas.height = ph;
      }
      const ctx = waveCanvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const cs = getComputedStyle(htmlEl);
      const accentCol = cs.getPropertyValue('--wb-accent').trim() || '#669DF6';
      const mutedCol = cs.getPropertyValue('--wb-muted').trim() || '#8A8A98';
      const dur = Number.isFinite(mediaEl.duration) && mediaEl.duration > 0 ? mediaEl.duration : 0;
      const progress = dur > 0 ? Math.max(0, Math.min(1, (mediaEl.currentTime || 0) / dur)) : 0;

      if (dur > 0 && pointA !== null) {
        const xA = (pointA / dur) * cssW;
        const xB = pointB !== null ? (pointB / dur) * cssW : cssW;
        ctx.fillStyle = cs.getPropertyValue('--wb-accent-soft').trim() || 'rgba(102,157,246,0.15)';
        ctx.fillRect(xA, 0, Math.max(2, xB - xA), cssH);
      }

      if (wavePeaks && wavePeaks.length > 0) {
        const bars = wavePeaks.length;
        const step = cssW / bars;
        const barW = Math.max(1.5, step * 0.64);
        const midY = cssH * 0.5;
        for (let i = 0; i < bars; i++) {
          const x = i * step + (step - barW) * 0.5;
          const amp = Math.max(0.04, wavePeaks[i]) * (cssH * 0.42);
          ctx.fillStyle = i / bars <= progress ? accentCol : mutedCol;
          ctx.globalAlpha = i / bars <= progress ? 0.95 : 0.34;
          ctx.fillRect(x, midY - amp, barW, amp * 2);
        }
        ctx.globalAlpha = 1;
      } else if (analyser && timeDomainBuf && !mediaEl.paused) {
        analyser.getByteTimeDomainData(timeDomainBuf);
        ctx.beginPath();
        ctx.strokeStyle = accentCol;
        ctx.lineWidth = 1.6;
        const slice = cssW / timeDomainBuf.length;
        for (let i = 0; i < timeDomainBuf.length; i++) {
          const v = timeDomainBuf[i] / 128.0;
          const y = (v * cssH) * 0.5;
          if (i === 0) ctx.moveTo(0, y);
          else ctx.lineTo(i * slice, y);
        }
        ctx.stroke();
      } else {
        ctx.strokeStyle = mutedCol;
        ctx.globalAlpha = 0.3;
        ctx.beginPath();
        ctx.moveTo(0, cssH * 0.5);
        ctx.lineTo(cssW, cssH * 0.5);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      if (dur > 0) {
        const px = progress * cssW;
        ctx.fillStyle = accentCol;
        ctx.fillRect(Math.max(0, px - 0.75), 0, 1.5, cssH);
      }
    }

    function updateTimecode() {
      const cur = mediaEl.currentTime || 0;
      const dur = Number.isFinite(mediaEl.duration) ? mediaEl.duration : 0;
      if (pointA !== null && pointB !== null && cur >= pointB) {
        mediaEl.currentTime = pointA;
      }
      tcReadout.textContent = `${formatTimecodeMs(mediaEl.currentTime || 0)} / ${formatTimecodeMs(dur)}`;
    }

    function tickPlayLoop() {
      rafId = 0;
      if (mediaEl.paused || mediaEl.ended) {
        updateTimecode();
        drawWaveformOnce();
        return;
      }
      updateTimecode();
      drawWaveformOnce();
      rafId = requestAnimationFrame(tickPlayLoop);
    }

    mediaEl.addEventListener('loadedmetadata', () => {
      const durStr = Number.isFinite(mediaEl.duration) ? formatTimecodeMs(mediaEl.duration) : '';
      const dimStr = !isAudio && mediaEl.videoWidth ? `${mediaEl.videoWidth}×${mediaEl.videoHeight}` : '';
      setMetaPills([dimStr, durStr, state.meta?.size ? formatBytes(state.meta.size) : '']);
      updateTimecode();
      drawWaveformOnce();
    });
    mediaEl.addEventListener('timeupdate', () => {
      updateTimecode();
      if (mediaEl.paused) drawWaveformOnce();
    });
    mediaEl.addEventListener('seeked', () => {
      updateTimecode();
      drawWaveformOnce();
    });
    mediaEl.addEventListener('error', () => {
      stageEl.replaceChildren(el('div', 'wb-empty', tr('loadError')));
    });
    mediaEl.addEventListener('play', () => {
      if (isAudio && !wavePeaks && !analyser && typeof AudioContext !== 'undefined') {
        try {
          audioCtx = new AudioContext();
          const srcNode = audioCtx.createMediaElementSource(mediaEl);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          timeDomainBuf = new Uint8Array(analyser.frequencyBinCount);
          srcNode.connect(analyser);
          analyser.connect(audioCtx.destination);
        } catch {}
      }
      if (audioCtx && audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch(() => {});
      }
      if (!rafId) rafId = requestAnimationFrame(tickPlayLoop);
    });
    mediaEl.addEventListener('pause', () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      updateTimecode();
      drawWaveformOnce();
    });

    if (isAudio && waveCanvas) {
      let scrubbing = false;
      const seekAtClientX = (clientX) => {
        const dur = mediaEl.duration;
        if (!Number.isFinite(dur) || dur <= 0) return;
        const rect = waveCanvas.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
        mediaEl.currentTime = ratio * dur;
        updateTimecode();
        drawWaveformOnce();
      };
      waveCanvas.addEventListener('pointerdown', (ev) => {
        scrubbing = true;
        waveCanvas.setPointerCapture?.(ev.pointerId);
        seekAtClientX(ev.clientX);
      });
      waveCanvas.addEventListener('pointermove', (ev) => {
        if (scrubbing) seekAtClientX(ev.clientX);
      });
      const stopScrub = (ev) => {
        if (!scrubbing) return;
        scrubbing = false;
        waveCanvas.releasePointerCapture?.(ev.pointerId);
      };
      waveCanvas.addEventListener('pointerup', stopScrub);
      waveCanvas.addEventListener('pointercancel', stopScrub);

      let waveAborted = false;
      const waveAbortCtl = typeof AbortController === 'function' ? new AbortController() : null;
      const maxDecodeBytes = 8 * 1024 * 1024;
      if (state.meta && state.meta.size > 0 && state.meta.size <= maxDecodeBytes && typeof AudioContext !== 'undefined') {
        fetch(streamUrl, waveAbortCtl ? { signal: waveAbortCtl.signal } : undefined)
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .then(async (buf) => {
            if (!buf || waveAborted) return;
            const OfflineOrCtx = window.OfflineAudioContext || window.AudioContext;
            const decodeCtx = OfflineOrCtx === window.AudioContext ? new AudioContext() : new OfflineOrCtx(1, 2, 44100);
            const audioBuf = await decodeCtx.decodeAudioData(buf);
            if (typeof decodeCtx.close === 'function') decodeCtx.close().catch(() => {});
            if (waveAborted) return;
            const ch0 = audioBuf.getChannelData(0);
            const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
            const buckets = 220;
            const blockSize = Math.max(1, Math.floor(ch0.length / buckets));
            const peaks = new Float32Array(buckets);
            let maxPeak = 0.01;
            for (let b = 0; b < buckets; b++) {
              const start = b * blockSize;
              const end = Math.min(ch0.length, start + blockSize);
              let pk = 0;
              for (let j = start; j < end; j += Math.max(1, Math.floor(blockSize / 64))) {
                const v = ch1 ? (Math.abs(ch0[j]) + Math.abs(ch1[j])) * 0.5 : Math.abs(ch0[j]);
                if (v > pk) pk = v;
              }
              peaks[b] = pk;
              if (pk > maxPeak) maxPeak = pk;
            }
            for (let b = 0; b < buckets; b++) peaks[b] /= maxPeak;
            if (waveAborted) return;
            wavePeaks = peaks;
            drawWaveformOnce();
          })
          .catch(() => {});
      }
      requestAnimationFrame(drawWaveformOnce);
      state._abortWaveDecode = () => {
        waveAborted = true;
        try { waveAbortCtl?.abort(); } catch {}
      };
    }

    state.onThemeRefresh = isAudio ? drawWaveformOnce : null;

    return () => {
      state.onThemeRefresh = null;
      if (typeof state._abortWaveDecode === 'function') {
        state._abortWaveDecode();
        state._abortWaveDecode = null;
      }
      if (rafId) cancelAnimationFrame(rafId);
      try {
        mediaEl.pause();
        mediaEl.removeAttribute('src');
        mediaEl.load();
      } catch {}
      if (audioCtx && typeof audioCtx.close === 'function') {
        audioCtx.close().catch(() => {});
      }
    };
  }

  // ── Engine 3: HTML Responsive Sandbox & PDF Native Stream ─────────────────
  // Strictly verify target is a genuine PDF (.pdf extension or application/pdf MIME); never let explicit kind=pdf bypass sandbox for HTML/SVG
  function isVerifiedPdfResource() {
    const cleanPath = String(state.path || '').split(/[?#]/)[0].trim().toLowerCase();
    if (/\.(?:html?|xhtml|svg)$/i.test(cleanPath)) return false;
    const mime = String(state.meta?.mime || '').split(';')[0].trim().toLowerCase();
    if (mime) return mime === 'application/pdf';
    return Boolean(cleanPath) && cleanPath.endsWith('.pdf');
  }

  function injectSrcdocCspMeta(rawHtml) {
    const html = String(rawHtml ?? '');
    const metaTag = '<meta http-equiv="Content-Security-Policy" content="connect-src \'none\'; form-action \'none\'">';
    const bridgeTag = '<script>(function(){if(window.__agPrismSandboxBridge)return;window.__agPrismSandboxBridge=1;var post=function(m){try{window.parent&&window.parent!==window&&window.parent.postMessage(m,"*")}catch(_){}};var origErr=console.error;console.error=function(){try{var msg=Array.prototype.slice.call(arguments).map(function(a){return typeof a==="string"?a:JSON.stringify(a)}).join(" ");post({type:"ag-prism-sandbox-console",level:"error",message:msg.slice(0,500)})}catch(_){}return origErr.apply(console,arguments)};window.addEventListener("error",function(e){post({type:"ag-prism-sandbox-console",level:"error",message:String((e&&e.message)||"Uncaught error").slice(0,500)})});window.addEventListener("unhandledrejection",function(e){var r=e&&e.reason;post({type:"ag-prism-sandbox-console",level:"error",message:String((r&&r.message)||r||"Unhandled rejection").slice(0,500)})});window.addEventListener("pointerdown",function(e){if(e&&e.button!==2)post({type:"ag-prism-sandbox-dismiss"})},true);window.addEventListener("keydown",function(e){if(e&&e.key==="Escape")post({type:"ag-prism-sandbox-dismiss"})},true);window.addEventListener("contextmenu",function(e){if(!e||e.shiftKey)return;e.preventDefault();var sel="";try{sel=String((window.getSelection&&window.getSelection().toString())||"").trim()}catch(_){}var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;var href=a&&a.getAttribute?String(a.getAttribute("href")||a.href||"").trim():"";post({type:"ag-prism-sandbox-contextmenu",clientX:e.clientX,clientY:e.clientY,selectedText:sel,linkHref:href})});})();</scr' + 'ipt>';
    const headPayload = `${metaTag}${bridgeTag}`;
    const doctypeMatch = /^\s*<!doctype\b[^>]*>/i.exec(html);
    if (doctypeMatch) {
      const idx = doctypeMatch.index + doctypeMatch[0].length;
      return `${html.slice(0, idx)}${headPayload}${html.slice(idx)}`;
    }
    const htmlOpenMatch = /^\s*<html\b[^>]*>/i.exec(html);
    if (htmlOpenMatch) {
      const idx = htmlOpenMatch.index + htmlOpenMatch[0].length;
      return `${html.slice(0, idx)}${headPayload}${html.slice(idx)}`;
    }
    return `${headPayload}${html}`;
  }

  function mountHtmlOrPdfStage(isPdf) {
    toolsEl.replaceChildren();
    stageEl.replaceChildren();

    if (isPdf && isVerifiedPdfResource()) {
      const frame = el('iframe', 'wb-pdf-frame');
      frame.src = buildApiUrl('/stream');
      const btnReload = mkWbIconBtn(['M21 12a9 9 0 1 1-3-6.7', 'M21 3v6h-6'], tr('reloadBtn'));
      btnReload.onclick = () => {
        frame.src = buildApiUrl('/stream', { _t: Date.now() });
      };
      toolsEl.appendChild(btnReload);
      setMetaPills([state.meta?.size ? formatBytes(state.meta.size) : 'PDF']);
      stageEl.appendChild(frame);
      return () => {};
    }

    let vpMode = 'desktop';
    let layoutMode = 'preview';
    let sandboxUrl = '';
    const consoleErrors = [];

    const shell = el('div', 'wb-sandbox-shell');
    const previewPane = el('div', 'wb-sandbox-preview-pane');
    const frameWrap = el('div', 'wb-sandbox-frame-wrap');
    frameWrap.setAttribute('data-vp', vpMode);
    const frame = el('iframe', 'wb-sandbox-frame');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frameWrap.appendChild(frame);
    previewPane.appendChild(frameWrap);

    const srcPane = el('pre', 'wb-source-pane');
    srcPane.hidden = true;
    srcPane.textContent = state.textBuffer || '';

    const errPop = el('div', 'wb-err-pop');
    errPop.hidden = true;
    shell.append(previewPane, srcPane, errPop);
    stageEl.appendChild(shell);

    const vpIcons = {
      desktop: ['M3 5h18v12H3z', 'M8 21h8', 'M12 17v4'],
      tablet: ['M5 3h14v18H5z', 'M12 18h.01'],
      mobile: ['M7 2h10v20H7z', 'M12 18h.01'],
    };
    const vpBtns = [];
    for (const [id, k, wCss] of [['desktop', 'vpDesktop', '100%'], ['tablet', 'vpTablet', '768px'], ['mobile', 'vpMobile', '390px']]) {
      const b = mkWbIconBtn(vpIcons[id], tr(k));
      b.setAttribute('data-vp', id);
      if (id === vpMode) b.setAttribute('data-active', '1');
      b.onclick = () => {
        vpMode = id;
        frameWrap.setAttribute('data-vp', id);
        frameWrap.style.width = wCss;
        for (const ch of vpBtns) ch.setAttribute('data-active', ch === b ? '1' : '0');
      };
      vpBtns.push(b);
    }

    const errBadge = el('button', 'wb-err-badge');
    errBadge.type = 'button';
    errBadge.hidden = true;
    errBadge.title = tr('consoleErrors');
    const renderErrPop = () => {
      errPop.replaceChildren();
      const hdr = el('div', 'wb-top-left');
      hdr.style.justifyContent = 'space-between';
      hdr.appendChild(el('span', 'wb-ext-tag', `${tr('consoleErrors')} (${consoleErrors.length})`));
      const clr = el('button', 'wb-btn', tr('clearErrors'));
      clr.type = 'button';
      clr.onclick = () => { consoleErrors.length = 0; errBadge.hidden = true; errPop.hidden = true; renderErrPop(); };
      hdr.appendChild(clr);
      errPop.appendChild(hdr);
      for (const msg of consoleErrors) errPop.appendChild(el('div', 'wb-err-row', msg));
    };
    const syncErrBadge = () => {
      if (!consoleErrors.length) { errBadge.hidden = true; errPop.hidden = true; return; }
      errBadge.hidden = false;
      errBadge.textContent = `● ${consoleErrors.length}`;
      renderErrPop();
    };
    errBadge.onclick = (ev) => { ev?.stopPropagation?.(); errPop.hidden = !errPop.hidden; };

    const modeSeg = el('div', 'wb-seg');
    const setLayout = async (id) => {
      layoutMode = id || (layoutMode === 'source' ? 'preview' : 'source');
      for (const ch of modeSeg.children) ch.setAttribute('data-active', ch.getAttribute('data-mode-id') === layoutMode ? '1' : '0');
      const showCanvas = layoutMode !== 'source';
      previewPane.hidden = !showCanvas;
      srcPane.hidden = layoutMode === 'preview';
      emitState({ canAnnotate: showCanvas, mode: layoutMode });
      if (layoutMode !== 'preview' && !state.textBuffer && state.path) {
        try {
          const m = await fetch(buildApiUrl('/meta', { headBytes: 262144, offset: 0 })).then((r) => r.json());
          if (m && typeof m.textSlice === 'string') {
            state.textBuffer = m.textSlice;
            srcPane.textContent = state.textBuffer;
          }
        } catch {}
      }
    };
    for (const [id, k] of [['preview', 'viewPreview'], ['split', 'viewSplit'], ['source', 'viewSource']]) {
      const b = el('button', 'wb-seg-btn', tr(k));
      b.type = 'button';
      b.setAttribute('data-mode-id', id);
      if (id === layoutMode) b.setAttribute('data-active', '1');
      b.onclick = () => void setLayout(id);
      modeSeg.appendChild(b);
    }

    const reloadSandbox = () => {
      consoleErrors.length = 0;
      syncErrBadge();
      if (sandboxUrl) {
        const sep = sandboxUrl.includes('?') ? '&' : '?';
        frame.src = `${sandboxUrl}${sep}_t=${Date.now()}`;
      } else if (state.rawContent && !state.path) {
        frame.srcdoc = injectSrcdocCspMeta(state.rawContent);
      }
    };
    const btnReload = mkWbIconBtn(['M21 12a9 9 0 1 1-3-6.7', 'M21 3v6h-6'], tr('reloadBtn'));
    btnReload.onclick = reloadSandbox;

    toolsEl.append(modeSeg, ...vpBtns, errBadge, btnReload);

    const onSandboxMsg = (ev) => {
      if (!ev || ev.source !== frame.contentWindow || !ev.data || typeof ev.data !== 'object') return;
      if (ev.data.type === 'ag-prism-sandbox-dismiss') {
        postToParent({ type: 'ag-prism-workbench-dismiss' });
      } else if (ev.data.type === 'ag-prism-sandbox-console') {
        const msg = String(ev.data.message || '').trim();
        if (msg) {
          if (consoleErrors.length >= 50) consoleErrors.shift();
          consoleErrors.push(msg);
          syncErrBadge();
        }
      } else if (ev.data.type === 'ag-prism-sandbox-contextmenu') {
        const rawX = Number(ev.data.clientX);
        const rawY = Number(ev.data.clientY);
        if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return;
        const fr = frame.getBoundingClientRect ? frame.getBoundingClientRect() : { left: 0, top: 0, width: 4096, height: 4096 };
        const cx = Math.max(0, Math.min(rawX, fr.width || 4096));
        const cy = Math.max(0, Math.min(rawY, fr.height || 4096));
        const wx = Math.round((fr.left || 0) + cx);
        const wy = Math.round((fr.top || 0) + cy);
        const sel = String(ev.data.selectedText || '').trim().slice(0, 8000);
        const rawHref = String(ev.data.linkHref || '').trim().slice(0, 4096);
        let linkHref = '';
        if (/^https?:\/\//i.test(rawHref)) {
          try {
            const parsedUrl = new URL(rawHref);
            if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') linkHref = parsedUrl.href;
          } catch {}
        }
        postToParent({
          type: 'ag-prism-workbench-contextmenu',
          path: state.path,
          title: state.name || state.path,
          clientX: wx,
          clientY: wy,
          workbenchKind: state.kind,
          isCanvasMode: layoutMode !== 'source',
          canAnnotate: layoutMode !== 'source',
          contextKind: linkHref ? 'link' : (sel ? 'preview' : 'canvas'),
          href: linkHref,
          selectedText: sel,
          isSourceMode: layoutMode === 'source',
        });
      }
    };
    const onDocClick = (ev) => { if (!errPop.hidden && !errPop.contains?.(ev?.target) && !errBadge.contains?.(ev?.target)) errPop.hidden = true; };
    window.addEventListener?.('message', onSandboxMsg);
    document.addEventListener?.('click', onDocClick);

    if (state.rawContent && !state.path) {
      frame.srcdoc = injectSrcdocCspMeta(state.rawContent);
      srcPane.textContent = state.rawContent;
    } else if (state.sandboxUrl) {
      sandboxUrl = state.sandboxUrl.startsWith('http')
        ? state.sandboxUrl
        : `${state.baseUrl.replace(/\/$/, '')}${state.sandboxUrl}`;
      frame.src = sandboxUrl;
    } else {
      const showSandboxFail = () => {
        frame.removeAttribute('src');
        const errBox = el('div', 'wb-empty', tr('loadError'));
        frameWrap.replaceChildren(errBox);
      };
      fetch(buildApiUrl('/sandbox-init'))
        .then((r) => (r.ok ? r.json() : null))
        .then((res) => {
          if (res && res.ok && res.url) {
            sandboxUrl = res.url.startsWith('http') ? res.url : `${state.baseUrl.replace(/\/$/, '')}${res.url}`;
            frame.src = sandboxUrl;
          } else {
            showSandboxFail();
          }
        })
        .catch(() => {
          showSandboxFail();
        });
    }
    const cleanup = () => {
      window.removeEventListener?.('message', onSandboxMsg);
      document.removeEventListener?.('click', onDocClick);
    };
    cleanup.setMode = (next) => void setLayout(next);
    cleanup.reload = reloadSandbox;
    cleanup.getState = () => ({ mode: layoutMode, canAnnotate: layoutMode !== 'source', rawText: state.textBuffer || state.rawContent || '' });
    return cleanup;
  }

  // ── Engine 4a: Data Table Stage (CSV / TSV / JSONL) ───────────────────────
  function mountTableStage() {
    toolsEl.replaceChildren();
    stageEl.replaceChildren();

    const PAGE_SIZE = 200;
    let viewMode = 'table';
    let filterQuery = '';
    let sortCol = -1;
    let sortDir = 0; // 0: original, 1: asc, -1: desc
    let page = 0;

    const cleanP = state.path.split(/[?#]/)[0];
    const ext = (cleanP.includes('.') ? cleanP.split('.').pop() || '' : '').toLowerCase();
    const isJsonl =
      ext === 'jsonl' ||
      ext === 'ndjson' ||
      Boolean(state.meta?.mime && /jsonl|ndjson/i.test(state.meta.mime)) ||
      (!ext && /^\s*\{/.test(state.textBuffer || state.rawContent || ''));
    if (!state.textBuffer && state.rawContent) {
      state.textBuffer = state.rawContent;
    }
    const parseCurrentBuffer = () => {
      let srcTxt = state.textBuffer || '';
      if (state.truncated && srcTxt.length > 0) {
        const lastNl = srcTxt.lastIndexOf('\n');
        if (lastNl > 0) srcTxt = srcTxt.slice(0, lastNl + 1);
      }
      return isJsonl
        ? parseJsonLinesTable(srcTxt)
        : parseDelimitedTable(srcTxt, ext === 'tsv' || ext === 'tab' ? '\t' : '');
    };

    let parsed = parseCurrentBuffer();

    const modeSeg = el('div', 'wb-seg');
    const btnTbl = el('button', 'wb-seg-btn', tr('viewTable'));
    const btnRaw = el('button', 'wb-seg-btn', tr('viewRaw'));
    btnTbl.type = btnRaw.type = 'button';

    const tableBar = el('div', 'wb-table-bar');
    const searchInput = el('input', 'wb-input');
    searchInput.type = 'search';
    searchInput.placeholder = tr('filterPh');
    searchInput.style.minWidth = '210px';

    const rightControls = el('div', 'wb-top-right');
    const countPill = el('span', 'wb-pill', '');
    const btnPrev = el('button', 'wb-btn', tr('prevPage'));
    const pageInfo = el('span', 'wb-mono-readout', '1 / 1');
    const btnNext = el('button', 'wb-btn', tr('nextPage'));
    const btnMore = el('button', 'wb-btn', tr('loadMore'));
    btnPrev.type = btnNext.type = btnMore.type = 'button';
    rightControls.append(countPill, btnPrev, pageInfo, btnNext, btnMore);
    tableBar.append(searchInput, rightControls);

    const scrollWrap = el('div', 'wb-table-scroll');
    const tableEl = el('table', 'wb-table');
    scrollWrap.appendChild(tableEl);

    const rawPane = el('pre', 'wb-source-pane');
    rawPane.style.borderLeft = '0';
    rawPane.hidden = true;

    stageEl.append(tableBar, scrollWrap, rawPane);

    function renderGrid() {
      const q = filterQuery.trim().toLowerCase();
      const indexed = [];
      for (let i = 0; i < parsed.rows.length; i++) {
        const r = parsed.rows[i];
        if (!q || r.some((cell) => String(cell).toLowerCase().includes(q))) {
          indexed.push({ origIdx: i + 1, cells: r });
        }
      }
      if (sortCol >= 0 && sortDir !== 0) {
        indexed.sort((a, b) => {
          const va = a.cells[sortCol] ?? '';
          const vb = b.cells[sortCol] ?? '';
          const na = Number(va);
          const nb = Number(vb);
          if (va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb)) {
            return (na - nb) * sortDir;
          }
          return String(va).localeCompare(String(vb)) * sortDir;
        });
      }

      const totalPages = Math.max(1, Math.ceil(indexed.length / PAGE_SIZE));
      if (page >= totalPages) page = totalPages - 1;
      if (page < 0) page = 0;

      const rowLabel = q ? `${indexed.length} / ${parsed.rows.length} ${tr('rowsUnit')}` : `${parsed.rows.length} ${tr('rowsUnit')}`;
      const colLabel = `${parsed.headers.length} ${tr('colsUnit')}`;
      countPill.textContent = `${rowLabel} · ${colLabel}`;
      setMetaPills([`${parsed.rows.length} ${tr('rowsUnit')}`, colLabel, state.meta?.size ? formatBytes(state.meta.size) : '']);

      pageInfo.textContent = `${page + 1} / ${totalPages}`;
      btnPrev.disabled = page <= 0;
      btnNext.disabled = page >= totalPages - 1;
      btnMore.hidden = !(state.truncated && state.nextOffset > 0);

      tableEl.replaceChildren();
      if (parsed.headers.length === 0) {
        scrollWrap.replaceChildren(el('div', 'wb-empty', tr('emptyData')));
        return;
      }
      if (!scrollWrap.contains(tableEl)) scrollWrap.replaceChildren(tableEl);

      const thead = document.createElement('thead');
      const headTr = document.createElement('tr');
      headTr.appendChild(el('th', 'wb-col-idx', '#'));
      parsed.headers.forEach((h, colIdx) => {
        const arrow = sortCol === colIdx ? (sortDir === 1 ? ' ↑' : sortDir === -1 ? ' ↓' : '') : '';
        const th = el('th', '', `${h}${arrow}`);
        th.onclick = () => {
          if (sortCol !== colIdx) {
            sortCol = colIdx;
            sortDir = 1;
          } else if (sortDir === 1) {
            sortDir = -1;
          } else {
            sortCol = -1;
            sortDir = 0;
          }
          renderGrid();
        };
        headTr.appendChild(th);
      });
      thead.appendChild(headTr);

      const tbody = document.createElement('tbody');
      const slice = indexed.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
      for (const item of slice) {
        const trRow = document.createElement('tr');
        trRow.appendChild(el('td', 'wb-col-idx', String(item.origIdx)));
        for (let c = 0; c < parsed.headers.length; c++) {
          const val = item.cells[c] ?? '';
          const td = el('td', '', val);
          if (val.length > 36) td.title = val;
          trRow.appendChild(td);
        }
        tbody.appendChild(trRow);
      }
      tableEl.append(thead, tbody);
    }

    searchInput.oninput = () => {
      filterQuery = searchInput.value || '';
      page = 0;
      renderGrid();
    };
    btnPrev.onclick = () => { if (page > 0) { page -= 1; renderGrid(); } };
    btnNext.onclick = () => { page += 1; renderGrid(); };
    btnMore.onclick = async () => {
      if (!state.truncated || !state.nextOffset) return;
      btnMore.disabled = true;
      try {
        const nextMeta = await fetch(buildApiUrl('/meta', { headBytes: 262144, offset: state.nextOffset })).then((r) => r.json());
        if (nextMeta && typeof nextMeta.textSlice === 'string') {
          state.textBuffer += nextMeta.textSlice;
          state.truncated = Boolean(nextMeta.truncated);
          state.nextOffset = Number(nextMeta.nextOffset || 0);
          parsed = parseCurrentBuffer();
          rawPane.textContent = state.textBuffer;
          renderGrid();
        }
      } catch {}
      btnMore.disabled = false;
    };

    const syncMode = () => {
      btnTbl.setAttribute('data-active', viewMode === 'table' ? '1' : '0');
      btnRaw.setAttribute('data-active', viewMode === 'raw' ? '1' : '0');
      tableBar.hidden = viewMode !== 'table';
      scrollWrap.hidden = viewMode !== 'table';
      rawPane.hidden = viewMode !== 'raw';
      if (viewMode === 'raw') rawPane.textContent = state.textBuffer;
    };
    btnTbl.onclick = () => { viewMode = 'table'; syncMode(); };
    btnRaw.onclick = () => { viewMode = 'raw'; syncMode(); };
    modeSeg.append(btnTbl, btnRaw);
    toolsEl.appendChild(modeSeg);

    syncMode();
    renderGrid();
    return () => {};
  }

  // ── Engine 4b: Font Waterfall Specimen Stage (TTF / OTF / WOFF2) ──────────
  function mountFontStage() {
    toolsEl.replaceChildren();
    stageEl.replaceChildren();

    const familyName = `PrismPreviewFont_${Date.now()}`;
    const defaultSpecimen =
      'Tiếng Việt chuẩn đẹp · The quick brown fox jumps over the lazy dog · 0123456789 != === => <= ->';
    let ligaOn = true;

    const input = el('input', 'wb-input');
    input.type = 'text';
    input.value = defaultSpecimen;
    input.placeholder = tr('fontPh');
    input.style.minWidth = '240px';

    const btnLiga = el('button', 'wb-btn', tr('fontLiga'));
    btnLiga.type = 'button';
    btnLiga.setAttribute('data-active', '1');

    toolsEl.append(input, btnLiga);

    const scroll = el('div', 'wb-font-scroll');
    const sampleNodes = [];
    for (const sz of [12, 16, 24, 36, 56]) {
      const card = el('div', 'wb-font-row');
      card.appendChild(el('span', 'wb-font-size-tag', `${sz}px`));
      const sp = el('div', 'wb-font-sample', defaultSpecimen);
      sp.style.fontSize = `${sz}px`;
      sp.style.fontFamily = `"${familyName}", var(--wb-font-sans)`;
      card.appendChild(sp);
      sampleNodes.push(sp);
      scroll.appendChild(card);
    }

    const glyphCard = el('div', 'wb-font-row');
    const grid = el('div', 'wb-glyph-grid');
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*()_+-=[]{};:\'",.<>/?\\|~`';
    for (const ch of chars) {
      const cell = el('span', 'wb-glyph-cell', ch);
      cell.style.fontFamily = `"${familyName}", var(--wb-font-mono)`;
      grid.appendChild(cell);
    }
    glyphCard.appendChild(grid);
    scroll.appendChild(glyphCard);
    stageEl.appendChild(scroll);

    const syncLiga = () => {
      const feat = ligaOn ? '"liga" 1, "calt" 1' : '"liga" 0, "calt" 0';
      for (const sp of sampleNodes) sp.style.fontFeatureSettings = feat;
      btnLiga.setAttribute('data-active', ligaOn ? '1' : '0');
    };
    syncLiga();

    input.oninput = () => {
      const txt = input.value || defaultSpecimen;
      for (const sp of sampleNodes) sp.textContent = txt;
    };
    btnLiga.onclick = () => {
      ligaOn = !ligaOn;
      syncLiga();
    };

    const ext = (state.path.split('.').pop() || 'FONT').toUpperCase();
    setMetaPills([ext, state.meta?.size ? formatBytes(state.meta.size) : '']);

    let loadedFontFace = null;
    let disposed = false;
    if (typeof FontFace === 'function' && document.fonts) {
      const face = new FontFace(familyName, `url("${buildApiUrl('/stream')}")`);
      face
        .load()
        .then((loaded) => {
          if (disposed) return;
          loadedFontFace = loaded;
          document.fonts.add(loaded);
        })
        .catch(() => {
          if (disposed) return;
          setMetaPills([ext, tr('loadError')]);
          scroll.insertBefore(el('div', 'wb-empty', tr('loadError')), scroll.firstChild);
        });
    }
    return () => {
      disposed = true;
      if (loadedFontFace && document.fonts && typeof document.fonts.delete === 'function') {
        try { document.fonts.delete(loadedFontFace); } catch {}
        loadedFontFace = null;
      }
    };
  }

  // ── Fallback Plain Text Stage ─────────────────────────────────────────────
  function mountPlainTextStage() {
    toolsEl.replaceChildren();
    stageEl.replaceChildren();

    let wrapOn = true;
    const pane = el('pre', 'wb-source-pane');
    pane.style.borderLeft = '0';
    pane.setAttribute('data-wrap', '1');
    pane.textContent = state.textBuffer || state.rawContent || '';

    const btnWrap = el('button', 'wb-btn', tr('wrapLines'));
    btnWrap.type = 'button';
    btnWrap.setAttribute('data-active', '1');
    btnWrap.onclick = () => {
      wrapOn = !wrapOn;
      pane.setAttribute('data-wrap', wrapOn ? '1' : '0');
      btnWrap.setAttribute('data-active', wrapOn ? '1' : '0');
    };

    const btnCopy = el('button', 'wb-btn', tr('copyText'));
    btnCopy.type = 'button';
    btnCopy.onclick = () => void copyPlainText(pane.textContent || '');
    toolsEl.append(btnWrap, btnCopy);

    if (state.truncated && state.nextOffset > 0) {
      const btnMore = el('button', 'wb-btn', tr('loadMore'));
      btnMore.type = 'button';
      const mountSeq = loadSeq;
      let loadingMore = false;
      btnMore.onclick = async () => {
        if (loadingMore || loadSeq !== mountSeq) return;
        loadingMore = true;
        btnMore.disabled = true;
        try {
          const nextMeta = await fetch(buildApiUrl('/meta', { headBytes: 262144, offset: state.nextOffset })).then((r) => r.json());
          if (loadSeq !== mountSeq) return;
          if (nextMeta && typeof nextMeta.textSlice === 'string') {
            state.textBuffer += nextMeta.textSlice;
            state.truncated = Boolean(nextMeta.truncated);
            state.nextOffset = Number(nextMeta.nextOffset || 0);
            pane.appendChild(document.createTextNode(nextMeta.textSlice));
            if (!state.truncated) btnMore.hidden = true;
          }
        } catch {} finally {
          loadingMore = false;
          if (loadSeq === mountSeq) btnMore.disabled = false;
        }
      };
      toolsEl.appendChild(btnMore);
    }

    setMetaPills([state.meta?.size ? formatBytes(state.meta.size) : '']);
    stageEl.appendChild(pane);
    return () => {};
  }

  // ── Master Loader & Dispatcher ────────────────────────────────────────────
  let loadSeq = 0;

  async function mountCurrentResource() {
    const seq = ++loadSeq;
    state.onThemeRefresh = null;
    if (typeof state.cleanupFn === 'function') {
      try { state.cleanupFn(); } catch {}
      state.cleanupFn = null;
    }

    applyThemeAttrs();
    const displayTitle = state.name || (state.path ? state.path.split(/[\\/]/).pop() : '') || (state.kind === 'mermaid' ? 'Mermaid Diagram' : 'Workbench');
    titleEl.textContent = displayTitle;
    titleEl.title = state.path || displayTitle;
    if (typeof document !== 'undefined') document.title = displayTitle;

    // Fetch /meta when path is given and not pure in-memory payload
    if (state.path && !state.rawContent) {
      stageEl.replaceChildren(el('div', 'wb-empty', tr('loading')));
      try {
        const res = await fetch(buildApiUrl('/meta', { headBytes: 262144, offset: 0 }));
        const meta = await res.json();
        if (seq !== loadSeq) return;
        if (!res.ok || meta?.ok === false) {
          stageEl.replaceChildren(el('div', 'wb-empty', `${tr('loadError')}${meta?.error ? ': ' + meta.error : ''}`));
          return;
        }
        state.meta = meta;
        if (meta.name && !state.name) {
          state.name = meta.name;
          titleEl.textContent = meta.name;
          if (typeof document !== 'undefined') document.title = meta.name;
        }
        if (state.kind === 'auto' || !state.kind) {
          state.kind = detectWorkbenchKind(state.path, meta.mime || '');
        } else if (state.kind === 'pdf' && !isVerifiedPdfResource()) {
          state.kind = detectWorkbenchKind(state.path, meta.mime || '');
          if (state.kind === 'pdf') state.kind = 'text';
        }
        state.textBuffer = typeof meta.textSlice === 'string' ? meta.textSlice : '';
        state.truncated = Boolean(meta.truncated);
        state.nextOffset = Number(meta.nextOffset || 0);
      } catch {
        if (seq !== loadSeq) return;
        if (state.kind === 'auto' || !state.kind) {
          state.kind = detectWorkbenchKind(state.path, '');
        } else if (state.kind === 'pdf' && !isVerifiedPdfResource()) {
          state.kind = detectWorkbenchKind(state.path, '');
          if (state.kind === 'pdf') state.kind = 'text';
        }
      }
    } else if (state.kind === 'auto' || !state.kind) {
      state.kind = state.rawContent.includes('<svg') ? 'mermaid' : detectWorkbenchKind(state.path, '');
    } else if (state.kind === 'pdf' && !isVerifiedPdfResource()) {
      state.kind = state.rawContent.includes('<svg') ? 'mermaid' : detectWorkbenchKind(state.path, state.meta?.mime || '');
      if (state.kind === 'pdf') state.kind = 'text';
    }

    if (state.kind === 'video') {
      state.cleanupFn = mountMediaStage(false);
    } else if (state.kind === 'audio') {
      state.cleanupFn = mountMediaStage(true);
    } else if (state.kind === 'image') {
      state.cleanupFn = mountPanZoomStage({ isVector: false, imgUrl: buildApiUrl('/stream') });
    } else if (state.kind === 'svg' || state.kind === 'mermaid') {
      let svgTxt = state.rawContent || state.textBuffer || '';
      if (!svgTxt && state.path && state.kind === 'svg') {
        try {
          svgTxt = await fetch(buildApiUrl('/stream')).then((r) => (r.ok ? r.text() : ''));
        } catch {}
      } else if (state.truncated && state.path && state.kind === 'svg') {
        try {
          const fullTxt = await fetch(buildApiUrl('/stream')).then((r) => (r.ok ? r.text() : ''));
          if (fullTxt) svgTxt = fullTxt;
        } catch {}
      }
      if (seq !== loadSeq) return;
      if (svgTxt.includes('<svg')) {
        state.cleanupFn = mountPanZoomStage({ isVector: true, svgMarkup: svgTxt, rawSource: svgTxt });
      } else if (state.kind === 'mermaid' && !svgTxt) {
        stageEl.replaceChildren(el('div', 'wb-empty', tr('waitingMermaid')));
      } else {
        state.textBuffer = svgTxt;
        state.cleanupFn = mountPlainTextStage();
      }
    } else if (state.kind === 'html') {
      state.cleanupFn = mountHtmlOrPdfStage(false);
    } else if (state.kind === 'pdf') {
      state.cleanupFn = mountHtmlOrPdfStage(true);
    } else if (state.kind === 'table') {
      state.cleanupFn = mountTableStage();
    } else if (state.kind === 'font') {
      state.cleanupFn = mountFontStage();
    } else if (state.kind === 'markdown' || state.kind === 'data') {
      const mountSeq = loadSeq;
      const rawTxt = state.rawContent || state.textBuffer || '';
      const dotIdx = String(state.path || state.name || '').lastIndexOf('.');
      const ext = dotIdx >= 0 ? String(state.path || state.name || '').slice(dotIdx).toLowerCase() : '';
      const loadMoreFn = async (btnMore) => {
        if (!state.truncated || loadSeq !== mountSeq) return;
        btnMore.disabled = true;
        try {
          const nextMeta = await fetch(buildApiUrl('/meta', { headBytes: 262144, offset: state.nextOffset })).then((r) => r.json());
          if (loadSeq !== mountSeq) return;
          if (nextMeta && typeof nextMeta.textSlice === 'string') {
            state.textBuffer += nextMeta.textSlice;
            state.truncated = Boolean(nextMeta.truncated);
            state.nextOffset = Number(nextMeta.nextOffset || 0);
            void mountCurrentResource();
          }
        } catch {} finally {
          if (loadSeq === mountSeq) btnMore.disabled = false;
        }
      };
      state.cleanupFn = state.kind === 'markdown'
        ? mdStageApi.mountMarkdownStage({ rawText: rawTxt, state, toolsEl, stageEl, setMetaPills, loadMoreFn })
        : dataStageApi.mountDataStage({ rawText: rawTxt, ext, state, toolsEl, stageEl, setMetaPills, loadMoreFn });
    } else {
      state.cleanupFn = mountPlainTextStage();
    }

    const stNow = state.cleanupFn?.getState?.() || null;
    const canAnnotate = stNow ? Boolean(stNow.canAnnotate) : (state.kind === 'html' || state.kind === 'svg' || state.kind === 'image');
    try {
      if (window.parent && window.parent !== window) {
        let targetOrigin = '*';
        try {
          if (typeof document !== 'undefined' && document.referrer) {
            const ref = new URL(document.referrer);
            if (
              ref.origin &&
              ref.origin !== 'null' &&
              (ref.protocol === 'vscode-file:' ||
                ref.protocol === 'app:' ||
                ((ref.protocol === 'http:' || ref.protocol === 'https:') &&
                  /^(?:127\.0\.0\.1|localhost|\[::1\])$/i.test(ref.hostname)))
            ) {
              targetOrigin = ref.origin;
            }
          }
        } catch {}
        window.parent.postMessage({ type: 'ag-prism-workbench-ready', kind: state.kind, canAnnotate }, targetOrigin);
      }
    } catch {}
  }

  // Live theme / language / payload hot-sync via postMessage (strictly parent-frame only)
  window.addEventListener('message', (ev) => {
    if (!ev || (typeof window.parent !== 'undefined' && ev.source !== window.parent)) return;
    const expectedOrigin = resolveParentOrigin();
    if (expectedOrigin && ev.origin !== expectedOrigin) return;
    const d = ev.data;
    if (!d || typeof d !== 'object') return;

    if (d.type === 'theme-change' && d.payload) {
      if (d.payload.themeType === 'light' || d.payload.themeType === 'dark') {
        state.theme = d.payload.themeType;
      }
      if (d.payload.cssVariables && typeof d.payload.cssVariables === 'object') {
        const cv = d.payload.cssVariables;
        for (const [k, v] of Object.entries(cv)) {
          if (typeof k === 'string' && k.startsWith('--')) htmlEl.style.setProperty(k, String(v));
        }
        if (cv['--ag-cs-tonal-0']) htmlEl.style.setProperty('--wb-bg', String(cv['--ag-cs-tonal-0']));
        if (cv['--ag-cs-tonal-1']) htmlEl.style.setProperty('--wb-surface', String(cv['--ag-cs-tonal-1']));
        if (cv['--ag-cs-tonal-2']) htmlEl.style.setProperty('--wb-panel', String(cv['--ag-cs-tonal-2']));
        if (cv['--ag-cs-tonal-3']) htmlEl.style.setProperty('--wb-elevated', String(cv['--ag-cs-tonal-3']));
        if (cv['--font-sans']) htmlEl.style.setProperty('--wb-font-sans', String(cv['--font-sans']));
      }
      applyThemeAttrs();
      if (typeof state.onThemeRefresh === 'function') state.onThemeRefresh();
      return;
    }

    if (d.type === 'ag-prism-workbench-reload') {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        if (!d.path || d.path === state.path) {
          state.meta = null;
          state.textBuffer = '';
          void mountCurrentResource();
        }
      }
      return;
    }

    if (d.type === 'ag-prism-workbench-command') {
      if (d.action === 'toggle-source') state.cleanupFn?.setMode?.();
      else if (d.action === 'toggle-toc') state.cleanupFn?.toggleToc?.();
      else if (d.action === 'toggle-width') state.cleanupFn?.toggleWidth?.();
      else if (d.action === 'reload') state.cleanupFn?.reload?.();
      return;
    }

    if (d.type === 'ag-prism-workbench-sync') {
      let needRemount = false;
      const prevLang = state.lang;
      if (d.theme === 'light' || d.theme === 'dark') state.theme = d.theme;
      if (d.palette) state.palette = d.palette;
      if (d.lightPreset) state.lightPreset = d.lightPreset;
      if (d.accent) state.accent = d.accent;
      if (d.corners) state.corners = d.corners;
      if (d.lang) state.lang = d.lang;
      if (d.title) state.name = d.title;
      if (typeof d.floatingComposerInset === 'number') {
        htmlEl.style.setProperty('--ag-floating-composer-inset', `${Math.max(0, Math.round(d.floatingComposerInset))}px`);
      }
      if (d.cssVariables && typeof d.cssVariables === 'object') {
        const cv = d.cssVariables;
        for (const [k, v] of Object.entries(cv)) {
          if (typeof k === 'string' && k.startsWith('--')) htmlEl.style.setProperty(k, String(v));
        }
        if (cv['--ag-cs-tonal-0']) htmlEl.style.setProperty('--wb-bg', String(cv['--ag-cs-tonal-0']));
        if (cv['--ag-cs-tonal-1']) htmlEl.style.setProperty('--wb-surface', String(cv['--ag-cs-tonal-1']));
        if (cv['--ag-cs-tonal-2']) htmlEl.style.setProperty('--wb-panel', String(cv['--ag-cs-tonal-2']));
        if (cv['--ag-cs-tonal-3']) htmlEl.style.setProperty('--wb-elevated', String(cv['--ag-cs-tonal-3']));
        if (cv['--font-sans']) htmlEl.style.setProperty('--wb-font-sans', String(cv['--font-sans']));
      }

      if (d.kind && d.kind !== state.kind) {
        state.kind = d.kind;
        needRemount = true;
      }
      if (typeof d.path === 'string' && d.path !== state.path) {
        state.path = d.path;
        state.meta = null;
        state.name = d.title || '';
        state.rawContent = '';
        state.sandboxUrl = '';
        needRemount = true;
      }
      if (typeof d.rawContent === 'string' && d.rawContent !== state.rawContent) {
        state.rawContent = d.rawContent;
        if (!d.kind && d.rawContent.includes('<svg') && state.kind !== 'svg') {
          state.kind = 'mermaid';
        }
        needRemount = true;
      }

      applyThemeAttrs();
      if (needRemount || state.lang !== prevLang) {
        void mountCurrentResource();
      } else if (typeof state.onThemeRefresh === 'function') {
        state.onThemeRefresh();
      }
    }
  });

  window.addEventListener('hashchange', () => {
    const nextHash = readHashParams();
    const nextRaw = nextHash.get('raw') || '';
    const nextTitle = nextHash.get('title') || '';
    if (nextRaw && nextRaw !== state.rawContent) {
      state.rawContent = nextRaw;
      if (nextTitle) state.name = nextTitle;
      if (nextRaw.includes('<svg') && state.kind !== 'svg') state.kind = 'mermaid';
      void mountCurrentResource();
    }
  });

  window.addEventListener('contextmenu', (ev) => {
    if (!ev || ev.shiftKey || ev.defaultPrevented || !window.parent || window.parent === window) return;
    const t = ev.target && ev.target.nodeType === 1 ? ev.target : ev.target?.parentElement;
    if (!t) return;
    const linkEl = t.closest?.('a[href]');
    const codeEl = !linkEl ? t.closest?.('pre code, pre, .wb-md-code-wrap') : null;
    const href = linkEl ? String(linkEl.getAttribute('href') || '').trim() : '';
    let codeText = '', codeLang = '';
    if (codeEl) {
      const ce = codeEl.classList?.contains?.('wb-md-code-wrap') ? codeEl.querySelector('code') || codeEl : codeEl;
      codeText = String(ce?.textContent || '');
      codeLang = String(codeEl.querySelector?.('.wb-md-code-lang')?.textContent || '').trim().toLowerCase();
    }
    let selectedText = '';
    try { selectedText = String(window.getSelection?.()?.toString?.() || '').trim(); } catch {}
    const stageState = state.cleanupFn?.getState?.() || null;
    const isCanvasMode = stageState ? Boolean(stageState.canAnnotate) : (state.kind === 'html' || state.kind === 'svg' || state.kind === 'image');
    const contextKind = href ? 'link' : codeText ? 'code-block' : (state.kind === 'image' && isCanvasMode) ? 'image' : 'preview';
    ev.preventDefault();
    postToParent({
      type: 'ag-prism-workbench-contextmenu',
      path: state.path,
      title: state.name || state.path,
      clientX: ev.clientX,
      clientY: ev.clientY,
      workbenchKind: state.kind,
      isCanvasMode,
      canAnnotate: isCanvasMode,
      contextKind,
      selectedText,
      codeText,
      codeLang,
      href,
      markdownText: stageState?.rawText || state.rawContent || state.textBuffer || '',
      isSourceMode: stageState?.mode === 'source',
      canToggleWidth: Boolean(stageState?.canToggleWidth),
      widthMode: stageState?.widthMode || 'centered',
    });
  });

  window.addEventListener?.('pointerdown', (ev) => {
    if (ev && ev.button !== 2) postToParent({ type: 'ag-prism-workbench-dismiss' });
  }, true);
  window.addEventListener?.('keydown', (ev) => {
    if (ev && ev.key === 'Escape') postToParent({ type: 'ag-prism-workbench-dismiss' });
  }, true);

  void mountCurrentResource();
}

export function renderWorkbenchHtml(ctx = {}) {
  const filePath = String(ctx.path ?? ctx.filePath ?? '');
  const rawKind = String(ctx.kind || 'auto').trim().toLowerCase();
  const resolvedKind =
    rawKind && rawKind !== 'auto' && SUPPORTED_KINDS.has(rawKind)
      ? rawKind
      : ctx.rawContent && String(ctx.rawContent).includes('<svg')
      ? 'mermaid'
      : detectWorkbenchKind(filePath, ctx.mime || '');

  const theme = ctx.theme === 'light' ? 'light' : 'dark';
  const palette = ['obsidian', 'warm', 'claude', 'host'].includes(ctx.palette) ? ctx.palette : 'obsidian';
  const lightPreset = ctx.lightPreset === 'alabaster' ? 'alabaster' : 'crystal';
  const rawAccent = ctx.accent || ctx.accentTone || 'follow';
  const accent = ['follow', 'cobalt', 'iris', 'amber', 'mono'].includes(rawAccent) ? rawAccent : 'follow';
  const rawCorners = ctx.corners || ctx.cornerStyle || 'balanced';
  const corners = ['sharp', 'balanced', 'soft'].includes(rawCorners) ? rawCorners : 'balanced';
  const rawLang = String(ctx.lang || ctx.language || 'vi').trim();
  const rawLangLow = rawLang.toLowerCase().replace(/_/g, '-');
  const embed = ctx.embed === 'aux' ? 'aux' : '';
  const lang = !rawLang || /^vi(?:$|-)|^vietnamese|^tiếng việt|^tieng viet|^tieng-viet/.test(rawLangLow) ? 'vi' : 'en';
  const fileName = String(ctx.name ?? ctx.fileName ?? (extractFileName(filePath) || (resolvedKind === 'mermaid' ? 'Mermaid Diagram' : 'Workbench')));

  const explicitKind = rawKind && rawKind !== 'auto' && SUPPORTED_KINDS.has(rawKind) ? rawKind : '';
  const initKind = explicitKind
    ? explicitKind
    : ctx.rawContent && String(ctx.rawContent).includes('<svg')
    ? 'mermaid'
    : filePath || ctx.mime
    ? resolvedKind
    : '';

  const initPayload = {
    baseUrl: ctx.baseUrl || '',
    token: ctx.token || '',
    path: filePath,
    name: ctx.name !== undefined || ctx.fileName !== undefined ? String(ctx.name ?? ctx.fileName) : '',
    kind: initKind,
    theme: ctx.theme ? theme : '',
    palette: ctx.palette ? palette : '',
    lightPreset: ctx.lightPreset ? lightPreset : '',
    accent: ctx.accent || ctx.accentTone ? accent : '',
    corners: ctx.corners || ctx.cornerStyle ? corners : '',
    lang: ctx.lang || ctx.language ? lang : '',
    embed,
    rawContent: typeof ctx.rawContent === 'string' ? ctx.rawContent : '',
    sandboxUrl: typeof ctx.sandboxUrl === 'string' ? ctx.sandboxUrl : '',
    meta: ctx.meta && typeof ctx.meta === 'object' ? ctx.meta : null,
  };

  const inlineJs = [
    `const EXT_KIND_MAP = ${JSON.stringify(EXT_KIND_MAP)};`,
    detectWorkbenchKind.toString().replace(/^export\s+/, ''),
    parseDelimitedTable.toString().replace(/^export\s+/, ''),
    parseJsonLinesTable.toString().replace(/^export\s+/, ''),
    formatTimecodeMs.toString().replace(/^export\s+/, ''),
    createWorkbenchSvgTools.toString().replace(/^export\s+/, ''),
    createWorkbenchMdStage.toString().replace(/^export\s+/, ''),
    createWorkbenchSvgStage.toString().replace(/^export\s+/, ''),
    createWorkbenchDataStage.toString().replace(/^export\s+/, ''),
    bootPrismWorkbench.toString(),
    `bootPrismWorkbench(${serializeSafeJson(initPayload)}, ${serializeSafeJson(WORKBENCH_I18N)});`,
  ].join('\n');

  const embedAttr = embed ? ` data-wb-embed="${escapeHtml(embed)}"` : '';
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" data-wb-theme="${escapeHtml(theme)}" data-wb-palette="${escapeHtml(palette)}" data-wb-light-preset="${escapeHtml(lightPreset)}" data-wb-accent="${escapeHtml(accent)}" data-wb-corners="${escapeHtml(corners)}"${embedAttr}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(fileName)}</title>
<style id="ag-prism-workbench-css">${WORKBENCH_CSS}</style>
</head>
<body>
<div id="wb-app">
  <header id="wb-topbar">
    <div class="wb-top-left">
      <span id="wb-title" class="wb-filename" title="${escapeHtml(filePath || fileName)}">${escapeHtml(fileName)}</span>
      <div id="wb-meta-pills" class="wb-top-left"></div>
    </div>
    <div id="wb-mode-tools" class="wb-top-right"></div>
  </header>
  <main id="wb-stage"></main>
</div>
<div id="wb-toast" role="status" aria-live="polite"></div>
<script>${inlineJs}</script>
</body>
</html>`;
}

export default {
  WORKBENCH_I18N,
  detectWorkbenchKind,
  parseDelimitedTable,
  parseJsonLinesTable,
  formatTimecodeMs,
  renderWorkbenchHtml,
};
