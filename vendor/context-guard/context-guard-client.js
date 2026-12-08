// AGY Prism Studio Channel 24 -- Context Guard (Interruptible Countdown Auto-Compact, Safety Guards, Scroll Shield & /clear)
// Default-off on-demand channel: 0 B when disabled, DOM-safe textContent writes, 0 MutationObserver, bilingual vi+en.
(function (root, factory) {
  const api = factory(root);
  if (root) root.__agPrismContextGuardFactory = api;
  if (typeof window !== 'undefined' && window && window !== root) window.__agPrismContextGuardFactory = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (G) {
  'use strict';

  const OWNER_KEY = '__agSessionGuardOwner', STANDALONE_KEY = '__agSessionGuard', OWNER_TAG = 'agy-prism-studio';
  const COMPACT_CMD = '/compact', AUTO_SEND_COOLDOWN_MS = 120000, DEFAULT_COUNTDOWN_MS = 8000, DEFAULT_SNOOZE_MS = 120000;
  const isCompactVal = (raw, allowChip = false) => {
    const v = String(raw || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim().toLowerCase();
    return v === COMPACT_CMD || (allowChip && v === 'compact');
  };
  const THRESHOLDS = Object.freeze(['off', '75', '80', '85', '90']);
  const shieldApi = () => G.__agPrismContextGuardShield || (typeof require === 'function' ? (() => { try { return require('./context-guard-shield.js'); } catch { return null; } })() : null) || null;
  const resolveLocaleIdx = (l, d, w) => shieldApi()?.resolveLocaleIdx?.(l, d, w) ?? 1;
  const tCopy = (k, i) => shieldApi()?.tCopy?.(k, i) ?? '';
  const redactText = (s) => shieldApi()?.redactText?.(s) ?? String(s || '');
  const parseClearCommand = (s) => shieldApi()?.parseClearCommand?.(s) ?? null;
  const isNavScrollKey = (k) => Boolean(shieldApi()?.SCROLL_NAV_KEYS?.has?.(k));
  const isEditableTarget = (t) => Boolean(shieldApi()?.isEditableTarget?.(t));
  const safe = (fn) => { try { return fn(); } catch {} };
  const ga = (el, k) => el?.getAttribute?.(k);
  const q = (el, s) => el?.querySelector?.(s) || null;
  const qa = (el, s) => Array.from(el?.querySelectorAll?.(s) || []);
  const numOpt = (v, min, def) => (Number.isFinite(Number(v)) ? Math.max(min, Number(v)) : def);
  const normTh = (raw) => { const s = String(raw ?? '80').trim().toLowerCase(); return THRESHOLDS.includes(s) ? s : '80'; };
  const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const BUBBLE_SEL = '[data-testid="user-message-bubble"], [data-testid="planner-response-text"], [data-testid="agent-response"]';
  const PULSE_BAR_SEL = shieldApi()?.PULSE_BAR_SEL || '#ag-prism-pulse-bar, [data-ag-prism-pulse-bar="true"], #ag-pulse-status-bar, [data-ag-pulse-bar="true"]';
  const isClickable = (b) => Boolean(shieldApi()?.isClickable?.(b));

  function createContextGuardController(options = {}) {
    const win = options.win || G;
    const doc = options.doc || win?.document || null;
    const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
    const storage = options.storage !== undefined ? options.storage : safe(() => win?.sessionStorage || null);
    const PENDING_CLEAR_KEY = 'agPrism.pendingCleanRestart.v1';
    const countdownDurationMs = numOpt(options.countdownMs, 0, DEFAULT_COUNTDOWN_MS);
    const snoozeDurationMs = numOpt(options.snoozeMs, 1000, DEFAULT_SNOOZE_MS);

    let cfg = { enabled: options.enabled !== undefined ? Boolean(options.enabled) : true, threshold: normTh(options.compactThreshold ?? '80'), lang: String(options.lang || 'auto') };
    let destroyed = false, blurred = false, pollTimer = null, clearFillTimer = null;
    let cdTimer = null, cdTickTimer = null, cdState = null, sampleSeq = 0, compactTxSeq = 0, activeCompactTx = null, clearTxSeq = 0, navEpoch = 0;
    const slashTimers = new Set(), listeners = [], sessionState = new Map(), canceledSessions = new Set(), snoozedSessions = new Map();
    let activeShield = null, lastUserScrollAtMs = 0, lastSnapshot = null, blockedReason = '', lastObservedCid = '', lastRouteUrl = '';
    let domBusUnsub = null;
    const uiState = { cardSectionEl: null, cardStyleEl: null, activeCardRoot: null, cardSig: '', bannerEl: null, bannerMsgEl: null, bannerStyleEl: null };
    const domCache = { cv: null, ph: null, ed: null, fiber: { dirty: true, cv: null, route: '', domNode: null, propKey: '', cid: '' } };
    const invDom = () => { domCache.cv = domCache.ph = domCache.ed = null; domCache.fiber.dirty = true; };
    const readRouteUrl = () => { const l = win?.location; return l ? `${l.pathname || ''}|${l.search || ''}|${l.hash || ''}` : ''; };
    lastRouteUrl = readRouteUrl();

    const getSess = (cid) => {
      const k = cid || 'default-session';
      let s = sessionState.get(k);
      if (!s) { s = { autoSentAtPct: null, lastAutoSentAtMs: 0, lastCompactedCount: 0, lowDropStreak: 0 }; sessionState.set(k, s); }
      return s;
    };

    safe(() => {
      if (win && cfg.enabled) {
        win[OWNER_KEY] = OWNER_TAG;
        if (typeof win[STANDALONE_KEY]?.destroy === 'function') win[STANDALONE_KEY].destroy();
      }
    });

    const addL = (t, ev, fn, opts) => {
      if (!t || typeof t.addEventListener !== 'function') return;
      t.addEventListener(ev, fn, opts);
      listeners.push(() => t.removeEventListener?.(ev, fn, opts));
    };

    const isHibernated = () => Boolean(blurred || doc?.hidden || ga(doc?.documentElement, 'data-ag-cs-win-blur') === '1');
    const findConvView = (fresh = false) => {
      if (!fresh && domCache.cv && domCache.cv.isConnected !== false && ga(domCache.cv, 'data-testid') === 'conversation-view') return domCache.cv;
      return (domCache.cv = q(doc, '[data-testid="conversation-view"][data-active="true"], [data-testid="conversation-view"][data-focused="true"]') || q(doc, '[data-testid="conversation-view"]'));
    };
    const getPulseHost = (scope = null) => {
      if (!scope && domCache.ph && domCache.ph.isConnected !== false) return domCache.ph;
      const cv = scope || findConvView();
      if (cv) {
        const scoped = q(cv, PULSE_BAR_SEL);
        if (scoped) return (domCache.ph = scoped);
      }
      return (domCache.ph = doc?.getElementById?.('ag-prism-pulse-bar') || q(doc, PULSE_BAR_SEL));
    };
    const countConvBubbles = () => qa(findConvView() || doc, BUBBLE_SEL).length;
    const detectCascadeId = (cv = null, fresh = false) => shieldApi()?.detectCascadeIdHelper?.(cv ? () => cv : () => findConvView(fresh), win, domCache.fiber, fresh) || 'default-session';

    const isStreaming = (cvArg = null) => Boolean(shieldApi()?.isStreamingHelper?.(doc, cvArg || findConvView()));
    const hasPendingApproval = (snap = null, cvArg = null) => snap?.pendingApproval === true || Boolean(options.hasPendingApproval?.()) || Boolean(shieldApi()?.hasPendingApprovalHelper?.(doc, cvArg || findConvView()));
    const findComposer = (cvArg = null, fresh = false) => shieldApi()?.findComposerHelper?.(doc, cvArg || findConvView(fresh), domCache, fresh) || null;

    const readDraft = (cvArg = null, fresh = false) => {
      const ed = findComposer(cvArg, fresh);
      if (!ed) return '';
      const tag = String(ed.tagName || '').toUpperCase();
      return String((tag === 'TEXTAREA' || tag === 'INPUT' ? ed.value : ed.textContent) || '').replace(/\u200B/g, '').trim();
    };

    const getSafetyBlocker = (snap = null) => {
      const hasDraft = snap?.draft !== undefined ? Boolean(String(snap.draft).trim()) : readDraft().length > 0;
      if (hasDraft) return 'draft-present';
      if (hasPendingApproval(snap)) return 'pending-approval';
      const streaming = snap?.streaming !== undefined ? Boolean(snap.streaming) : isStreaming();
      if (streaming) return 'streaming';
      return '';
    };

    const releaseShield = () => { if (activeShield) { safe(() => activeShield.release()); activeShield = null; } };

    const engageScrollShield = () => {
      const api = shieldApi();
      if (!api?.engageScrollShield) { releaseShield(); return { active: false, release() {} }; }
      return api.engageScrollShield({
        doc, nowFn,
        shieldMs: numOpt(options.scrollShieldMs, 50, 2800),
        maxMs: numOpt(options.scrollShieldMaxMs, numOpt(options.scrollShieldMs, 50, 2800), 14000),
        getStartCid: () => lastSnapshot?.cascadeId || detectCascadeId(),
        detectCascadeId, isStreaming, isDestroyed: () => destroyed,
        onUserScrollAt: (t) => { lastUserScrollAtMs = t; },
        getActiveShield: () => activeShield,
        setActiveShield: (h) => { activeShield = h; },
        findConvView,
      });
    };

    const writeComposer = (text, opts, cvArg = null, fresh = false) => shieldApi()?.writeComposer?.({ doc, win, readDraft: () => readDraft(cvArg, fresh), findComposer: () => findComposer(cvArg, fresh) }, text, opts) || { ok: false, reason: 'shield-missing' };
    const findSlashCompactTarget = () => shieldApi()?.findSlashCompactTarget?.(doc) || null;
    const clickSendBtn = (ed) => Boolean(shieldApi()?.clickSendBtn?.(ed, isClickable));

    const scheduleSlash = (fn, ms) => {
      const t = setTimeout(() => { slashTimers.delete(t); if (!destroyed) fn(); }, ms);
      t?.unref?.(); slashTimers.add(t);
    };

    const cancelActiveCompactTx = (rollback = false) => {
      const tx = activeCompactTx;
      if (!tx || tx.done) return;
      tx.cancelled = true;
      tx.done = true;
      if (rollback && tx.editor && tx.editor.isConnected !== false) {
        const tag = String(tx.editor.tagName || '').toUpperCase();
        const cur = tag === 'TEXTAREA' || tag === 'INPUT' ? tx.editor.value : tx.editor.textContent;
        if (isCompactVal(cur, Boolean(tx.chipPicked))) {
          safe(() => {
            if (tag === 'TEXTAREA' || tag === 'INPUT') tx.editor.value = '';
            else tx.editor.textContent = '';
            tx.editor.dispatchEvent?.(new (win.Event || Event)('input', { bubbles: true }));
          });
        }
      }
      safe(() => tx.shield?.release?.());
      if (activeCompactTx === tx) activeCompactTx = null;
    };

    const triggerSilentCompact = (expectedCid = '', txOpts = {}) => {
      if (destroyed || !cfg.enabled) return { ok: false, reason: 'disabled' };
      syncNavEpoch();
      if (txOpts.expectedEpoch !== undefined && navEpoch !== txOpts.expectedEpoch) return { ok: false, reason: 'nav-epoch-changed' };
      const liveCv = findConvView(true), txCv = txOpts.expectedCv || liveCv;
      if (txOpts.expectedCv && (txOpts.expectedCv.isConnected === false || (liveCv && liveCv !== txOpts.expectedCv))) return { ok: false, reason: 'pane-changed' };
      const startCid = detectCascadeId(txCv, true);
      if (expectedCid && startCid !== expectedCid) return { ok: false, reason: 'session-changed' };
      const txEpoch = navEpoch;
      const blocker = getSafetyBlocker();
      if (blocker) { blockedReason = blocker; return { ok: false, reason: blocker }; }
      cancelActiveCompactTx(true);
      const edPrev = findComposer(txCv, true), prevAct = doc?.activeElement || null;
      if (txCv && edPrev && !txCv.contains?.(edPrev)) return { ok: false, reason: 'editor-pane-mismatch' };
      const inEd = Boolean(prevAct && edPrev && (prevAct === edPrev || edPrev.contains?.(prevAct)));
      const restoreFocus = (ed) => {
        if (inEd) return;
        safe(() => ed?.blur?.());
        if (prevAct && prevAct !== doc?.body && prevAct !== doc?.documentElement && prevAct.isConnected !== false) safe(() => prevAct.focus?.({ preventScroll: true }));
      };
      const shield = engageScrollShield(), wr = writeComposer(COMPACT_CMD, { allowEmptyOnly: true }, txCv, true);
      if (!wr.ok) { shield.release(); return wr; }
      const tx = { id: ++compactTxSeq, cid: startCid, editor: wr.editor, shield, cancelled: false, done: false, chipPicked: false };
      activeCompactTx = tx;
      const commitSent = () => {
        tx.done = true;
        if (activeCompactTx === tx) activeCompactTx = null;
        const sess = getSess(tx.cid);
        sess.autoSentAtPct = lastSnapshot?.usedPct ?? (Number(cfg.threshold) || 80);
        sess.lastAutoSentAtMs = nowFn();
      };
      const abortTx = (reason) => {
        const curDraft = readDraft(txCv, true);
        const shouldRollback = isCompactVal(curDraft, Boolean(tx.chipPicked));
        cancelActiveCompactTx(shouldRollback);
        restoreFocus(wr.editor);
        return { ok: false, reason };
      };
      const isTxValid = (allowChip = false) => {
        if (tx.cancelled || tx.done || destroyed || !cfg.enabled) return false;
        if (syncNavEpoch() || navEpoch !== txEpoch) return false;
        if (wr.editor?.isConnected === false) return false;
        const curCv = findConvView(true);
        if (txCv && (txCv.isConnected === false || (curCv && curCv !== txCv) || !txCv.contains?.(wr.editor))) return false;
        if (detectCascadeId(curCv || txCv, true) !== startCid) return false;
        if (hasPendingApproval(null, curCv || txCv) || isStreaming(curCv || txCv)) return false;
        const tag = String(wr.editor.tagName || '').toUpperCase();
        const cur = tag === 'TEXTAREA' || tag === 'INPUT' ? wr.editor.value : wr.editor.textContent;
        return isCompactVal(cur, allowChip);
      };
      if (typeof options.onSubmitCompact === 'function') {
        if (!isTxValid()) return abortTx('aborted');
        commitSent();
        options.onSubmitCompact({ command: COMPACT_CMD, cascadeId: startCid });
        restoreFocus(wr.editor);
        return { ok: true, submitted: true };
      }
      const isLex = Boolean(ga(wr.editor, 'data-lexical-editor') === 'true' || ga(wr.editor, 'contenteditable') === 'true');
      if (!isLex) {
        if (!isTxValid()) return abortTx('aborted');
        const sent = clickSendBtn(wr.editor);
        if (!sent) return abortTx('no-send-btn');
        commitSent();
        restoreFocus(wr.editor);
        return { ok: true, submitted: true };
      }
      const pollMs = numOpt(options.slashPollMs, 5, 45), delayMs = numOpt(options.slashSubmitDelayMs, 0, 50);
      const pick = (t) => {
        if (!isTxValid(false)) { abortTx('aborted'); return false; }
        tx.chipPicked = true;
        safe(() => t.clickTarget.click());
        let sendTries = 0;
        const fin = () => {
          if (!isTxValid(true)) { abortTx('aborted'); return false; }
          const sent = clickSendBtn(wr.editor);
          if (!sent) {
            if (delayMs > 0 && ++sendTries < 5) { scheduleSlash(fin, delayMs); return true; }
            abortTx('no-send-btn');
            return false;
          }
          commitSent();
          restoreFocus(wr.editor);
          return true;
        };
        if (delayMs === 0) return fin();
        scheduleSlash(fin, delayMs);
        return true;
      };
      const imm = findSlashCompactTarget();
      if (imm) return pick(imm) ? { ok: true, submitted: true } : { ok: false, reason: 'no-send-btn' };
      let tries = 0;
      const poll = () => {
        if (!isTxValid()) { abortTx('aborted'); return; }
        const hit = findSlashCompactTarget();
        if (hit) { pick(hit); return; }
        if (++tries < 8) scheduleSlash(poll, pollMs); else abortTx('slash-timeout');
      };
      scheduleSlash(poll, pollMs);
      return { ok: true, pendingSlashOption: true };
    };

    const removeBanner = () => {
      safe(() => uiState.bannerEl?.remove?.());
      safe(() => uiState.bannerStyleEl?.remove?.());
      uiState.bannerEl = uiState.bannerStyleEl = uiState.bannerMsgEl = null;
    };

    const stopCountdown = () => {
      if (cdTimer) { clearTimeout(cdTimer); cdTimer = null; }
      if (cdTickTimer) { clearInterval(cdTickTimer); cdTickTimer = null; }
      cdState = null;
      removeBanner();
    };

    const clearPendingState = () => {
      sampleSeq++;
      lastSnapshot = null;
      blockedReason = '';
      releaseShield();
      stopCountdown();
    };

    const syncNavEpoch = () => {
      const cur = readRouteUrl();
      if (cur === lastRouteUrl) return false;
      lastRouteUrl = cur;
      navEpoch += 1;
      clearPendingState();
      return true;
    };

    const verifyScope = (expectedCid, expectedEpoch, expectedCv, snapObj = lastSnapshot) => {
      if (destroyed || !cfg.enabled || isHibernated()) return { ok: false, reason: 'disabled' };
      if (syncNavEpoch()) return { ok: false, reason: 'nav-epoch-changed' };
      if (expectedEpoch !== undefined && expectedEpoch !== null && navEpoch !== expectedEpoch) return { ok: false, reason: 'nav-epoch-changed' };
      const curCv = findConvView(true);
      if (expectedCv && (expectedCv.isConnected === false || (curCv && curCv !== expectedCv))) return { ok: false, reason: 'pane-changed' };
      const paneCv = expectedCv || curCv, curCid = detectCascadeId(paneCv, true);
      if (!curCid || !expectedCid || curCid !== expectedCid) return { ok: false, reason: 'session-changed' };
      if (snapObj !== null) {
        if (!snapObj || snapObj.verifiedCid !== true || !snapObj.cascadeId || snapObj.cascadeId !== curCid) return { ok: false, reason: 'unverified-cid' };
        if (snapObj.navEpoch !== undefined && snapObj.navEpoch !== navEpoch) return { ok: false, reason: 'nav-epoch-changed' };
      }
      const ed = findComposer(paneCv, true);
      if (paneCv && ed && !paneCv.contains?.(ed)) return { ok: false, reason: 'editor-pane-mismatch' };
      return { ok: true, cid: curCid, epoch: navEpoch, cv: paneCv };
    };

    const cancelCountdown = (cidOverride = '') => {
      const cid = cidOverride || cdState?.cascadeId || lastSnapshot?.cascadeId || detectCascadeId();
      if (cid) canceledSessions.add(cid);
      stopCountdown();
      return { ok: true, canceled: true, cascadeId: cid };
    };

    const snoozeCountdown = (cidOverride = '') => {
      const cid = cidOverride || cdState?.cascadeId || lastSnapshot?.cascadeId || detectCascadeId();
      if (cid) snoozedSessions.set(cid, nowFn() + snoozeDurationMs);
      stopCountdown();
      return { ok: true, snoozed: true, cascadeId: cid, untilMs: nowFn() + snoozeDurationMs };
    };

    const fireCountdownCompact = (expectedCid, expectedEpoch, expectedCv, snapObj) => {
      const sc = verifyScope(expectedCid || cdState?.cascadeId || '', expectedEpoch ?? cdState?.navEpoch, expectedCv ?? cdState?.convView, snapObj !== undefined ? snapObj : (cdState?.snap || lastSnapshot));
      stopCountdown();
      if (!sc.ok) { lastSnapshot = null; return { ok: false, reason: sc.reason }; }
      return triggerSilentCompact(sc.cid, { expectedEpoch: sc.epoch, expectedCv: sc.cv });
    };

    const renderCountdownBanner = () => {
      const api = shieldApi();
      if (!api?.renderCountdownBanner) { removeBanner(); return; }
      const snapCd = cdState;
      api.renderCountdownBanner({
        doc, win, cfg, nowFn, cdState, state: uiState,
        removeBanner, cancelCountdown, snoozeCountdown, stopCountdown, getSafetyBlocker,
        triggerSilentCompact: () => {
          const st = cdState || snapCd;
          return fireCountdownCompact(st?.cascadeId || '', st?.navEpoch, st?.convView, st?.snap || lastSnapshot);
        },
      });
    };

    const startCountdown = (snap) => {
      if (!snap || snap.verifiedCid !== true || !Number.isFinite(snap.usedPct)) { stopCountdown(); return; }
      const sc = verifyScope(snap.cascadeId, snap.navEpoch, snap.convView, snap);
      if (!sc.ok) { stopCountdown(); lastSnapshot = null; return; }
      const blocker = getSafetyBlocker(snap);
      if (blocker) { blockedReason = blocker; stopCountdown(); return; }
      blockedReason = '';
      if (cdState && cdState.cascadeId === snap.cascadeId && cdState.navEpoch === sc.epoch) {
        cdState.usedPct = snap.usedPct;
        cdState.snap = snap;
        renderCountdownBanner();
        return;
      }
      stopCountdown();
      const targetCid = snap.cascadeId, targetEpoch = sc.epoch, targetCv = sc.cv;
      const settleMs = numOpt(options.scrollSettleMs, 0, countdownDurationMs === 0 ? 0 : 800);
      const fire = () => {
        cdTimer = null;
        if (cdTickTimer) { clearInterval(cdTickTimer); cdTickTimer = null; }
        const stSnap = cdState;
        cdState = null;
        removeBanner();
        const postSc = verifyScope(targetCid, targetEpoch, targetCv, stSnap?.snap || lastSnapshot);
        if (!postSc.ok) { lastSnapshot = null; return; }
        const b = getSafetyBlocker();
        if (b) { blockedReason = b; return; }
        if (settleMs > 0 && lastUserScrollAtMs > 0) {
          const since = nowFn() - lastUserScrollAtMs;
          if (since >= 0 && since < settleMs) {
            const wait = Math.max(25, settleMs - since + 40);
            cdState = stSnap ? { ...stSnap, dueAtMs: nowFn() + wait } : { cascadeId: targetCid, usedPct: snap.usedPct, dueAtMs: nowFn() + wait, navEpoch: targetEpoch, convView: targetCv, snap };
            renderCountdownBanner();
            cdTimer = setTimeout(fire, wait);
            cdTimer?.unref?.();
            return;
          }
        }
        fireCountdownCompact(targetCid, targetEpoch, targetCv, stSnap?.snap || snap);
      };
      if (countdownDurationMs === 0) {
        fire();
        return;
      }
      cdState = { cascadeId: targetCid, usedPct: snap.usedPct, dueAtMs: nowFn() + countdownDurationMs, navEpoch: targetEpoch, convView: targetCv, snap };
      renderCountdownBanner();
      cdTimer = setTimeout(fire, countdownDurationMs);
      cdTimer?.unref?.();
      cdTickTimer = setInterval(() => {
        if (!cdState) { stopCountdown(); return; }
        const tickSc = verifyScope(cdState.cascadeId, cdState.navEpoch, cdState.convView, cdState.snap);
        if (!tickSc.ok) { stopCountdown(); lastSnapshot = null; return; }
        const b = getSafetyBlocker();
        if (b) { blockedReason = b; stopCountdown(); return; }
        renderCountdownBanner();
      }, 1000);
      cdTickTimer?.unref?.();
    };

    const buildCleanBrief = (focusText = '') => shieldApi()?.buildCleanBriefHelper?.({ lang: cfg.lang, doc, win, findConvView }, focusText) || '';
    const findNewConvTrigger = () => shieldApi()?.findNewConvTriggerHelper?.(doc, win) || null;

    const clearPendingBrief = () => {
      if (clearFillTimer) { clearTimeout(clearFillTimer); clearFillTimer = null; }
      if (storage) safe(() => storage.removeItem(PENDING_CLEAR_KEY));
    };

    const consumePendingBrief = (expectedTxId = 0) => {
      if (!storage || destroyed || !cfg.enabled) return false;
      return Boolean(safe(() => {
        const raw = storage.getItem(PENDING_CLEAR_KEY);
        if (!raw) return false;
        const p = JSON.parse(raw);
        if (expectedTxId && p?.txId !== expectedTxId) return false;
        if (!p?.prompt || nowFn() - Number(p.at || 0) > 30000) { storage.removeItem(PENDING_CLEAR_KEY); return false; }
        const curCv = findConvView(true), curCid = detectCascadeId(curCv, true);
        if (p.fromCid && p.fromCid !== 'default-session' && curCid === p.fromCid) return false;
        if (p.hadBubbles && curCid === 'default-session' && countConvBubbles() > 0) return false;
        if (!findComposer(curCv, true) || readDraft(curCv, true).length > 0) return false;
        if (writeComposer(p.prompt, { allowEmptyOnly: true }, curCv, true).ok) { storage.removeItem(PENDING_CLEAR_KEY); return true; }
        return false;
      }));
    };

    const triggerCleanRestart = ({ mode = 'keep', focus = '' } = {}) => {
      if (destroyed || !cfg.enabled) return { ok: false };
      clearPendingBrief();
      const txId = ++clearTxSeq;
      const fromCid = detectCascadeId(findConvView(true), true), hadBubbles = countConvBubbles() > 0;
      const prompt = mode === 'blank' ? '' : buildCleanBrief(focus);
      if (typeof options.onNavigateNewConversation === 'function') options.onNavigateNewConversation({ fromCid, hadBubbles, mode, prompt });
      else {
        const trg = findNewConvTrigger();
        if (trg?.click) trg.click();
        else return { ok: false, reason: 'no-new-conv-link', prompt };
      }
      if (prompt) {
        if (storage) safe(() => storage.setItem(PENDING_CLEAR_KEY, JSON.stringify({ txId, fromCid, hadBubbles, prompt, at: nowFn() })));
        let tries = 0;
        const retryMs = numOpt(options.clearRetryMs, 10, 350);
        const retry = () => {
          clearFillTimer = null;
          if (destroyed || !cfg.enabled || txId !== clearTxSeq) { clearPendingBrief(); return; }
          if (consumePendingBrief(txId)) return;
          if (++tries < 12) { clearFillTimer = setTimeout(retry, retryMs); clearFillTimer?.unref?.(); }
          else clearPendingBrief();
        };
        clearFillTimer = setTimeout(retry, numOpt(options.clearInitialDelayMs, 10, 400)); clearFillTimer?.unref?.();
      }
      return { ok: true, mode, prompt };
    };

    const detachCardSection = () => { safe(() => uiState.cardSectionEl?.remove?.()); safe(() => uiState.cardStyleEl?.remove?.()); uiState.cardSectionEl = uiState.cardStyleEl = uiState.activeCardRoot = null; uiState.cardSig = ''; };

    const persistThreshold = (nextVal) => {
      const norm = normTh(nextVal);
      cfg.threshold = norm;
      const cid = lastSnapshot?.cascadeId || detectCascadeId();
      if (cid) { canceledSessions.delete(cid); snoozedSessions.delete(cid); }
      safe(() => win?.__agPrismSetting?.(JSON.stringify({ key: 'compactThreshold', value: norm })));
      safe(() => { const st = (win?.__agPrism || G?.__agPrism)?.getState?.(); if (st?.cfg) st.cfg.compactThreshold = norm; });
      if (destroyed || !cfg.enabled || isHibernated()) renderCardSection();
      else void evaluateNow();
    };

    const renderCardSection = () => {
      const api = shieldApi();
      if (!api?.renderCardSection) { detachCardSection(); return false; }
      return api.renderCardSection({
        doc, win, cfg, state: uiState, isDestroyed: () => destroyed,
        getPulseHost, detachCardSection, triggerCleanRestart, persistThreshold,
      });
    };

    const readPanePulseBarPct = (cid, cv) => shieldApi()?.readPanePulseBarPct?.(cid, cv, win) ?? null;

    const sampleSnapshot = async (pre = null) => {
      syncNavEpoch();
      const snapEpoch = navEpoch, convView = pre ? pre.convView : findConvView();
      const cid = pre ? pre.cid : detectCascadeId(convView), streaming = pre ? pre.streaming : isStreaming(convView);
      const draft = pre ? pre.draft : readDraft(), pendingApproval = pre ? pre.pendingApproval : hasPendingApproval(null, convView);
      const unverified = () => ({ cascadeId: '', verifiedCid: false, usedFraction: null, usedPct: null, compactedCount: 0, streaming, draft, pendingApproval, navEpoch: snapEpoch, convView });
      if (typeof options.getContextSnapshot === 'function') {
        const c = await options.getContextSnapshot({ cascadeId: cid });
        if (!c || !Number.isFinite(c.usedFraction) || c.verifiedCid === false) return unverified();
        const hasCidProp = Object.prototype.hasOwnProperty.call(c, 'cascadeId');
        const respCid = typeof c.cascadeId === 'string' ? c.cascadeId.trim().toLowerCase() : '';
        if ((hasCidProp && !respCid) || (respCid && cid && respCid !== cid)) return unverified();
        return {
          cascadeId: respCid || cid,
          verifiedCid: true,
          usedFraction: c.usedFraction,
          usedPct: Math.round(Math.max(0, c.usedFraction) * 100),
          compactedCount: Number(c.compactedCount) || 0,
          streaming: c.streaming !== undefined ? Boolean(c.streaming) : streaming,
          draft: c.draft !== undefined ? String(c.draft) : draft,
          pendingApproval: c.pendingApproval !== undefined ? Boolean(c.pendingApproval) : pendingApproval,
          navEpoch: snapEpoch,
          convView,
        };
      }
      const bridge = win?.__agPrismMetricsBridge;
      if (bridge && typeof bridge.getMetrics === 'function') {
        if (!GUID_RE.test(cid)) return unverified();
        try {
          let tId = null;
          const payload = await Promise.race([
            Promise.resolve(bridge.getMetrics({ conversationId: cid, force: false })),
            new Promise((r) => { tId = setTimeout(() => r(null), numOpt(options.bridgeTimeoutMs, 10, 1500)); }),
          ]);
          if (tId) clearTimeout(tId);
          const pCid = String(payload?.conversationId || payload?.cascadeId || payload?.speed?.conversationId || '').trim().toLowerCase();
          const frac = payload?.speed?.context?.usedFraction ?? payload?.context?.usedFraction;
          const isEst = payload?.connection === 'local-estimate' || payload?.source === 'local-estimate';
          if (payload && !isEst && GUID_RE.test(pCid) && pCid === cid && Number.isFinite(frac)) {
            const comp = payload?.compactedAtStepIndices || payload?.speed?.compactedAtStepIndices;
            return { cascadeId: cid, verifiedCid: true, usedFraction: frac, usedPct: Math.round(Math.max(0, frac) * 100), compactedCount: Array.isArray(comp) ? comp.length : 0, streaming, draft, pendingApproval, navEpoch: snapEpoch, convView };
          }
        } catch {}
        return unverified();
      }
      const pct = readPanePulseBarPct(cid, convView);
      return pct !== null ? { cascadeId: cid, verifiedCid: true, usedFraction: pct / 100, usedPct: pct, compactedCount: 0, streaming, draft, pendingApproval, navEpoch: snapEpoch, convView } : unverified();
    };

    const handleCidChange = (nextCid) => {
      if (lastObservedCid && nextCid !== lastObservedCid) {
        navEpoch += 1;
        invDom();
        clearPendingState();
      }
      lastObservedCid = nextCid;
    };

    const evaluateNow = async () => {
      if (destroyed || !cfg.enabled || isHibernated()) return lastSnapshot;
      syncNavEpoch();
      const convView = findConvView(true), curCid = detectCascadeId(convView);
      const streaming = isStreaming(convView), pendingApproval = hasPendingApproval(null, convView);
      let draft = readDraft(convView);
      handleCidChange(curCid);
      renderCardSection();
      if (consumePendingBrief()) draft = readDraft(findConvView(true));
      const mySeq = ++sampleSeq;
      const snap = await sampleSnapshot({ convView, cid: curCid, streaming, draft, pendingApproval });
      if (mySeq !== sampleSeq || destroyed || !cfg.enabled || isHibernated()) return lastSnapshot;
      if (syncNavEpoch()) return null;
      const postCv = findConvView(true), postCid = detectCascadeId(postCv, true);
      if (!snap || snap.verifiedCid !== true || !Number.isFinite(snap.usedPct)) {
        lastSnapshot = null; blockedReason = ''; stopCountdown(); return snap;
      }
      if (!snap.cascadeId || !postCid || snap.cascadeId !== postCid || (convView && postCv && postCv !== convView) || snap.navEpoch !== navEpoch) {
        lastSnapshot = null; blockedReason = ''; stopCountdown(); return null;
      }
      const prevCid = lastSnapshot?.cascadeId || '';
      lastSnapshot = snap;
      if (prevCid && snap.cascadeId !== prevCid) { releaseShield(); stopCountdown(); }
      if (cfg.threshold === 'off') { blockedReason = ''; stopCountdown(); return snap; }

      const th = Number(cfg.threshold), sess = getSess(snap.cascadeId), isLow = snap.usedPct <= th - 10;
      sess.lowDropStreak = isLow ? sess.lowDropStreak + 1 : 0;
      if (snap.compactedCount > sess.lastCompactedCount || (isLow && sess.lowDropStreak >= 2)) {
        sess.lastCompactedCount = Math.max(sess.lastCompactedCount, snap.compactedCount);
        sess.autoSentAtPct = null; sess.lowDropStreak = 0;
        canceledSessions.delete(snap.cascadeId);
        snoozedSessions.delete(snap.cascadeId);
      }
      const blocker = getSafetyBlocker(snap);
      if (blocker) { blockedReason = blocker; stopCountdown(); return snap; }
      blockedReason = '';
      const snoozeUntil = snoozedSessions.get(snap.cascadeId) || 0;
      if (snoozeUntil && nowFn() < snoozeUntil) { stopCountdown(); return snap; }
      if (snoozeUntil && nowFn() >= snoozeUntil) snoozedSessions.delete(snap.cascadeId);
      const inCooldown = Boolean(sess.lastAutoSentAtMs && nowFn() - sess.lastAutoSentAtMs < AUTO_SEND_COOLDOWN_MS);
      if (snap.usedPct < th || sess.autoSentAtPct !== null || inCooldown || canceledSessions.has(snap.cascadeId)) {
        stopCountdown(); return snap;
      }
      startCountdown(snap);
      return snap;
    };

    const onScrollAct = () => { if (!destroyed) lastUserScrollAtMs = nowFn(); };
    const onDocKeyDown = (ev) => {
      if (destroyed || !cfg.enabled || !ev) return;
      if (isNavScrollKey(ev.key) && !isEditableTarget(ev.target)) { lastUserScrollAtMs = nowFn(); return; }
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.isComposing) {
        const ed = findComposer();
        if (ed && (ev.target === ed || ed.contains?.(ev.target))) {
          const parsed = parseClearCommand(readDraft());
          if (parsed) {
            ev.preventDefault?.(); ev.stopPropagation?.(); ev.stopImmediatePropagation?.();
            writeComposer('', { allowEmptyOnly: false });
            triggerCleanRestart(parsed);
          }
        }
      }
    };
    const onDocInput = (ev) => {
      if (!cdState && !cdTimer) return;
      const ed = findComposer();
      if (ed && (ev?.target === ed || ed.contains?.(ev?.target)) && readDraft().length > 0) {
        blockedReason = 'draft-present';
        stopCountdown();
      }
    };
    const onWinBlur = () => { blurred = true; stopPoll(); stopCountdown(); };
    const onWinFocus = () => { blurred = false; void evaluateNow(); startPoll(); };
    const onVisChange = () => { if (doc?.hidden) { stopPoll(); stopCountdown(); } else { blurred = false; void evaluateNow(); startPoll(); } };

    const onRouteChange = () => {
      if (destroyed || !cfg.enabled || isHibernated()) return;
      invDom();
      const urlChanged = syncNavEpoch();
      const nextCid = detectCascadeId(findConvView(true), true);
      if (urlChanged || nextCid !== lastObservedCid || !lastSnapshot) {
        handleCidChange(nextCid);
        void evaluateNow();
      }
    };
    const unsubNav = shieldApi()?.hookHistoryNav?.(win, onRouteChange);
    if (unsubNav) listeners.push(unsubNav);

    addL(doc, 'wheel', onScrollAct, { passive: true, capture: true });
    addL(doc, 'touchmove', onScrollAct, { passive: true, capture: true });
    addL(doc, 'keydown', onDocKeyDown, true);
    addL(doc, 'input', onDocInput, true);
    addL(win, 'blur', onWinBlur);
    addL(win, 'focus', onWinFocus);
    addL(win, 'popstate', onRouteChange);
    addL(win, 'hashchange', onRouteChange);
    addL(doc, 'visibilitychange', onVisChange);

    const unsubDomBus = () => { if (domBusUnsub) { safe(domBusUnsub); domBusUnsub = null; } };
    const subDomBus = () => {
      if (destroyed || !cfg.enabled || options.autoObserve === false || domBusUnsub) return;
      const bus = win?.__agPrismDomBus || G?.__agPrismDomBus || win?.__agDomBus || G?.__agDomBus;
      if (!bus || typeof bus.subscribe !== 'function') return;
      domBusUnsub = bus.subscribe('context-guard', (recs) => {
        if (destroyed || !cfg.enabled || isHibernated()) return;
        invDom();
        const attrMut = Array.isArray(recs) && recs.some((m) => m?.type === 'attributes' && (m?.attributeName === 'data-cascade-id' || m?.attributeName === 'data-active' || m?.attributeName === 'data-focused'));
        if (attrMut) {
          onRouteChange();
          return;
        }
        const blocker = cdState ? getSafetyBlocker() : '';
        renderCardSection();
        if (blocker) { blockedReason = blocker; stopCountdown(); }
      }, {
        doc, win, priority: 'low', throttleMs: 120, ignoreEditor: true,
        observeOptions: { childList: true, subtree: true, attributes: true, attributeFilter: ['data-cascade-id', 'data-active', 'data-focused'] },
        filter: (m) => {
          if (destroyed || !cfg.enabled || isHibernated()) return false;
          if (m?.type === 'attributes' && (m?.attributeName === 'data-cascade-id' || m?.attributeName === 'data-active' || m?.attributeName === 'data-focused')) return true;
          if (m?.type !== 'childList') return false;
          if (!cdState && uiState.cardSectionEl && uiState.cardSectionEl.isConnected !== false) return false;
          const tg = m.target;
          if (tg && (tg.hasAttribute?.('data-ag-prism-cg-owned') || tg.closest?.('[data-ag-prism-cg-owned="1"]'))) return false;
          if (!cdState && tg && (typeof bus.isEditorChildListTarget === 'function' ? bus.isEditorChildListTarget(tg) : isEditableTarget(tg))) return false;
          return true;
        },
      });
    };

    const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
    const startPoll = () => {
      stopPoll();
      if (destroyed || !cfg.enabled || options.autoPoll === false || isHibernated()) return;
      pollTimer = setInterval(() => {
        if (destroyed || !cfg.enabled || isHibernated()) { stopPoll(); stopCountdown(); return; }
        void evaluateNow();
      }, numOpt(options.pollIntervalMs, 500, 3000));
      pollTimer?.unref?.();
    };

    const sync = (next = {}) => {
      if (destroyed) return;
      if (next.enabled !== undefined) cfg.enabled = Boolean(next.enabled);
      if (next.compactThreshold !== undefined) cfg.threshold = normTh(next.compactThreshold);
      if (next.lang !== undefined) cfg.lang = String(next.lang || 'auto');
      if (!cfg.enabled) { stopPoll(); stopCountdown(); cancelActiveCompactTx(true); clearPendingBrief(); releaseShield(); detachCardSection(); unsubDomBus(); return; }
      renderCardSection(); subDomBus(); startPoll();
      if (cdState) renderCountdownBanner();
      if (options.autoPoll !== false) void evaluateNow();
    };

    const destroy = () => {
      if (destroyed) return;
      destroyed = true;
      stopPoll(); stopCountdown();
      cancelActiveCompactTx(true); clearPendingBrief();
      for (const t of slashTimers) safe(() => clearTimeout(t));
      slashTimers.clear();
      releaseShield(); detachCardSection(); unsubDomBus();
      while (listeners.length) safe(() => listeners.pop()());
      sessionState.clear(); canceledSessions.clear(); snoozedSessions.clear();
      safe(() => { if (win && win[OWNER_KEY] === OWNER_TAG) delete win[OWNER_KEY]; });
    };

    const getDebugState = () => {
      const cid = lastSnapshot?.cascadeId || detectCascadeId();
      const snoozeUntil = (cid && snoozedSessions.get(cid)) || 0;
      return {
        destroyed, enabled: cfg.enabled, threshold: cfg.threshold, lang: cfg.lang,
        cardMounted: Boolean(uiState.cardSectionEl && uiState.cardSectionEl.isConnected !== false),
        domBusSubscribed: Boolean(domBusUnsub),
        countdownActive: Boolean(cdState),
        countdownRemainingSec: cdState ? Math.max(0, Math.ceil((cdState.dueAtMs - nowFn()) / 1000)) : 0,
        snoozedUntilMs: snoozeUntil > nowFn() ? snoozeUntil : 0,
        scrollShieldActive: Boolean(activeShield?.active),
        blockedReason,
        lastSnapshot: lastSnapshot ? { ...lastSnapshot } : null,
      };
    };

    if (cfg.enabled) { renderCardSection(); subDomBus(); startPoll(); if (options.autoPoll !== false) void evaluateNow(); }
    return { sync, evaluateNow, triggerSilentCompact, triggerCleanRestart, cancelCountdown, snoozeCountdown, hasPendingApproval, renderCardSection, getDebugState, destroy };
  }

  return { THRESHOLDS, COPY: (G.__agPrismContextGuardI18n?.COPY || shieldApi()?.FALLBACK_COPY || {}), parseClearCommand, redactText, createContextGuardController };
});
