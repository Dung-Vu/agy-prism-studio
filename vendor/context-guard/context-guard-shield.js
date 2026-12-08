// AGY Prism Studio -- Ch24 Context Guard Shield, CSS & Overlay UI Helpers
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
  if (!G) return;

  const THRESHOLDS = Object.freeze(['off', '75', '80', '85', '90']);
  const SCROLL_NAV_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' ']);
  const FALLBACK_COPY = Object.freeze({
    title: 'Auto-Compact Threshold',
    titleTip: 'Trigger /compact automatically when context usage reaches threshold',
    clearBtn: 'Clean Restart',
    clearTip: 'Start a fresh conversation carrying a redacted brief (alias: /clear)',
    off: 'Off',
    briefHead: '[Clean Restart]',
    briefGoal: 'Goal',
    briefLatest: 'Latest progress',
    briefNext: 'Focus next',
    briefTail: 'Continue cleanly from this state.',
    countdownPrefix: 'Context at',
    countdownSuffix: 's until /compact',
    cancelBtn: 'Cancel',
    snoozeBtn: 'Snooze 2m',
    compactNowBtn: 'Compact now',
  });

  const CARD_CSS =
    '.ag-pcg-sec{grid-column:2;margin-top:8px;padding-top:8px;border-top:1px solid var(--d,rgba(148,163,184,.18));display:flex;flex-direction:column;gap:6px;font-family:var(--ui,system-ui,sans-serif);}\n' +
    '.ag-pcg-hd{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;line-height:1.2;color:var(--mu,#94a3b8);}\n' +
    '.ag-pcg-lbl{font-weight:600;color:var(--f,#eef1f7);}\n' +
    '.ag-pcg-clr{border:1px solid var(--d,rgba(148,163,184,.24));background:var(--ct,rgba(148,163,184,.1));color:var(--f,#eef1f7);border-radius:6px;padding:2px 7px;font-size:10.5px;font-weight:500;cursor:pointer;}\n' +
    '.ag-pcg-clr:hover,.ag-pcg-btn:hover{border-color:var(--ac,#3186ff);color:var(--f,#eef1f7);}\n' +
    '.ag-pcg-seg{display:flex;align-items:center;gap:4px;flex-wrap:wrap;}\n' +
    '.ag-pcg-btn{flex:1 1 auto;min-width:34px;border:1px solid var(--d,rgba(148,163,184,.22));background:var(--ct,rgba(148,163,184,.08));color:var(--mu,#94a3b8);border-radius:6px;padding:3px 6px;font-size:10.5px;font-weight:500;cursor:pointer;text-align:center;}\n' +
    '.ag-pcg-btn[aria-pressed="true"]{background:var(--sl,rgba(49,134,255,.18));color:var(--f,#eef1f7);border-color:var(--ac,#3186ff);font-weight:600;}';

  const BANNER_CSS =
    '.ag-pcg-cd{position:fixed;right:18px;bottom:84px;z-index:2147482000;display:flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:min(460px,calc(100vw - 24px));padding:8px 11px;border-radius:10px;border:1px solid var(--ag-cs-border-2,rgba(148,163,184,.34));background:var(--ag-cs-menu-bg,var(--background,rgba(18,20,28,.94)));color:var(--foreground,#eef1f7);box-shadow:0 10px 28px -8px rgba(0,0,0,.48);font-family:var(--ag-cs-ui-stack,system-ui,sans-serif);font-size:12px;line-height:1.3;pointer-events:auto;}\n' +
    '.ag-pcg-cd-msg{font-weight:500;white-space:nowrap;}\n' +
    '.ag-pcg-cd-acts{display:inline-flex;align-items:center;gap:5px;}\n' +
    '.ag-pcg-cd-btn{border:1px solid var(--ag-cs-border-1,rgba(148,163,184,.28));background:var(--ag-cs-pill-bg,rgba(148,163,184,.12));color:inherit;border-radius:6px;padding:3px 8px;font:inherit;font-size:11px;font-weight:500;cursor:pointer;}\n' +
    '.ag-pcg-cd-btn:hover{border-color:var(--ag-cs-accent,#3186ff);}\n' +
    '.ag-pcg-cd-btn[data-primary="1"]{background:var(--primary,#3186ff);color:var(--primary-foreground,#fff);border-color:transparent;}';

  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const safe = (fn) => { try { return fn(); } catch {} };
  const ga = (el, k) => el?.getAttribute?.(k);
  const sa = (el, k, v) => el?.setAttribute?.(k, v);
  const q = (el, s) => el?.querySelector?.(s) || null;
  const qa = (el, s) => Array.from(el?.querySelectorAll?.(s) || []);
  const i18nApi = () => G.__agPrismContextGuardI18n || (typeof window !== 'undefined' && window.__agPrismContextGuardI18n) || null;

  function resolveLocaleIdx(rawLang, doc, win) {
    const api = i18nApi();
    if (api && typeof api.resolveLocaleIdx === 'function') return api.resolveLocaleIdx(rawLang, doc, win);
    const raw = String(
      (rawLang && rawLang !== 'auto' ? rawLang : '') ||
        ga(doc?.documentElement, 'data-ag-cs-lang') ||
        ga(doc?.documentElement, 'data-ag-prism-lang') ||
        win?.navigator?.languages?.[0] ||
        win?.navigator?.language ||
        ''
    ).trim().toLowerCase().replace(/_/g, '-');
    if (!raw || raw === 'vi' || raw.startsWith('vi-')) return 0;
    return 1;
  }

  function tCopy(k, idx) {
    const api = i18nApi();
    if (api && typeof api.getCopyText === 'function') return api.getCopyText(k, idx);
    return FALLBACK_COPY[k] || '';
  }

  function markNoTranslate(el) {
    if (!el || typeof el.setAttribute !== 'function') return el;
    for (const [k, v] of [['data-ag-prism-cg-owned', '1'], ['data-ag-no-i18n', '1'], ['translate', 'no'], ['data-no-translate', 'true'], ['data-ag-localization-skip', 'true'], ['data-antigravity-zh-skip', '1']]) {
      el.setAttribute(k, v);
    }
    return el;
  }

  function redactText(input) {
    return String(input || '')
      .replace(/```[\s\S]*?```/g, ' [code] ')
      .replace(/-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----/g, '[REDACTED_KEY]')
      .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[REDACTED]@')
      .replace(/([?&](?:api_?key|key|token|access_token|refresh_token|secret|password)=)[^&\s]+/gi, '$1[REDACTED]')
      .replace(/\b((?:api_?key|access_token|refresh_token|client_secret|secret_?key|password|token)\s*[:=]\s*["']?)[^\s"',;]+/gi, '$1[REDACTED]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED]')
      .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
      .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{25,}|AKIA[0-9A-Z]{16})\b/g, '[REDACTED_TOKEN]')
      .replace(/\s+/g, ' ').trim();
  }

  function parseClearCommand(raw) {
    const m = /^\/clear(?:\s+([\s\S]+))?$/i.exec(String(raw || '').replace(/\u200B/g, '').trim());
    if (!m) return null;
    const arg = String(m[1] || '').trim();
    if (!arg || arg.toLowerCase() === 'keep') return { mode: 'keep', focus: '' };
    if (/^(?:blank|empty|fresh)$/i.test(arg)) return { mode: 'blank', focus: '' };
    return { mode: 'keep', focus: redactText(arg).slice(0, 240) };
  }

  function findProtoDesc(obj, prop) {
    for (let c = obj ? Object.getPrototypeOf(obj) : null; c; c = Object.getPrototypeOf(c)) {
      const d = Object.getOwnPropertyDescriptor(c, prop);
      if (d) return d;
    }
    return null;
  }

  function isEditableTarget(t) {
    if (!t || typeof t !== 'object') return false;
    const tag = String(t.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
      Boolean(t.isContentEditable || ga(t, 'contenteditable') === 'true' || t.closest?.('[contenteditable="true"], [data-lexical-editor="true"]'));
  }

  const SCROLL_BOTTOM_BTN_RE = /scroll.?to.?bottom|jump.?to.?bottom|back.?to.?latest|cu\u1ed9n\s+xu\u1ed1ng|xu\u1ed1ng\s+\u0111\u00e1y|m\u1edbi\s+nh\u1ea5t/i;

  function engageScrollShield(ctx) {
    const {
      doc, nowFn, shieldMs, maxMs, getStartCid, detectCascadeId,
      isStreaming, isDestroyed, onUserScrollAt, getActiveShield, setActiveShield, findConvView,
    } = ctx;
    const prev = getActiveShield();
    if (prev) { safe(() => prev.release()); setActiveShield(null); }
    const vp = q(findConvView(), '[data-testid="autoscroll-viewport"]') || q(doc, '[data-testid="autoscroll-viewport"]');
    if (!vp || vp.isConnected === false) return { active: false, release() {} };

    const startCid = getStartCid();
    const hadTop = hasOwn(vp, 'scrollTop'), ownTop = hadTop ? Object.getOwnPropertyDescriptor(vp, 'scrollTop') : null;
    const protoTop = findProtoDesc(vp, 'scrollTop');
    const desc = protoTop?.get && protoTop?.set ? protoTop : (ownTop?.get && ownTop?.set ? ownTop : null);
    let rawTop = desc ? 0 : (Number(vp.scrollTop) || 0);
    const getTop = desc ? () => Number(desc.get.call(vp)) || 0 : () => rawTop;
    const setTop = desc ? (v) => safe(() => desc.set.call(vp, v)) : (v) => { rawTop = Math.max(0, Number(v) || 0); };

    let pinned = getTop(), intentUntil = 0, dy = 0, drag = false, rel = false, sawSt = false, relT = null, topOv = false;
    const t0 = nowFn(), sL = [], ovs = [];
    const shieldTopGet = () => getTop();
    const isIntent = () => drag || nowFn() <= intentUntil;
    const mark = (ms = 400) => { intentUntil = Math.max(intentUntil, nowFn() + ms); };
    const handle = { active: true, release: () => {} };

    const release = () => {
      if (rel) return;
      rel = true; handle.active = false;
      if (relT) { clearTimeout(relT); relT = null; }
      while (sL.length) safe(() => sL.pop()());
      if (topOv) {
        safe(() => {
          const curDesc = Object.getOwnPropertyDescriptor(vp, 'scrollTop');
          if (curDesc?.get === shieldTopGet) {
            if (!hadTop) delete vp.scrollTop;
            else if (ownTop) Object.defineProperty(vp, 'scrollTop', 'value' in ownTop ? { ...ownTop, value: getTop() } : ownTop);
          }
        });
        topOv = false;
      }
      while (ovs.length) {
        const it = ovs.pop();
        safe(() => {
          const curDesc = Object.getOwnPropertyDescriptor(vp, it.n);
          if (curDesc?.value === it.fn) {
            if (!it.had) delete vp[it.n];
            else if (it.d) Object.defineProperty(vp, it.n, it.d);
          }
        });
      }
      if (getActiveShield() === handle) setActiveShield(null);
    };
    handle.release = release;

    safe(() => {
      if (!hadTop || ownTop?.configurable !== false) {
        Object.defineProperty(vp, 'scrollTop', { configurable: true, enumerable: Boolean(ownTop?.enumerable), get: shieldTopGet, set: () => {} });
        topOv = true;
      }
    });
    for (const n of ['scrollTo', 'scroll', 'scrollBy']) {
      safe(() => {
        const had = hasOwn(vp, n), d = had ? Object.getOwnPropertyDescriptor(vp, n) : null;
        if (!had || d?.configurable !== false) {
          const fn = () => {};
          Object.defineProperty(vp, n, { configurable: true, writable: true, enumerable: Boolean(d?.enumerable), value: fn });
          ovs.push({ n, had, d, fn });
        }
      });
    }

    const addSL = (t, ev, fn, o) => { if (t?.addEventListener) { t.addEventListener(ev, fn, o); sL.push(() => t.removeEventListener?.(ev, fn, o)); } };
    const onW = (ev) => { dy = Number(ev?.deltaY) || 0; onUserScrollAt(nowFn()); mark(420); };
    const onT = () => { dy = 0; onUserScrollAt(nowFn()); mark(480); };
    const onPD = (ev) => {
      if (ev?.target?.closest?.('[data-testid="conversation-row-sidebar"]')) { release(); return; }
      const btn = ev?.target?.closest?.('button');
      if (btn && (btn.classList?.contains?.('agy-scroll-bottom') || /(?:^|\s)agy-scroll-bottom(?:\s|$)/.test(String(btn.className || '')) || SCROLL_BOTTOM_BTN_RE.test(`${ga(btn, 'aria-label') || ''} ${ga(btn, 'data-testid') || ''} ${btn.textContent || ''}`))) {
        release();
        return;
      }
      if (ev?.target === vp || vp.contains?.(ev?.target)) { drag = true; mark(450); }
    };
    const onPM = (ev) => { if (drag && (ev?.buttons === undefined || ev.buttons > 0)) mark(350); };
    const onPU = () => { if (drag) { drag = false; mark(220); } };
    const onPC = () => { drag = false; };
    const onKD = (ev) => {
      if (!ev || !SCROLL_NAV_KEYS.has(ev.key) || isEditableTarget(ev.target)) return;
      dy = ev.key === 'ArrowUp' || ev.key === 'PageUp' || ev.key === 'Home' ? -1 : 1;
      onUserScrollAt(nowFn()); mark(380);
    };
    const onSc = () => {
      if (rel || isDestroyed()) return;
      const cur = getTop();
      if ((!isIntent() || (dy < 0 && cur - pinned > 260)) && Math.abs(cur - pinned) > 1) { setTop(pinned); return; }
      pinned = cur;
      if (isIntent() && dy > 0 && (Number(vp.scrollHeight) || 0) - (Number(vp.clientHeight) || 0) - cur <= 24) release();
    };
    addSL(vp, 'wheel', onW, { passive: true, capture: true });
    addSL(doc, 'wheel', onW, { passive: true, capture: true });
    addSL(vp, 'touchstart', onT, { passive: true });
    addSL(vp, 'touchmove', onT, { passive: true });
    addSL(doc, 'pointerdown', onPD, true);
    addSL(doc, 'pointermove', onPM, true);
    addSL(doc, 'pointerup', onPU, true);
    addSL(doc, 'pointercancel', onPC, true);
    addSL(doc, 'keydown', onKD, true);
    addSL(vp, 'scroll', onSc, false);

    const sched = (ms) => {
      if (rel || isDestroyed()) return;
      relT = setTimeout(() => {
        relT = null;
        if (rel || isDestroyed() || vp.isConnected === false) { release(); return; }
        const curCid = detectCascadeId();
        if (startCid !== 'default-session' && curCid !== 'default-session' && curCid !== startCid) { release(); return; }
        const el = nowFn() - t0, st = isStreaming();
        if (st) sawSt = true;
        if (el < maxMs && st) { sched(Math.min(600, maxMs - el)); return; }
        if (sawSt && el < maxMs) { sawSt = false; sched(Math.min(900, maxMs - el)); return; }
        release();
      }, ms);
      relT?.unref?.();
    };
    sched(shieldMs);
    setActiveShield(handle);
    return handle;
  }

  function renderCountdownBanner(ctx) {
    const {
      doc, win, cfg, nowFn, cdState, state,
      removeBanner, cancelCountdown, snoozeCountdown, stopCountdown, getSafetyBlocker, triggerSilentCompact,
    } = ctx;
    if (!cdState || !doc) { removeBanner(); return; }
    const parent = doc.getElementById?.('ag-prism-overlay-portal') || doc.body || doc.documentElement;
    if (!parent) return;
    const idx = resolveLocaleIdx(cfg.lang, doc, win);
    if (!state.bannerStyleEl || state.bannerStyleEl.isConnected === false) {
      state.bannerStyleEl = markNoTranslate(doc.createElement('style'));
      state.bannerStyleEl.id = 'ag-prism-context-guard-cd-css';
      state.bannerStyleEl.textContent = BANNER_CSS;
      (doc.head || parent).appendChild(state.bannerStyleEl);
    }
    if (!state.bannerEl || state.bannerEl.parentNode !== parent) {
      removeBanner();
      state.bannerStyleEl = markNoTranslate(doc.createElement('style'));
      state.bannerStyleEl.id = 'ag-prism-context-guard-cd-css';
      state.bannerStyleEl.textContent = BANNER_CSS;
      (doc.head || parent).appendChild(state.bannerStyleEl);
      const box = markNoTranslate(doc.createElement('div'));
      box.className = 'ag-pcg-cd';
      sa(box, 'data-testid', 'ag-prism-context-guard-countdown');
      sa(box, 'role', 'status');
      sa(box, 'aria-live', 'polite');
      const msg = doc.createElement('span');
      msg.className = 'ag-pcg-cd-msg';
      const acts = doc.createElement('div');
      acts.className = 'ag-pcg-cd-acts';
      const mkAct = (act, label, pri) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'ag-pcg-cd-btn';
        sa(b, 'data-ag-pcg-act', act);
        if (pri) sa(b, 'data-primary', '1');
        b.textContent = label;
        return b;
      };
      const bCancel = mkAct('cancel-countdown', tCopy('cancelBtn', idx), false);
      const bSnooze = mkAct('snooze-countdown', tCopy('snoozeBtn', idx), false);
      const bNow = mkAct('compact-now', tCopy('compactNowBtn', idx), true);
      bCancel.addEventListener('click', (ev) => { ev?.preventDefault?.(); ev?.stopPropagation?.(); cancelCountdown(); });
      bSnooze.addEventListener('click', (ev) => { ev?.preventDefault?.(); ev?.stopPropagation?.(); snoozeCountdown(); });
      bNow.addEventListener('click', (ev) => {
        ev?.preventDefault?.(); ev?.stopPropagation?.();
        if (getSafetyBlocker()) { stopCountdown(); return; }
        triggerSilentCompact();
      });
      acts.append(bCancel, bSnooze, bNow);
      box.append(msg, acts);
      parent.appendChild(box);
      state.bannerEl = box;
      state.bannerMsgEl = msg;
    }
    const remSec = Math.max(0, Math.ceil((cdState.dueAtMs - nowFn()) / 1000));
    if (state.bannerMsgEl) {
      state.bannerMsgEl.textContent = `${tCopy('countdownPrefix', idx)} ${cdState.usedPct}% \u2014 ${remSec}${tCopy('countdownSuffix', idx)}`;
    }
    for (const b of qa(state.bannerEl, 'button[data-ag-pcg-act]')) {
      const a = ga(b, 'data-ag-pcg-act');
      if (a === 'cancel-countdown') b.textContent = tCopy('cancelBtn', idx);
      else if (a === 'snooze-countdown') b.textContent = tCopy('snoozeBtn', idx);
      else if (a === 'compact-now') b.textContent = tCopy('compactNowBtn', idx);
    }
  }

  function renderCardSection(ctx) {
    const {
      doc, win, cfg, state, isDestroyed, getPulseHost, detachCardSection, triggerCleanRestart, persistThreshold,
    } = ctx;
    if (isDestroyed() || !cfg.enabled || !doc) { detachCardSection(); return false; }
    const sr = getPulseHost()?.shadowRoot || null, card = sr?.getElementById?.('context-card') || q(sr, '#context-card');
    if (!sr || !card) return false;
    const idx = resolveLocaleIdx(cfg.lang, doc, win);
    if (state.activeCardRoot !== sr || !state.cardStyleEl || state.cardStyleEl.isConnected === false) {
      detachCardSection(); state.activeCardRoot = sr;
      state.cardStyleEl = markNoTranslate(doc.createElement('style'));
      state.cardStyleEl.textContent = CARD_CSS;
      sr.appendChild(state.cardStyleEl);
    }
    if (!state.cardSectionEl || state.cardSectionEl.parentNode !== card) {
      state.cardSig = '';
      const sec = markNoTranslate(doc.createElement('section')), hd = doc.createElement('div'), lbl = doc.createElement('span'), clrBtn = doc.createElement('button'), seg = doc.createElement('div');
      sec.className = 'ag-pcg-sec'; sa(sec, 'data-testid', 'ag-prism-context-guard-sec');
      hd.className = 'ag-pcg-hd'; lbl.className = 'ag-pcg-lbl';
      clrBtn.type = 'button'; clrBtn.className = 'ag-pcg-clr'; sa(clrBtn, 'data-ag-pcg-act', 'clear');
      clrBtn.addEventListener('click', (ev) => { ev?.preventDefault?.(); ev?.stopPropagation?.(); triggerCleanRestart({ mode: 'keep' }); });
      hd.appendChild(lbl); hd.appendChild(clrBtn); seg.className = 'ag-pcg-seg';
      for (const val of THRESHOLDS) {
        const b = doc.createElement('button');
        b.type = 'button'; b.className = 'ag-pcg-btn'; sa(b, 'data-ag-pcg-th', val);
        b.addEventListener('click', (ev) => { ev?.preventDefault?.(); ev?.stopPropagation?.(); persistThreshold(val); });
        seg.appendChild(b);
      }
      sec.appendChild(hd); sec.appendChild(seg);
      const note = sr.getElementById?.('context-note') || q(sr, '#context-note');
      if (note && note.parentNode === card) card.insertBefore(sec, note); else card.appendChild(sec);
      state.cardSectionEl = sec;
    }
    const titleTxt = tCopy('title', idx), titleTip = tCopy('titleTip', idx);
    const clearTxt = tCopy('clearBtn', idx), clearTip = tCopy('clearTip', idx), offTxt = tCopy('off', idx);
    const sig = `${idx}|${cfg.threshold}|${titleTxt}|${titleTip}|${clearTxt}|${clearTip}|${offTxt}`;
    if (state.cardSig === sig) return true;
    state.cardSig = sig;
    const lblEl = q(state.cardSectionEl, '.ag-pcg-lbl'), clrEl = q(state.cardSectionEl, '.ag-pcg-clr');
    if (lblEl) {
      if (lblEl.textContent !== titleTxt) lblEl.textContent = titleTxt;
      if (lblEl.title !== titleTip) lblEl.title = titleTip;
    }
    if (clrEl) {
      if (clrEl.textContent !== clearTxt) clrEl.textContent = clearTxt;
      if (clrEl.title !== clearTip) clrEl.title = clearTip;
    }
    for (const b of qa(state.cardSectionEl, 'button[data-ag-pcg-th]')) {
      const v = ga(b, 'data-ag-pcg-th'), nxt = v === 'off' ? offTxt : `${v}%`, pr = String(cfg.threshold === v);
      if (b.textContent !== nxt) b.textContent = nxt;
      if (ga(b, 'aria-pressed') !== pr) sa(b, 'aria-pressed', pr);
    }
    return true;
  }

  const CID_GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const SIDE_PANEL_SEL = '[data-side-panel-focus-scope="true"], [data-testid="side-question-panel"], [data-testid="subagent-tab-conversation"]';
  const DIFF_SKIP_SEL = '[data-testid="changed-files-card"], .monaco-diff-editor';
  const APPROVAL_CONTAINER_SEL = [
    '[data-testid="ask-question-entry"]:not([data-testid="ask-question-entry-readonly"])',
    '[data-testid="ask-question-option"]:not([aria-disabled="true"])',
    '[data-testid="run-command-confirmation"]',
    '[data-testid="command-approval-card"]',
    '[data-testid="tool-approval-card"]',
    '[data-testid="takeover-banner"]',
    '[data-testid="takeover-dialog"]',
    '[data-testid="user-takeover-prompt"]',
    '[data-testid="permission-prompt"]',
    '[data-testid="confirm-action-card"]',
  ].join(', ');
  const APPROVAL_BTN_SEL = [
    '[data-testid="run-command-button"]',
    '[data-testid="run-command-confirm-button"]',
    '[data-testid="accept-command-button"]',
    '[data-testid="approve-command-button"]',
    '[data-testid="approve-tool-button"]',
    '[data-testid="takeover-continue-button"]',
  ].join(', ');
  const DIALOG_SKIP_SEL = '[role="dialog"], .agy-overlay, [data-testid="overview-panel"]';
  const STREAM_INDICATOR_SEL = '[data-testid="input-cancel-button"], [data-testid="stop-button"], [data-testid="cancel-button"], [data-is-streaming="true"], [data-streaming="true"], [aria-busy="true"]';
  const PULSE_BAR_SEL = '#ag-prism-pulse-bar, [data-ag-prism-pulse-bar="true"], #ag-pulse-status-bar, [data-ag-pulse-bar="true"]';
  const HIDDEN_CLASS_RE = /(?:^|\s)(?:hidden|invisible)(?:\s|$)/;
  const inSidePanel = (n) => Boolean(n?.closest?.(SIDE_PANEL_SEL));
  const isNodeVisible = (el) => {
    if (!el || el.hidden === true || el.isConnected === false) return false;
    if (ga(el, 'aria-hidden') === 'true' || ga(el, 'hidden') !== null) return false;
    if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return false;
    if (el.classList?.contains?.('hidden') || el.classList?.contains?.('invisible') || (!el.classList && HIDDEN_CLASS_RE.test(String(el.className || '')))) return false;
    if (el.closest?.('[hidden], [inert], [aria-hidden="true"], .hidden, .invisible')) return false;
    if (typeof el.checkVisibility === 'function') {
      try { if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false; } catch {}
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const rect = safe(() => el.getBoundingClientRect());
      if (rect && (rect.width <= 0 || rect.height <= 0)) return false;
    }
    return true;
  };
  const isClickable = (b) => Boolean(b && !inSidePanel(b) && !b.disabled && !b.hasAttribute?.('disabled') && ga(b, 'aria-disabled') !== 'true' && typeof b.click === 'function');

  function readPanePulseBarPct(cid, cv, win) {
    if (!CID_GUID_RE.test(cid) || !cv) return null;
    const urlMatch = String(win?.location?.pathname || '').match(/\/c\/([0-9a-f-]{36})/i);
    const urlCid = urlMatch && urlMatch[1] ? urlMatch[1].toLowerCase() : '';
    if (urlCid && urlCid !== cid) return null;
    for (const bar of qa(cv, PULSE_BAR_SEL)) {
      if (!bar || inSidePanel(bar)) continue;
      const barCv = bar.closest?.('[data-testid="conversation-view"]');
      if (barCv && barCv !== cv) continue;
      const barAttrCid = String(ga(bar, 'data-cascade-id') || ga(bar, 'data-conversation-id') || ga(bar, 'data-ag-prism-cid') || '').trim().toLowerCase();
      if (barAttrCid && barAttrCid !== cid) continue;
      const telApi = win?.__agPrismTelemetry;
      const telSnap = telApi?.getSnapshotForBar ? safe(() => telApi.getSnapshotForBar(bar)) : null;
      const telCid = String(telSnap?.conversationId || telSnap?.cascadeId || telSnap?.speed?.conversationId || '').trim().toLowerCase();
      if (telCid && telCid !== cid) continue;
      if (telSnap && (telSnap.connection === 'local-estimate' || telSnap.source === 'local-estimate')) continue;
      const cvAttrCid = String(ga(cv, 'data-cascade-id') || ga(cv?.closest?.('[data-cascade-id]'), 'data-cascade-id') || '').trim().toLowerCase();
      if (!(barAttrCid === cid || telCid === cid || (!telApi && cvAttrCid === cid))) continue;
      const pm = /(\d+(?:\.\d+)?)\s*%/.exec(bar.shadowRoot?.getElementById?.('context-percent')?.textContent || '');
      if (pm) return Math.round(Number(pm[1]));
    }
    return null;
  }

  function readFiberSlot(rootFiber) {
    for (let fiber = rootFiber, hops = 0; fiber && hops < 24; fiber = fiber.return, hops++) {
      const props = fiber.memoizedProps;
      const val = props?.cascadeId || props?.conversationId || props?.activeConversationId;
      if (typeof val === 'string' && CID_GUID_RE.test(val.trim())) return val.trim().toLowerCase();
    }
    return '';
  }

  function findFiberCid(startEl, cache = null, routeKey = '', fresh = false) {
    return safe(() => {
      if (!startEl || startEl.isConnected === false) return '';
      if (cache && !cache.dirty && cache.cv === startEl && cache.route === routeKey && cache.domNode?.isConnected !== false) {
        if (!fresh && cache.cid) return cache.cid;
        if (cache.propKey) {
          const fastHit = readFiberSlot(cache.domNode?.[cache.propKey]);
          if (fastHit) { cache.cid = fastHit; cache.dirty = false; return fastHit; }
          if (fresh) { cache.cid = ''; cache.dirty = true; }
        }
      }
      for (let domNode = startEl, depth = 0; domNode && depth < 4; domNode = domNode.parentElement, depth++) {
        for (const propKey in domNode) {
          if (propKey[0] !== '_' || !propKey.startsWith('__react')) continue;
          const rootFiber = domNode[propKey];
          if (!rootFiber?.return) continue;
          const hit = readFiberSlot(rootFiber);
          if (hit) {
            if (cache) Object.assign(cache, { dirty: false, cv: startEl, route: routeKey, domNode, propKey, cid: hit });
            return hit;
          }
        }
      }
      if (cache && fresh) { cache.cid = ''; cache.dirty = true; }
      return '';
    }) || '';
  }

  function detectCascadeIdHelper(findConvView, win, cache = null, fresh = false) {
    return safe(() => {
      const cv = findConvView();
      const cid = ga(cv, 'data-cascade-id') || ga(cv?.closest?.('[data-cascade-id]'), 'data-cascade-id') || '';
      if (cid && CID_GUID_RE.test(cid.trim())) return cid.trim().toLowerCase();
      const loc = win?.location, routeKey = loc ? `${loc.pathname || ''}|${loc.search || ''}|${loc.hash || ''}` : '';
      const fiberCid = cv ? findFiberCid(cv, cache, routeKey, fresh) : '';
      if (fiberCid) return fiberCid;
      const m = String(loc?.pathname || '').match(/\/c\/([0-9a-f-]{36})/i);
      return m && m[1] ? m[1].toLowerCase() : 'default-session';
    }) || 'default-session';
  }

  function hookHistoryNav(win, onRouteChange) {
    const hist = win?.history;
    if (!hist || (typeof hist.pushState !== 'function' && typeof hist.replaceState !== 'function')) return null;
    const sym = Symbol.for('agPrism.historyHook');
    let hook = win[sym];
    const pStale = typeof hist.pushState !== 'function' || hist.pushState !== hook?.wrapPush;
    const rStale = typeof hist.replaceState !== 'function' || hist.replaceState !== hook?.wrapReplace;
    if (!hook || (pStale && rStale)) {
      const origPush = typeof hist.pushState === 'function' ? hist.pushState : null;
      const origReplace = typeof hist.replaceState === 'function' ? hist.replaceState : null;
      hook = { origPush, origReplace, wrapPush: null, wrapReplace: null, listeners: new Set() };
      const emit = () => { for (const fn of Array.from(hook.listeners)) safe(fn); };
      try {
        if (origPush) {
          hook.wrapPush = function () { const r = origPush.apply(this, arguments); emit(); return r; };
          hist.pushState = hook.wrapPush;
        }
        if (origReplace) {
          hook.wrapReplace = function () { const r = origReplace.apply(this, arguments); emit(); return r; };
          hist.replaceState = hook.wrapReplace;
        }
      } catch {
        return null;
      }
      win[sym] = hook;
    }
    hook.listeners.add(onRouteChange);
    return () => {
      hook.listeners.delete(onRouteChange);
      if (!hook.listeners.size) {
        safe(() => {
          if (hook.origPush && hist.pushState === hook.wrapPush) hist.pushState = hook.origPush;
          if (hook.origReplace && hist.replaceState === hook.wrapReplace) hist.replaceState = hook.origReplace;
        });
        if (win[sym] === hook) delete win[sym];
      }
    };
  }

  function writeComposer({ doc, win, readDraft, findComposer }, text, { allowEmptyOnly = true } = {}) {
    if (allowEmptyOnly && readDraft().length > 0) return { ok: false, reason: 'draft-present' };
    const ed = findComposer();
    if (!ed) return { ok: false, reason: 'no-editor' };
    try {
      try { ed.focus?.({ preventScroll: true }); } catch { ed.focus?.(); }
      const tag = String(ed.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'INPUT') {
        ed.value = text;
        ed.dispatchEvent?.(new (win.Event || Event)('input', { bubbles: true }));
      } else {
        safe(() => {
          const sel = win?.getSelection?.() || doc?.getSelection?.();
          if (sel?.removeAllRanges && doc?.createRange) {
            const range = doc.createRange();
            range.selectNodeContents(ed); range.collapse(false);
            sel.removeAllRanges(); sel.addRange(range);
          }
        });
        if (!(typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, text))) {
          ed.textContent = text;
          ed.dispatchEvent?.(new (win.Event || Event)('input', { bubbles: true }));
        }
      }
      return { ok: true, editor: ed };
    } catch { return { ok: false, reason: 'insert-failed' }; }
  }

  function findSlashCompactTarget(doc) {
    for (const el of qa(doc, '[id^="typeahead-item-"][role="option"], [role="option"], [data-testid*="command-item"]')) {
      if (!el || ga(el, 'aria-disabled') === 'true' || q(el, '[data-testid="menu-category-row"], [aria-disabled="true"]')) continue;
      const id = String(ga(el, 'id') || ''), tid = String(ga(el, 'data-testid') || '').toLowerCase();
      if (!(id.startsWith('typeahead-item-') || tid.includes('command-item') || el.closest?.('[role="listbox"], [data-testid*="slash"], [data-testid*="typeahead"]'))) continue;
      const lbl = q(el, '[data-testid="menu-option-label"]');
      if (lbl) {
        const lv = String(lbl.textContent || '').trim().toLowerCase();
        if (lv === 'compact' || lv === '/compact') return { opt: el, clickTarget: lbl };
        continue;
      }
      if (/(?:^|\s)\/compact(?:\s|$)|^compact(?:\s|$)/.test(String(el.textContent || ga(el, 'data-value') || '').trim().toLowerCase())) {
        return { opt: el, clickTarget: el };
      }
    }
    return null;
  }

  function clickSendBtn(ed, isClickable) {
    const box = ed?.closest?.('[data-testid="agent-input-box"], .surface-composer-card') || ed?.closest?.('form') || null;
    if (!box) return false;
    for (const sel of ['[data-testid="input-send-button"]', '[data-testid="send-button"]', '[data-tooltip-id="input-send-button-send-tooltip"]', 'button[aria-label*="Send" i]', 'button[type="submit"]']) {
      const btn = qa(box, sel).find(isClickable);
      if (btn) { btn.click(); return true; }
    }
    return false;
  }

  function buildCleanBriefHelper({ lang, doc, win, findConvView }, focusText = '') {
    const idx = resolveLocaleIdx(lang, doc, win), cv = findConvView() || doc;
    const uNodes = qa(cv, '[data-testid="user-message-bubble"]');
    const aNodes = qa(cv, '[data-testid="planner-response-text"], [data-testid="agent-response"]');
    const g = redactText(uNodes[0]?.textContent || '').slice(0, 260);
    const lu = uNodes.length > 1 ? redactText(uNodes[uNodes.length - 1]?.textContent || '').slice(0, 220) : '';
    const la = redactText(aNodes[aNodes.length - 1]?.textContent || '').slice(0, 380);
    const lines = [tCopy('briefHead', idx)];
    if (g) lines.push(`- ${tCopy('briefGoal', idx)}: ${g}`);
    if (lu) lines.push(`- ${tCopy('briefLatest', idx)}: ${lu}`);
    if (la) lines.push(`- ${tCopy('briefLatest', idx)}: ${la}`);
    if (focusText) lines.push(`- ${tCopy('briefNext', idx)}: ${redactText(focusText).slice(0, 220)}`);
    lines.push('', tCopy('briefTail', idx));
    return lines.join('\n').slice(0, 1200);
  }

  function findNewConvTriggerHelper(doc, win) {
    return safe(() => {
      const pm = /[?&]project=([^&#]+)/.exec(String(win?.location?.search || '')), pid = pm ? decodeURIComponent(pm[1]) : '';
      const links = qa(doc, 'a[href]').filter(isClickable);
      if (pid) {
        const ex = links.find((a) => { const h = String(ga(a, 'href') || ''); return h === `/?project=${pid}` || h.endsWith(`/?project=${pid}`); });
        if (ex) return ex;
      }
      for (const sel of ['[data-testid="new-conversation-button"]', '[data-testid="app-icon-new-conversation-button"]']) {
        const hit = qa(doc, sel).find(isClickable);
        if (hit) return hit;
      }
      const ariaHit = qa(doc, 'button[aria-label]').find((b) => isClickable(b) && /new\s+(?:conversation|chat)/i.test(String(ga(b, 'aria-label') || '')));
      if (ariaHit) return ariaHit;
      return links.find((a) => String(ga(a, 'href') || '') === '/') || null;
    }) || null;
  }

  function isStreamingHelper(doc, convScope) {
    if (ga(doc?.documentElement, 'data-ag-cs-stream-active') === '1') return true;
    const candidates = convScope
      ? (convScope.matches?.(STREAM_INDICATOR_SEL) ? [convScope, ...qa(convScope, STREAM_INDICATOR_SEL)] : qa(convScope, STREAM_INDICATOR_SEL))
      : qa(doc, STREAM_INDICATOR_SEL);
    for (const el of candidates) {
      if (!el || el.disabled === true || el.hasAttribute?.('disabled') || ga(el, 'aria-disabled') === 'true') continue;
      if (inSidePanel(el) || el.closest?.(DIALOG_SKIP_SEL) || !isNodeVisible(el)) continue;
      return true;
    }
    return false;
  }

  function hasPendingApprovalHelper(doc, cv) {
    const scopes = [];
    if (cv) scopes.push(cv);
    if (doc && doc !== cv) scopes.push(doc);
    for (const scope of scopes) {
      for (const el of qa(scope, APPROVAL_CONTAINER_SEL)) {
        if (!el || inSidePanel(el) || !isNodeVisible(el)) continue;
        if (el.closest?.('[data-testid="ask-question-entry-readonly"], ' + DIFF_SKIP_SEL)) continue;
        if (ga(el, 'data-testid') === 'ask-question-option' && ga(el, 'aria-disabled') === 'true') continue;
        return true;
      }
      for (const btn of qa(scope, APPROVAL_BTN_SEL)) {
        if (!btn || inSidePanel(btn) || !isNodeVisible(btn)) continue;
        if (btn.disabled || ga(btn, 'aria-disabled') === 'true') continue;
        if (btn.closest?.(DIFF_SKIP_SEL + ', [data-testid="agent-input-box"]')) continue;
        return true;
      }
    }
    return false;
  }

  function findComposerHelper(doc, cvArg, domCache, fresh = false) {
    if (!fresh && domCache?.ed && domCache.ed.isConnected !== false && !inSidePanel(domCache.ed) && isNodeVisible(domCache.ed) && (!cvArg || cvArg.contains?.(domCache.ed))) {
      return domCache.ed;
    }
    const edSel = '[data-lexical-editor="true"], [contenteditable="true"], textarea';
    const searchBoxes = (scope) => {
      if (!scope) return null;
      for (const box of qa(scope, '[data-testid="agent-input-box"], .surface-composer-card')) {
        if (!box || inSidePanel(box) || !isNodeVisible(box)) continue;
        const ed = qa(box, edSel).find((el) => el && !inSidePanel(el) && isNodeVisible(el));
        if (ed) return ed;
      }
      return null;
    };
    let found = (cvArg ? searchBoxes(cvArg) : null) || searchBoxes(doc);
    if (!found) found = qa(cvArg || doc, edSel).find((el) => el && !inSidePanel(el) && isNodeVisible(el) && Boolean(el.closest?.('[data-testid="agent-input-box"], .surface-composer-card, [data-testid="composer-editor"]'))) || null;
    if (domCache) domCache.ed = found;
    return found;
  }

  const api = Object.freeze({
    CARD_CSS, BANNER_CSS, THRESHOLDS, SCROLL_NAV_KEYS, FALLBACK_COPY,
    DIFF_SKIP_SEL, APPROVAL_CONTAINER_SEL, APPROVAL_BTN_SEL, DIALOG_SKIP_SEL, STREAM_INDICATOR_SEL, PULSE_BAR_SEL,
    inSidePanel, isNodeVisible, isClickable, readPanePulseBarPct, buildCleanBriefHelper, findNewConvTriggerHelper,
    isStreamingHelper, hasPendingApprovalHelper, findComposerHelper,
    resolveLocaleIdx, tCopy, markNoTranslate, redactText, parseClearCommand,
    findProtoDesc, isEditableTarget, engageScrollShield, renderCountdownBanner, renderCardSection,
    findFiberCid, detectCascadeIdHelper, hookHistoryNav, writeComposer, findSlashCompactTarget, clickSendBtn,
  });
  G.__agPrismContextGuardShield = api;
  if (typeof window !== 'undefined' && window && window !== G) window.__agPrismContextGuardShield = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
