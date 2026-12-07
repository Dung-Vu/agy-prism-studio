// AGY Prism Studio - Channel 7 Wallpaper Settings UI (vi + en, 0 innerHTML)
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
  if (!G) return;
  const NO_TR_ATTRS = [['translate', 'no'], ['data-no-translate', 'true'], ['data-ag-localization-skip', 'true'], ['data-agy-no-translate', 'true'], ['data-antigravity-zh-skip', '1'], ['data-ag-no-i18n', '']];
  const I18N_KEYS = 'title|desc|enableLabel|on|off|pickBtn|applyBtn|clearBtn|pathPh|opacityLabel|blurLabel|dimLabel|convOverlayLabel|fitLabel|fitCover|fitContain|pauseBlurLabel|pauseBlurDesc|stIdle|stOffline|stActiveImg|stActiveVid|stBlobFallback|stVideoBlocked|stManualPath|stCanceled|stPicking|stSaving|stCleared|errUnsupportedExt|errSensitivePath|errSymlink|errUncDevice|errNotFound|errInvalidMagic|errTooLarge|errBlobTooLarge|errGeneric'.split('|');

  const I18N_ROWS = {
    en:
      'Custom Static / Live Wallpaper (Beta)|Beta experimental feature (off by default, may evolve across versions): 100% local images & MP4/WebM, zero external network requests, auto 0fps sleep on blur or chat.|Enable Wallpaper (Beta)|On|Off|Choose Image / Video|Apply|Clear|Enter absolute path to local image or MP4/WebM video…|Opacity|Gaussian Blur|Eye-Care Dim|Chat Area Scrim|Fit Mode|Cover|Contain|Pause Video on Blur|Automatically pauses video wallpaper when window loses focus or minimizes.|Wallpaper disabled (Beta · 0 resource usage).|Prism background daemon is offline; wallpaper service unavailable.|Static image wallpaper active (Beta · local read-only stream).|Live video wallpaper active (Beta · auto 0fps sleep on blur/hide).|Restricted by host security policy; automatically switched to <= 8 MB safe image fallback.|Video stream restricted by host security policy or failed to decode. Try a static image (<= 8 MB) instead.|Paste the absolute local media file path above and click Apply.|File selection canceled.|Opening native file picker…|Validating and saving wallpaper settings…|Wallpaper cleared and local port released.|Unsupported format: only JPG/PNG/WebP/GIF/AVIF/MP4/WebM allowed (no SVG/HTML/scripts).|Blocked for security: system and credential directories (.ssh/.aws/.gemini/Windows) are forbidden.|Blocked for security: symbolic links are not allowed as wallpaper files.|Blocked for security: UNC network paths and NT device paths are forbidden.|File not found or unreadable. Check the path and try again.|Magic-byte check failed: file contents do not match its extension.|File size exceeds the maximum allowed limit.|Image exceeds the 8 MB safe fallback limit. Compress the image or allow local loopback stream.|Action failed. Check file path and permissions.',
    vi:
      "Hình nền tĩnh / động tùy chỉnh (Beta)|Tính năng thử nghiệm Beta (tắt mặc định, có thể thay đổi qua các phiên bản): 100% đọc ảnh và MP4/WebM cục bộ, không gửi yêu cầu mạng ngoài, tự nghỉ 0fps khi mất tiêu điểm hoặc vào chat.|Bật hình nền (Beta)|Bật|Tắt|Chọn ảnh / video|Áp dụng|Xóa|Nhập đường dẫn tuyệt đối tới ảnh hoặc video MP4/WebM cục bộ…|Độ mờ đục|Làm mờ Gaussian|Làm tối dịu mắt|Lớp phủ vùng chat|Chế độ vừa khung|Lấp đầy|Vừa khít|Tạm dừng video khi mất tiêu điểm|Tự động tạm dừng hình nền video khi cửa sổ mất tiêu điểm hoặc thu nhỏ.|Đã tắt hình nền (Beta · 0 tiêu tốn tài nguyên).|Dịch vụ nền Prism đang ngoại tuyến; dịch vụ hình nền không khả dụng.|Hình nền ảnh tĩnh đang bật (Beta · luồng chỉ đọc cục bộ).|Hình nền video động đang bật (Beta · tự nghỉ 0fps khi mất tiêu điểm/ẩn).|Bị giới hạn bởi chính sách bảo mật Host; đã tự động chuyển sang ảnh dự phòng an toàn <= 8 MB.|Luồng video bị chính sách bảo mật Host giới hạn hoặc giải mã thất bại. Hãy thử dùng ảnh tĩnh (<= 8 MB).|Dán đường dẫn tuyệt đối của tệp media cục bộ ở trên rồi nhấp Áp dụng.|Đã hủy chọn tệp.|Đang mở trình chọn tệp hệ thống…|Đang kiểm tra và lưu cài đặt hình nền…|Đã xóa hình nền và giải phóng cổng cục bộ.|Định dạng không hỗ trợ: chỉ cho phép JPG/PNG/WebP/GIF/AVIF/MP4/WebM (cấm SVG/HTML/script).|Bị chặn vì bảo mật: cấm truy cập thư mục hệ thống và thông tin xác thực (.ssh/.aws/.gemini/Windows).|Bị chặn vì bảo mật: không cho phép dùng liên kết tượng trưng (symlink) làm tệp hình nền.|Bị chặn vì bảo mật: cấm dùng đường dẫn mạng UNC và đường dẫn thiết bị NT.|Không tìm thấy hoặc không đọc được tệp. Hãy kiểm tra đường dẫn và thử lại.|Kiểm tra magic-byte thất bại: nội dung tệp không khớp với phần mở rộng.|Kích thước tệp vượt quá giới hạn tối đa cho phép.|Ảnh vượt giới hạn dự phòng an toàn 8 MB. Hãy nén ảnh hoặc cho phép luồng loopback cục bộ.|Thao tác thất bại. Kiểm tra đường dẫn tệp và quyền truy cập.",
  };

  const WALLPAPER_I18N = Object.fromEntries(
    Object.entries(I18N_ROWS).map(([lang, row]) => {
      const vals = row.split('|');
      const map = {};
      for (let i = 0; i < I18N_KEYS.length; i++) map[I18N_KEYS[i]] = vals[i] || '';
      return [lang, map];
    })
  );

  function normalizeLang(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!s || s === 'auto') return '';
    if (/^vi\b/.test(s) || s === 'vietnamese' || s === 'tieng viet' || s === 'tiếng việt') return 'vi';
    if (/^en\b/.test(s) || s === 'english') return 'en';
    return '';
  }

  function resolveLang(doc, ctx) {
    if (ctx && ctx.lang) {
      const l = normalizeLang(ctx.lang);
      if (l) return l;
    }
    if (ctx && typeof ctx.getLang === 'function') {
      const l = normalizeLang(ctx.getLang());
      if (l) return l;
    }
    try {
      const de = doc && doc.documentElement;
      if (de && typeof de.getAttribute === 'function') {
        const l1 = normalizeLang(de.getAttribute('data-ag-cs-lang'));
        if (l1) return l1;
        const l2 = normalizeLang(de.getAttribute('data-ag-prism-lang'));
        if (l2) return l2;
      }
      const navObj = G && 'navigator' in G ? G.navigator : (typeof navigator !== 'undefined' ? navigator : null);
      const navLang = normalizeLang(navObj?.language || '');
      if (navLang) return navLang;
    } catch {}
    return 'en';
  }

  function markNoTrOwned(el) {
    if (el && typeof el.setAttribute === 'function') {
      for (let i = 0; i < NO_TR_ATTRS.length; i++) {
        el.setAttribute(NO_TR_ATTRS[i][0], NO_TR_ATTRS[i][1]);
      }
      el.setAttribute('data-ag-owned', '1');
    }
    return el;
  }

  const ERR_KEY_MAP = {
    'unsupported-extension': 'errUnsupportedExt', 'blocked-sensitive-path': 'errSensitivePath', 'symlink-not-allowed': 'errSymlink',
    'blocked-unc-or-device': 'errUncDevice', 'invalid-scheme': 'errUncDevice', 'file-not-found': 'errNotFound', 'not-a-regular-file': 'errNotFound',
    'file-unreadable': 'errNotFound', 'empty-file': 'errNotFound', 'invalid-magic-bytes': 'errInvalidMagic', 'file-too-large': 'errTooLarge',
    'blob-size-limit-exceeded': 'errBlobTooLarge', 'blob-image-only': 'stVideoBlocked', 'video-stream-blocked': 'stVideoBlocked',
    'manual-input-required': 'stManualPath', 'bridge-offline': 'stOffline', 'bridge-disposed': 'stOffline',
  };
  const mapErrorCode = (code, pack) => pack[ERR_KEY_MAP[code]] || pack.errGeneric;

  function mountWallpaperUi(slotEl, ctx = {}) {
    if (!slotEl) return null;
    const win = (ctx && ctx.window) || (typeof window !== 'undefined' ? window : G);
    const doc = (ctx && ctx.document) || slotEl.ownerDocument || (win && win.document) || (typeof document !== 'undefined' ? document : null);
    if (!doc) return null;
    const guard = typeof ctx.runGuardedMut === 'function' ? ctx.runGuardedMut : (fn) => fn();
    const resolveClient = () => (win && win.__agPrismWallpaper) || G.__agPrismWallpaper || null;
    const resolveBridge = () => (win && win.__agPrismWallpaperBridge) || G.__agPrismWallpaperBridge || resolveClient()?.bridge || null;
    const existingHandle = slotEl.__agPrismWpUiHandle;
    if (existingHandle && existingHandle.root && existingHandle.root.parentElement === slotEl) {
      existingHandle.updateLang(resolveLang(doc, ctx));
      const client = resolveClient();
      if (client && typeof client.getState === 'function') existingHandle.syncState(client.getState());
      return existingHandle;
    }
    const mk = (tag, cls, txt) => { const el = doc.createElement(tag); if (cls) el.className = cls; if (txt !== undefined) el.textContent = String(txt); return el; };
    const mkBtn = (cls, txt, testId) => { const b = mk('button', cls, txt); b.type = 'button'; if (testId) b.setAttribute('data-testid', testId); return b; };
    const segBtnCls = (ctx && ctx.btnClass) || 'ag-cs-seg-btn data-[pressed]:bg-secondary data-[pressed]:text-foreground';
    let curLang = resolveLang(doc, ctx);
    let pack = WALLPAPER_I18N[curLang] || WALLPAPER_I18N.en;
    let busy = false;
    let customStatus = null;
    let lastState = { enabled: false, mediaPath: '', mediaType: '', opacity: 0.28, blurPx: 4, dimOverlay: 0.45, convOverlay: null, fit: 'cover', pauseOnBlur: true, renderMode: 'idle', lastError: '', bridgeOnline: Boolean(resolveBridge()?.isOnline?.()) };
    const isLightTheme = () => doc.documentElement?.getAttribute?.('data-ag-cs-theme') === 'light' || /\b(?:theme-light|light-theme|light)\b/.test(String(doc.body?.className || ''));
    const defaultConvOverlay = () => (isLightTheme() ? 0.66 : 0.52);

    const card = mk('div', 'ag-prism-wp-card');
    card.setAttribute('data-testid', 'prism-wallpaper-card'); card.setAttribute('data-ag-cs-lang', curLang); markNoTrOwned(card);

    const headRow = mk('div', 'ag-prism-wp-row'), headMeta = mk('div', 'ag-prism-wp-meta');
    const titleEl = mk('span', 'ag-prism-wp-title', pack.title), descEl = mk('span', 'ag-prism-wp-desc', pack.desc);
    headMeta.appendChild(titleEl); headMeta.appendChild(descEl);
    const enableGrp = mk('div', 'ag-cs-seg-group'); enableGrp.setAttribute('role', 'group'); enableGrp.setAttribute('data-ui-kind', 'switch'); enableGrp.setAttribute('data-switch-on', '0');
    const enableThumb = mk('span', 'ag-cs-switch-thumb'); enableThumb.setAttribute('aria-hidden', 'true');
    const enableOnBtn = mkBtn(segBtnCls, pack.on, 'prism-wp-enable-on'), enableOffBtn = mkBtn(segBtnCls, pack.off, 'prism-wp-enable-off');
    enableGrp.appendChild(enableThumb); enableGrp.appendChild(enableOnBtn); enableGrp.appendChild(enableOffBtn);
    headRow.appendChild(headMeta); headRow.appendChild(enableGrp);

    const pathRow = mk('div', 'ag-prism-wp-path-row'), pathInput = mk('input', 'ag-prism-wp-path-input');
    pathInput.type = 'text'; pathInput.setAttribute('data-testid', 'prism-wp-path-input'); pathInput.setAttribute('placeholder', pack.pathPh); pathInput.setAttribute('autocomplete', 'off'); pathInput.setAttribute('spellcheck', 'false');
    const pickBtn = mkBtn('ag-cs-thought-btn', pack.pickBtn, 'prism-wp-pick-btn'), applyBtn = mkBtn('ag-cs-thought-btn', pack.applyBtn, 'prism-wp-apply-btn'), clearBtn = mkBtn('ag-cs-thought-btn', pack.clearBtn, 'prism-wp-clear-btn');
    pathRow.appendChild(pathInput); pathRow.appendChild(pickBtn); pathRow.appendChild(applyBtn); pathRow.appendChild(clearBtn);

    const slidersGrid = mk('div', 'ag-prism-wp-sliders');
    const mkSlider = (testId, labelText, min, max, step, valText) => {
      const wrap = mk('div', 'ag-prism-wp-slider-item'), head = mk('div', 'ag-prism-wp-slider-head'), lbl = mk('span', '', labelText), val = mk('span', 'ag-prism-wp-slider-val', valText);
      head.appendChild(lbl); head.appendChild(val);
      const inp = mk('input', 'ag-prism-wp-range'); inp.type = 'range'; inp.min = String(min); inp.max = String(max); inp.step = String(step); inp.setAttribute('data-testid', testId);
      wrap.appendChild(head); wrap.appendChild(inp); slidersGrid.appendChild(wrap);
      return { lbl, val, inp };
    };
    const opacityCtrl = mkSlider('prism-wp-opacity', pack.opacityLabel, 0.05, 0.85, 0.01, '28%');
    const blurCtrl = mkSlider('prism-wp-blur', pack.blurLabel, 0, 24, 1, '4 px');
    const dimCtrl = mkSlider('prism-wp-dim', pack.dimLabel, 0, 0.85, 0.01, '45%');
    const convOverlayCtrl = mkSlider('prism-wp-conv-overlay', pack.convOverlayLabel, 0, 1, 0.01, '52%');

    const fitRow = mk('div', 'ag-prism-wp-row'), fitMeta = mk('div', 'ag-prism-wp-meta'), fitLbl = mk('span', 'ag-prism-wp-title', pack.fitLabel);
    fitMeta.appendChild(fitLbl);
    const fitGrp = mk('div', 'ag-cs-seg-group'); fitGrp.setAttribute('role', 'group');
    const fitCoverBtn = mkBtn(segBtnCls, pack.fitCover, 'prism-wp-fit-cover'), fitContainBtn = mkBtn(segBtnCls, pack.fitContain, 'prism-wp-fit-contain');
    fitGrp.appendChild(fitCoverBtn); fitGrp.appendChild(fitContainBtn); fitRow.appendChild(fitMeta); fitRow.appendChild(fitGrp);

    const pauseRow = mk('div', 'ag-prism-wp-row'), pauseMeta = mk('div', 'ag-prism-wp-meta');
    const pauseLbl = mk('span', 'ag-prism-wp-title', pack.pauseBlurLabel), pauseDesc = mk('span', 'ag-prism-wp-desc', pack.pauseBlurDesc);
    pauseMeta.appendChild(pauseLbl); pauseMeta.appendChild(pauseDesc);
    const pauseGrp = mk('div', 'ag-cs-seg-group'); pauseGrp.setAttribute('role', 'group'); pauseGrp.setAttribute('data-ui-kind', 'switch'); pauseGrp.setAttribute('data-switch-on', '1');
    const pauseThumb = mk('span', 'ag-cs-switch-thumb'); pauseThumb.setAttribute('aria-hidden', 'true');
    const pauseOnBtn = mkBtn(segBtnCls, pack.on, 'prism-wp-pause-blur-on'), pauseOffBtn = mkBtn(segBtnCls, pack.off, 'prism-wp-pause-blur-off');
    pauseGrp.appendChild(pauseThumb); pauseGrp.appendChild(pauseOnBtn); pauseGrp.appendChild(pauseOffBtn);
    pauseRow.appendChild(pauseMeta); pauseRow.appendChild(pauseGrp);

    const statusEl = mk('div', 'ag-prism-wp-status', pack.stIdle);
    statusEl.setAttribute('data-testid', 'prism-wp-status'); statusEl.setAttribute('role', 'status'); statusEl.setAttribute('data-tone', 'idle');
    card.appendChild(headRow); card.appendChild(pathRow); card.appendChild(slidersGrid); card.appendChild(fitRow); card.appendChild(pauseRow); card.appendChild(statusEl);

    function setBtnPressed(btn, on) {
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (on) btn.setAttribute('data-pressed', '');
      else btn.removeAttribute('data-pressed');
    }

    function computeStatusView(st) {
      if (customStatus) return customStatus;
      const bridge = resolveBridge();
      const online = st.bridgeOnline !== undefined ? st.bridgeOnline : Boolean(bridge?.isOnline?.());
      if (!online) return { tone: 'warn', text: pack.stOffline };
      if (st.lastError) return { tone: 'error', text: mapErrorCode(st.lastError, pack) };
      if (st.mediaError) return { tone: 'error', text: mapErrorCode(st.mediaError, pack) };
      if (!st.enabled) return { tone: 'idle', text: pack.stIdle };
      if (st.renderMode === 'blob-fallback') return { tone: 'warn', text: pack.stBlobFallback };
      if (st.mediaType === 'video') return { tone: 'ok', text: pack.stActiveVid };
      if (st.mediaType === 'image') return { tone: 'ok', text: pack.stActiveImg };
      return { tone: 'idle', text: pack.stIdle };
    }

    function renderUiFromState() {
      guard(() => {
        enableGrp.setAttribute('data-switch-on', lastState.enabled ? '1' : '0');
        setBtnPressed(enableOnBtn, lastState.enabled);
        setBtnPressed(enableOffBtn, !lastState.enabled);

        // Sync backend path only when input is unfocused to avoid interrupting user typing
        if (doc.activeElement !== pathInput && pathInput.value !== (lastState.mediaPath || '')) {
          pathInput.value = lastState.mediaPath || '';
        }

        const op = Number.isFinite(Number(lastState.opacity)) ? Number(lastState.opacity) : 0.28;
        const bl = Number.isFinite(Number(lastState.blurPx)) ? Number(lastState.blurPx) : 4;
        const dm = Number.isFinite(Number(lastState.dimOverlay)) ? Number(lastState.dimOverlay) : 0.45;
        const hasCo = lastState.convOverlay !== null && lastState.convOverlay !== undefined && lastState.convOverlay !== '' && Number.isFinite(Number(lastState.convOverlay));
        const co = hasCo ? Number(lastState.convOverlay) : defaultConvOverlay();

        opacityCtrl.inp.value = String(op); opacityCtrl.val.textContent = `${Math.round(op * 100)}%`;
        blurCtrl.inp.value = String(bl); blurCtrl.val.textContent = `${Math.round(bl)} px`;
        dimCtrl.inp.value = String(dm); dimCtrl.val.textContent = `${Math.round(dm * 100)}%`;
        convOverlayCtrl.inp.value = String(co); convOverlayCtrl.val.textContent = `${Math.round(co * 100)}%`;

        const isContain = lastState.fit === 'contain';
        setBtnPressed(fitCoverBtn, !isContain); setBtnPressed(fitContainBtn, isContain);
        const pBlur = lastState.pauseOnBlur !== false;
        pauseGrp.setAttribute('data-switch-on', pBlur ? '1' : '0');
        setBtnPressed(pauseOnBtn, pBlur); setBtnPressed(pauseOffBtn, !pBlur);
        pickBtn.disabled = applyBtn.disabled = clearBtn.disabled = busy;
        const sv = computeStatusView(lastState);
        statusEl.setAttribute('data-tone', sv.tone); statusEl.textContent = sv.text;
      });
    }

    function updateLang(nextLangRaw) {
      const navObj = win && 'navigator' in win ? win.navigator : (G && 'navigator' in G ? G.navigator : (typeof navigator !== 'undefined' ? navigator : null));
      const nextCode = normalizeLang(nextLangRaw) || normalizeLang(navObj?.language || '') || 'en';
      if (nextCode === curLang) return;
      curLang = nextCode; pack = WALLPAPER_I18N[curLang] || WALLPAPER_I18N.en; customStatus = null;
      guard(() => {
        card.setAttribute('data-ag-cs-lang', curLang);
        titleEl.textContent = pack.title; descEl.textContent = pack.desc;
        enableOnBtn.textContent = pauseOnBtn.textContent = pack.on; enableOffBtn.textContent = pauseOffBtn.textContent = pack.off;
        pathInput.setAttribute('placeholder', pack.pathPh);
        pickBtn.textContent = pack.pickBtn; applyBtn.textContent = pack.applyBtn; clearBtn.textContent = pack.clearBtn;
        opacityCtrl.lbl.textContent = pack.opacityLabel; blurCtrl.lbl.textContent = pack.blurLabel; dimCtrl.lbl.textContent = pack.dimLabel; convOverlayCtrl.lbl.textContent = pack.convOverlayLabel;
        fitLbl.textContent = pack.fitLabel; fitCoverBtn.textContent = pack.fitCover; fitContainBtn.textContent = pack.fitContain;
        pauseLbl.textContent = pack.pauseBlurLabel; pauseDesc.textContent = pack.pauseBlurDesc;
      });
      renderUiFromState();
    }

    function syncState(next) { if (next && typeof next === 'object') { lastState = { ...lastState, ...next }; renderUiFromState(); } }

    async function saveConfigPatch(patch, opts = {}) {
      const bridge = resolveBridge();
      if (!bridge || !bridge.isOnline()) { customStatus = { tone: 'warn', text: pack.stOffline }; renderUiFromState(); return { ok: false, offline: true }; }
      if (!opts.silentBusy) { busy = true; customStatus = { tone: 'idle', text: pack.stSaving }; renderUiFromState(); }
      try {
        const res = await bridge.saveConfig(patch);
        if (res && res.ok && res.config) {
          customStatus = null;
          const client = resolveClient();
          lastState = client && typeof client.applyConfig === 'function' ? client.applyConfig(res.config) : { ...lastState, ...res.config, lastError: '' };
        } else {
          customStatus = { tone: 'error', text: mapErrorCode(res && res.code, pack) };
          if (res && res.config) lastState = { ...lastState, ...res.config };
        }
        return res;
      } finally { busy = false; renderUiFromState(); }
    }

    enableOnBtn.addEventListener('click', () => {
      const typed = String(pathInput.value || '').trim();
      void saveConfigPatch(typed && typed !== lastState.mediaPath ? { enabled: true, mediaPath: typed } : { enabled: true });
    });
    enableOffBtn.addEventListener('click', () => void saveConfigPatch({ enabled: false }));

    pickBtn.addEventListener('click', async () => {
      if (busy) return;
      const bridge = resolveBridge();
      if (!bridge || !bridge.isOnline()) { customStatus = { tone: 'warn', text: pack.stOffline }; renderUiFromState(); return; }
      busy = true; customStatus = { tone: 'idle', text: pack.stPicking }; renderUiFromState();
      try {
        const res = await bridge.pickMedia({ autoEnable: true, lang: curLang });
        if (res && res.canceled) customStatus = { tone: 'idle', text: pack.stCanceled };
        else if (res && res.manualRequired) { customStatus = { tone: 'warn', text: pack.stManualPath }; try { pathInput.focus?.(); } catch {} }
        else if (res && res.ok && res.config) {
          customStatus = null; pathInput.value = res.config.mediaPath || '';
          const client = resolveClient();
          lastState = client && typeof client.applyConfig === 'function' ? client.applyConfig(res.config) : { ...lastState, ...res.config, lastError: '' };
        } else customStatus = { tone: 'error', text: mapErrorCode(res && res.code, pack) };
      } finally { busy = false; renderUiFromState(); }
    });
    applyBtn.addEventListener('click', () => { const typed = String(pathInput.value || '').trim(); void saveConfigPatch(typed ? { mediaPath: typed, enabled: true } : { mediaPath: '', enabled: false }); });
    pathInput.addEventListener('keydown', (ev) => { if (ev && ev.key === 'Enter') { ev.preventDefault?.(); applyBtn.click?.(); } });

    clearBtn.addEventListener('click', async () => {
      if (busy) return;
      const bridge = resolveBridge();
      if (!bridge || !bridge.isOnline()) { customStatus = { tone: 'warn', text: pack.stOffline }; renderUiFromState(); return; }
      busy = true; renderUiFromState();
      try {
        const res = await bridge.clearMedia();
        if (res && res.ok && res.config) {
          pathInput.value = ''; customStatus = { tone: 'idle', text: pack.stCleared };
          const client = resolveClient();
          lastState = client && typeof client.applyConfig === 'function' ? client.applyConfig(res.config) : { ...lastState, ...res.config, lastError: '' };
        } else customStatus = { tone: 'error', text: mapErrorCode(res && res.code, pack) };
      } finally { busy = false; renderUiFromState(); }
    });

    let pendingPreviewPatch = null;
    let previewRafId = 0;
    const cancelPreviewRaf = () => {
      if (previewRafId) {
        try { (win?.cancelAnimationFrame || (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null))?.(previewRafId); } catch {}
        previewRafId = 0;
      }
      pendingPreviewPatch = null;
    };
    const flushPreviewPatch = () => {
      previewRafId = 0;
      const patch = pendingPreviewPatch;
      pendingPreviewPatch = null;
      if (patch) resolveClient()?.previewVisualVars?.(patch);
    };
    const schedulePreviewPatch = (patch) => {
      pendingPreviewPatch = pendingPreviewPatch ? { ...pendingPreviewPatch, ...patch } : { ...patch };
      const rAF = win?.requestAnimationFrame || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
      if (!rAF) { flushPreviewPatch(); return; }
      if (!previewRafId) previewRafId = rAF(flushPreviewPatch);
    };

    const bindSlider = (ctrl, key, fmt) => {
      ctrl.inp.addEventListener('input', () => {
        const v = Number(ctrl.inp.value);
        if (!Number.isFinite(v)) return;
        lastState[key] = v; ctrl.val.textContent = fmt(v);
        schedulePreviewPatch({ [key]: v });
      });
      ctrl.inp.addEventListener('change', () => {
        const v = Number(ctrl.inp.value);
        if (!Number.isFinite(v)) return;
        cancelPreviewRaf();
        resolveClient()?.previewVisualVars?.({ [key]: v });
        void saveConfigPatch({ [key]: v }, { silentBusy: true });
      });
    };

    bindSlider(opacityCtrl, 'opacity', (v) => `${Math.round(v * 100)}%`);
    bindSlider(blurCtrl, 'blurPx', (v) => `${Math.round(v)} px`);
    bindSlider(dimCtrl, 'dimOverlay', (v) => `${Math.round(v * 100)}%`);
    bindSlider(convOverlayCtrl, 'convOverlay', (v) => `${Math.round(v * 100)}%`);

    fitCoverBtn.addEventListener('click', () => { resolveClient()?.previewVisualVars?.({ fit: 'cover' }); void saveConfigPatch({ fit: 'cover' }, { silentBusy: true }); });
    fitContainBtn.addEventListener('click', () => { resolveClient()?.previewVisualVars?.({ fit: 'contain' }); void saveConfigPatch({ fit: 'contain' }, { silentBusy: true }); });
    pauseOnBtn.addEventListener('click', () => void saveConfigPatch({ pauseOnBlur: true }, { silentBusy: true }));
    pauseOffBtn.addEventListener('click', () => void saveConfigPatch({ pauseOnBlur: false }, { silentBusy: true }));

    let unsub = null;
    const client = resolveClient();
    if (client) {
      if (typeof client.getState === 'function') lastState = { ...lastState, ...client.getState() };
      if (typeof client.subscribe === 'function') {
        unsub = client.subscribe((st) => {
          if (card.isConnected === false) { try { unsub?.(); } catch {} unsub = null; return; }
          syncState(st);
        });
      }
    }

    guard(() => { while (slotEl.firstChild) slotEl.removeChild(slotEl.firstChild); slotEl.hidden = false; slotEl.removeAttribute?.('hidden'); slotEl.appendChild(card); });
    renderUiFromState();

    const bridge = resolveBridge();
    if (bridge && bridge.isOnline() && !lastState.mediaPath && !lastState.enabled) {
      void bridge.getConfig().then((res) => {
        if (res && res.ok && res.config) {
          const liveClient = resolveClient();
          syncState(liveClient && typeof liveClient.applyConfig === 'function' ? liveClient.applyConfig(res.config) : { ...res.config, bridgeOnline: true });
        }
      });
    }

    const handle = {
      root: card, updateLang, syncState,
      destroy() { cancelPreviewRaf(); try { unsub?.(); } catch {} unsub = null; try { card.remove?.(); } catch {} if (slotEl.__agPrismWpUiHandle === handle) slotEl.__agPrismWpUiHandle = null; },
    };
    slotEl.__agPrismWpUiHandle = handle;
    return handle;
  }

  const exported = { WALLPAPER_I18N, mountWallpaperUi };
  G.__prismMountWallpaperUi = mountWallpaperUi; G.__agPrismWallpaperSettingsUi = exported;
  if (typeof window !== 'undefined') { window.__prismMountWallpaperUi = mountWallpaperUi; window.__agPrismWallpaperSettingsUi = exported; }
  if (typeof module === 'object' && module.exports) module.exports = exported;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
