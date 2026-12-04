(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsUsageCore = factory();
})(typeof globalThis < 'u' ? globalThis : window, () => {
  const fin = Number.isFinite, isA = Array.isArray, M = Math, mx = M.max, mn = M.min, fl = M.floor, rd = M.round, S = String;
  const isS = (v) => typeof v === 'string', isN = (v) => typeof v === 'number', isB = (v) => typeof v === 'bigint';
  const numOr = (v) => (isB(v) ? Number(v) : v), isObj = (v) => !!(v && typeof v === 'object');
  const toNum = (v) => { const n = isN(v) || isB(v) || isS(v) ? Number(v) : 0; return fin(n) ? n : 0; };
  const L8 = ['vi', 'en'];
  const resolveLang = (l) => {
    if (l === true) return 'vi';
    const lo = S(l || '').trim().toLowerCase().replace(/_/g, '-');
    return !lo ? 'en' : /^(?:vi(?:$|[-_])|vietnamese$|tieng[- ]viet$|tiếng[- ]việt$)/.test(lo) ? 'vi' : 'en';
  };
  const pick8 = (arr, l) => { const i = L8.indexOf(resolveLang(l)); return arr[i >= 0 ? i : 1] ?? arr[1]; };
  const HOME_RANGES = 'all|0|Tất cả,All;30d|30|30 ngày,30d;7d|7|7 ngày,7d'.split(';').map((s) => {
    const [id, d, ls] = s.split('|'), a = ls.split(',');
    return { id, days: +d, labelEn: a[1], labels: Object.fromEntries(L8.map((k, i) => [k, a[i]])) };
  });

  const HOME_BOOKS = `tao|7607|Đạo Đức Kinh|Tao Te Ching
yellow|7778|Giấy dán tường màu vàng|The Yellow Wallpaper
meta|27557|Hóa thân|Metamorphosis
jekyll|34713|Bác sĩ Jekyll và ông Hyde|The Strange Case of Dr Jekyll and Mr Hyde
alice|37248|Alice ở xứ sở thần tiên|Alice's Adventures in Wonderland
animal|39000|Trại súc vật|Animal Farm
carol|40306|Bài ca Giáng sinh|A Christmas Carol
wild|42383|Tiếng gọi nơi hoang dã|The Call of the Wild
time|42817|Cỗ máy thời gian|The Time Machine
oz|51004|Phù thủy xứ Oz|The Wonderful Wizard of Oz
darkness|52163|Giữa lòng tăm tối|Heart of Darkness
faust|53930|Faust|Faust
screw|57484|Vòng xoáy ốc|The Turn of the Screw
aesop|60707|Truyện ngụ ngôn Aesop|Aesop's Fables
peter|63821|Peter Pan|Peter Pan
gatsby|65763|Gatsby vĩ đại|The Great Gatsby
prince|66670|Quân Vương|The Prince
invisible|68163|Người vô hình|The Invisible Man
andersen|73931|Truyện cổ Andersen|Andersen's Fairy Tales
worlds|80168|Chiến tranh giữa các thế giới|The War of the Worlds
beyond|89836|Bên kia thiện và ác|Beyond Good and Evil
whitefang|96418|Nanh trắng|White Fang
meditations|96973|Suy tưởng|Meditations
frankenstein|97886|Frankenstein|Frankenstein
stone|100000|Harry Potter và Hòn đá Phù thủy|Harry Potter and the Philosopher's Stone
dorian|106339|Bức họa Dorian Gray|The Picture of Dorian Gray
tolive|115000|Phải sống|To Live
hobbit|123000|Người Hobbit|The Hobbit
grimm|132467|Truyện cổ Grimm|Grimms' Fairy Tales
1984|136278|1984|Nineteen Eighty-Four
sherlock|138725|Những cuộc phiêu lưu của Sherlock Holmes|The Adventures of Sherlock Holmes
gulliver|138958|Gulliver du ký|Gulliver's Travels
walden|152659|Walden|Walden
crusoe|153596|Robinson Crusoe|Robinson Crusoe
huck|154263|Những cuộc phiêu lưu của Huckleberry Finn|Adventures of Huckleberry Finn
divine|157765|Thần khúc|The Divine Comedy
bovary|159575|Bà Bovary|Madame Bovary
zarathustra|161488|Zarathustra đã nói như thế|Thus Spoke Zarathustra
pride|171701|Kiêu hãnh và Định kiến|Pride and Prejudice
odyssey|173150|Odyssey|The Odyssey
twocities|187333|Chuyện hai thành phố|A Tale of Two Cities
threebody|202000|Tam Thể|The Three-Body Problem
dracula|213648|Dracula|Dracula
expectations|252176|Những kỳ vọng lớn lao|Great Expectations
janeeyre|256179|Jane Eyre|Jane Eyre
republic|279539|Cộng hòa|The Republic
crime|285009|Tội ác và Hình phạt|Crime and Punishment
leviathan|304696|Leviathan|Leviathan
moby|306522|Moby-Dick|Moby-Dick
darkforest|307000|Khu rừng tối|The Dark Forest
deathsend|336000|Tử thần bất tử|Death's End
anna|481659|Anna Karenina|Anna Karenina
karamazov|487590|Anh em nhà Karamazov|The Brothers Karamazov
quixote|574243|Don Quixote|Don Quixote
lotr|625000|Chúa tể những chiếc nhẫn|The Lord of the Rings
kingdoms|638009|Tam Quốc Diễn Nghĩa|Romance of the Three Kingdoms
montecristo|651128|Bá tước Monte Cristo|The Count of Monte Cristo
warpeace|769001|Chiến tranh và Hòa bình|War and Peace
journeywest|783200|Tây Du Ký|Journey to the West
miserables|801791|Những người khốn khổ|Les Misérables
redchamber|903956|Hồng Lâu Mộng|Dream of the Red Chamber
watermargin|958242|Thủy Hử|Water Margin
ordinary|998000|Thế giới bình phàm|Ordinary World
harrypotter|1409000|trọn bộ Harry Potter|the entire Harry Potter series
losttime|1647000|Đi tìm thời gian đã mất|In Search of Lost Time`.split('\n').map((row) => {
    const [key, tk, vi0, en] = row.split('|');
    return { key, tokens: +tk, vi: vi0 || en, en };
  });

  const hBkT = (b, l) => (!b ? '' : (resolveLang(l) === 'vi' ? b.vi || b.en : b.en));
  const pad2 = (v) => (v < 10 ? '0' + v : S(v));
  const hDayK = (date) => { const d = date instanceof Date ? date : new Date(numOr(date)); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  const hRngS = (days, now) => { if (!days) return null; const s = now ? new Date(now.getTime()) : new Date(); s.setHours(0, 0, 0, 0); s.setDate(s.getDate() - days + 1); return hDayK(s); };
  const fmtHC = (c) => S(rd(toNum(c))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fmtHH = (hour, langOrZh) => {
    const h = ((fl(toNum(hour)) % 24) + 24) % 24, h12 = h % 12 || 12, pm = h >= 12 ? 1 : 0, l = resolveLang(langOrZh);
    return l === 'vi' ? h12 + (pm ? ' CH' : ' SA') : h12 + (pm ? ' PM' : ' AM');
  };
  const tsToMs = (ts) => {
    if (!ts) return 0;
    if (isN(ts)) return fin(ts) ? ts : 0;
    if (isS(ts) || isB(ts)) {
      const p = isS(ts) ? Date.parse(ts) : NaN;
      if (p > 0) return p;
      const n = toNum(ts);
      return n > 0 ? (n > 1e11 ? n : n * 1000) : 0;
    }
    const s = toNum(ts.seconds);
    return s > 0 ? s * 1000 + fl(toNum(ts.nanos) / 1e6) : 0;
  };
  const cleanM = (val) => {
    const d = S(val?.modelDisplayName || val?.responseModel || val?.modelName || '').trim();
    if (d) return d;
    const m = val?.model, ms = isS(m) ? m.trim() : '';
    return ms ? (/^\d+$/.test(ms) ? 'Model #' + ms : ms) : m ? 'Model #' + m : 'unknown';
  };
  const eqId = (a, b) => !!(a && b && S(a).trim().toLowerCase() === S(b).trim().toLowerCase());
  const pickS = (...a) => S(a.find(Boolean) || '').trim();
  const isSub = (sum, selfId) => {
    if (!isObj(sum)) return false;
    const s = pickS(selfId, sum.cascadeId, sum.id), m = sum.trajectoryMetadata || {}, p = pickS(m.parentConversationId, sum.parentConversationId, sum.parentId), r = pickS(m.rootConversationId, sum.rootConversationId, sum.rootId);
    return !!((p && !eqId(p, s)) || (s && r && !eqId(r, s)) || toNum(m.nestingDepth) > 0 || (sum.subagent === true && !eqId(p, s) && !eqId(r, s)));
  };
  const normWs = (raw) => { let s = S(raw || '').trim(); if (!s) return ''; try { s = decodeURIComponent(s.replace(/^file:\/\//i, '')); } catch {} return s.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || ''; };
  const extWs = (sum, traj) => {
    if (isS(sum?.workspace) && sum.workspace.trim()) return normWs(sum.workspace);
    const tm = sum?.trajectoryMetadata, ws = sum?.workspaces || tm?.workspaces || traj?.metadata?.workspaces, f = isA(ws) ? ws[0] : null;
    return normWs(f?.workspaceFolderAbsoluteUri || f?.gitRootAbsoluteUri || f?.uri || f?.path || sum?.workspaceUri || sum?.workspacePath || tm?.workspaceUri || '');
  };
  const extPar = (sum, traj, selfId) => {
    const s = pickS(selfId, sum?.cascadeId, sum?.id, traj?.cascadeId), tm = sum?.trajectoryMetadata, p = pickS(tm?.parentConversationId, sum?.parentConversationId, sum?.parentId, traj?.metadata?.parentConversationId);
    if (p) return eqId(p, s) ? '' : p;
    const r = pickS(tm?.rootConversationId, sum?.rootConversationId, sum?.rootId);
    return r && s && !eqId(r, s) ? r : '';
  };

  const M_KEYS = 'input,output,cacheRead,cacheWrite,total,calls'.split(',');
  const mkMod = () => Object.fromEntries(M_KEYS.map((k) => [k, 0]));
  const mkDay = () => ({ ...mkMod(), hours: new Array(24).fill(0), models: {} });
  const addHrs = (t, s) => {
    if (isA(s)) for (let h = 0; h < 24; h++) t[h] += toNum(s[h]);
    else if (s) for (const k in s) { const h = +k; if (h >= 0 && h < 24) t[h] += toNum(s[k]); }
  };

  const hGrid = (dayTotalsMap, nowDate) => {
    const today = nowDate ? new Date(nowDate.getTime()) : new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - 181);
    start.setDate(start.getDate() - start.getDay());
    const cells = [];
    let peak = 0;
    for (const cur = new Date(start); cur <= today; cur.setDate(cur.getDate() + 1)) {
      const key = hDayK(cur), tokens = toNum(dayTotalsMap[key]);
      if (tokens > peak) peak = tokens;
      cells.push({ date: key, tokens, level: 0 });
    }
    for (const c of cells) if (c.tokens > 0 && peak > 0) c.level = mx(1, mn(5, M.ceil((c.tokens / peak) * 5)));
    return { cells, peak };
  };

  const L8_T = `Đã dùng ~{c}× lượng token của {t}.|You've used ~{c}× the tokens in {t}.
Dự kiến hết sau {e}|Est. empty in {e}
Đặt lại sau {e} · Dự kiến còn {p}%|Resets in {e} · Est. {p}% left
Quỹ Quota|Quota Pool
Đang làm mới|Refreshing
Sắp cạn sớm|Depleting early
Tiêu hao nhanh|Burning fast
Ổn định|On track
Đang chờ|Standby`.split('\n').map((s) => s.split('|'));
  const t8 = (i, l) => pick8(L8_T[i], l);

  // ── v0.9.1 Quota Pools, Argon Weekly Allowance & Linear Depletion Forecast ──
  const Q_AR = /argon|wtu/i, Q_CL = /claude|anthropic|gpt|openai/i, Q_GM = /gemini|google/i;
  const qKindOf = (s, fb) => (!fb && Q_AR.test(s) ? 'gemini-argon' : Q_CL.test(s) ? 'claude' : Q_GM.test(s) ? 'gemini' : fb && Q_AR.test(s) ? 'gemini-argon' : '');
  const quotaGroupKind = (g) => (!isObj(g) ? 'other' : qKindOf([g.id, g.groupId, g.name, g.label, g.displayName, g.windows?.['5h']?.id || g.fiveHour?.id, g.windows?.weekly?.id || g.weekly?.id].join(' ')) || (g.description && qKindOf(g.description, 1)) || 'other');
  const Q_KIND_LBL = { 'gemini-argon': 'Gemini (Argon)', claude: 'Claude / GPT', gemini: 'Gemini' };
  const quotaRemaining = (b) => {
    if (!isObj(b) || b.available === false || b.disabled === true) return null;
    if (b.expired === true) return 1;
    const r = numOr(b.remaining ?? b.remainingFraction), n = isN(r) ? r : isS(r) && r.trim() ? Number(r) : NaN;
    return fin(n) ? mx(0, mn(1, n)) : null;
  };
  const quotaWindows = (g) => (isObj(g) ? [['5h', g.windows?.['5h'] || g.fiveHour], ['weekly', g.windows?.weekly || g.weekly]].filter(([, b]) => b && quotaRemaining(b) !== null) : []);
  const ETA_U = [' ngày| giờ| phút| phút| ', 'd|h|m|m| '];
  const fmtEtaSec = (s, l) => {
    const d = fl(s / 86400), h = fl((s % 86400) / 3600), m = fl((s % 3600) / 60), u = pick8(ETA_U, l).split('|');
    return d > 0 ? `${d}${u[0]}${u[4]}${h}${u[1]}` : h > 0 ? `${h}${u[1]}${u[4]}${m}${u[2]}` : `${mx(1, m)}${u[3]}`;
  };
  const shortEta = (ms, l) => { l = resolveLang(l); const v = numOr(ms); return v > 0 && fin(v) ? fmtEtaSec(mx(1, rd(v / 1000)), l) : t8(4, l); };
  const quotaForecast = (bucket, windowKey, nowMs = Date.now()) => {
    const rem = quotaRemaining(bucket);
    if (rem === null) return null;
    const now = numOr(nowMs), spanMs = windowKey === 'weekly' ? 6048e5 : 18e6, r0 = numOr(bucket?.resetAt ?? bucket?.resetTime);
    const resetMs = isN(r0) ? (r0 > 1e11 ? r0 : r0 * 1000) : (tsToMs(r0) || NaN);
    const mk = (endRemaining, forecastDrop, willExhaust, exhaustInMs, paceRatio, status, resetAtMs, resetInMs) => ({ window: windowKey, remaining: rem, endRemaining, forecastDrop, willExhaust, exhaustInMs, paceRatio, status, resetAtMs, resetInMs });
    if (!fin(resetMs) || resetMs <= now) return mk(rem, 0, false, null, 0, rem < 1 ? 'ok' : 'idle', fin(resetMs) ? resetMs : null, 0);
    const leftMs = mx(0, mn(spanMs, resetMs - now)), elapsedMs = mx(0, spanMs - leftMs), used = mx(0, 1 - rem);
    if (used < 0.005 || elapsedMs < 18e4) return mk(rem, 0, rem <= 0.005, rem <= 0.005 ? 0 : null, 0, rem <= 0.005 ? 'exhaust' : 'idle', resetMs, leftMs);
    const burn = used / mx(elapsedMs, windowKey === 'weekly' ? 72e5 : 9e5), endRem = mx(0, mn(rem, rem - burn * leftMs));
    const ideal = spanMs > 0 ? elapsedMs / spanMs : 0, pace = ideal > 0.02 ? used / ideal : used / 0.02, toZero = burn > 0 ? rem / burn : Infinity;
    const exh = rem <= 0.01 || (toZero < leftMs * 0.95 && used >= 0.06);
    return mk(endRem, mx(0, rem - endRem), exh, fin(toZero) && exh ? mx(0, rd(toZero)) : null, +pace.toFixed(2), exh ? 'exhaust' : pace > 1.18 && used >= 0.05 ? 'tight' : used < 0.01 ? 'idle' : 'ok', resetMs, leftMs);
  };
  const durSec = (d) => (!d ? 0 : isObj(d) ? toNum(d.seconds) + toNum(d.nanos) / 1e9 : toNum(d));
  const tsSec = (ts) => (!ts ? 0 : isS(ts) ? (fin(Date.parse(ts)) ? Date.parse(ts) / 1000 : toNum(ts)) : durSec(ts));
  const Q_IDX = { exhaust: 5, tight: 6, ok: 7, idle: 8 };

  return {
    HOME_HEAT_WEEKS: 26, HOME_HEAT_RAMP: [8, 28, 52, 76, 100], HOME_HEAT_STEPS: 5, HOME_CHART_DAYS: 30, HOME_MODEL_ROWS: 6, HOME_RANGES, HOME_BOOKS,
    resolveLang, homeBookTitle: hBkT, homeDayKey: hDayK, homeRangeStart: hRngS, formatHomeCount: fmtHC, formatHomeHour: fmtHH,
    isSubagentSummary: isSub, extractWorkspaceId: extWs, homeHeatGrid: hGrid, quotaGroupKind, quotaRemaining, quotaWindows, shortEta, quotaForecast, durSec, tsSec,
    analyzeTrajectoryForUsage: (t0, s0, cid) => {
      const t = t0?.response?.trajectory || t0?.trajectory || t0 || {}, st = isA(t.steps) ? t.steps : [], gmL = isA(t.generatorMetadata) ? t.generatorMetadata : [], sTm = new Map();
      for (let i = 0; i < st.length; i++) { const ms = tsToMs(st[i]?.metadata?.createdAt || st[i]?.createdAt); if (ms > 0) sTm.set(i, ms); }
      const cMs = tsToMs(s0?.createdTime) || tsToMs(t?.metadata?.createdAt) || 0, lMs = tsToMs(s0?.lastModifiedTime) || 0, fbMs = lMs || cMs || 0;
      const span = mx(1, toNum(s0?.stepCount ?? t0?.numTotalSteps ?? st.length ?? 1)), days = {};
      let calls = 0;
      for (const gm of gmL) {
        const val = gm?.metadata?.value || gm?.chatModel, u = val && (val.usage || val.retryInfos?.[val.retryInfos.length - 1]?.usage || gm?.usage);
        if (!u) continue;
        const i0 = toNum(u.inputTokens), cr = toNum(u.cacheReadTokens), cw = toNum(u.cacheWriteTokens), o0 = toNum(u.outputTokens), tot = i0 + cr + cw + o0;
        if (tot <= 0 && !i0 && !o0) continue;
        calls += 1;
        const sI = isA(gm.stepIndices) ? gm.stepIndices : [];
        let ts = 0;
        for (const idx of sI) if ((ts = sTm.get(numOr(idx)) || 0)) break;
        if (!ts) {
          const cm = tsToMs(val?.chatStartMetadata?.createdAt);
          ts = cm > 0 ? cm : !st.length && cMs > 0 && lMs > cMs && sI.length > 0 ? rd(cMs + mn(1, mx(0, toNum(sI[0]) / span)) * (lMs - cMs)) : fbMs;
        }
        if (!ts) continue;
        const d = new Date(ts), day = days[hDayK(d)] ||= mkDay(), mod = day.models[cleanM(val)] ||= mkMod();
        for (const o of [day, mod]) { o.calls += 1; o.input += i0; o.output += o0; o.cacheRead += cr; o.cacheWrite += cw; o.total += tot; }
        day.hours[d.getHours()] = (day.hours[d.getHours()] || 0) + 1;
      }
      return {
        cascadeId: S(cid || t.cascadeId || ''),
        stepCount: mx(toNum(s0?.stepCount), toNum(t0?.numTotalSteps), st.length),
        lastModifiedSec: toNum(s0?.lastModifiedSec) || toNum(s0?.lastModifiedTime?.seconds) || (lMs > 0 ? fl(lMs / 1000) : 0),
        gmCount: toNum(t0?.numTotalGeneratorMetadata ?? gmL.length),
        subagent: isSub(s0, cid), workspace: extWs(s0, t), parentId: extPar(s0, t, cid), calls, days,
      };
    },
    mergeUsageRecordDelta: (b0, d0, nm = {}) => {
      if (!b0?.days) return d0;
      const days = {};
      for (const src of [b0.days, d0?.days]) {
        for (const dk in src || {}) {
          const dd = src[dk];
          if (!dd) continue;
          const dst = days[dk] ||= mkDay();
          for (const k of M_KEYS) dst[k] += toNum(dd[k]);
          addHrs(dst.hours, dd.hours);
          for (const mk in dd.models || {}) if (dd.models[mk]) { const dm = dst.models[mk] ||= mkMod(); for (const k of M_KEYS) dm[k] += toNum(dd.models[mk][k]); }
        }
      }
      const cid = S(nm.cascadeId ?? d0?.cascadeId ?? b0.cascadeId ?? '');
      const p = S(nm.parentId ?? d0?.parentId ?? b0.parentId ?? '').trim(), r = S(nm.rootId ?? d0?.rootId ?? b0.rootId ?? '').trim();
      const sp = eqId(p, cid) || (!p && eqId(r, cid)), bp = eqId(b0.parentId, cid) || (!b0.parentId && eqId(b0.rootId || b0.rootConversationId, cid));
      return {
        cascadeId: cid, stepCount: toNum(nm.stepCount ?? d0?.stepCount ?? b0.stepCount ?? 0),
        lastModifiedSec: toNum(nm.lastModifiedSec ?? d0?.lastModifiedSec ?? b0.lastModifiedSec ?? 0),
        gmCount: toNum(nm.gmCount ?? d0?.gmCount ?? b0.gmCount ?? 0),
        subagent: sp ? false : Boolean(nm.subagent ?? d0?.subagent ?? (bp ? false : b0.subagent)),
        workspace: S(nm.workspace ?? d0?.workspace ?? b0.workspace ?? ''), parentId: sp ? '' : p, calls: toNum(b0.calls) + toNum(d0?.calls), days,
      };
    },
    aggregateUsageRollup: (recs, rId, bPk, zh, nowD, opts = {}) => {
      const list = isA(recs) ? recs : [], rObj = HOME_RANGES.find((r) => r.id === rId) || HOME_RANGES[0], st0 = hRngS(rObj.days, nowD);
      const inR = (d) => st0 === null || d >= st0, wsF = isS(opts?.workspace) && opts.workspace && opts.workspace !== 'all' ? opts.workspace : '', incA = opts?.includeArchived !== false;
      const byId = new Map();
      for (const r of list) if (r?.cascadeId) byId.set(r.cascadeId, r);
      const walk = (rec, fn) => { for (let c = rec, h = 0; c && h < 5; h++) { const v = fn(c); if (v) return v; if (!c.parentId || eqId(c.parentId, c.cascadeId)) break; c = byId.get(c.parentId); } return ''; };

      let totT = 0, mT = 0, subT = 0, totC = 0, totIn = 0, totCR = 0, hasA = false;
      const cc = [0, 0, 0, 0], sets = [new Set(), new Set(), new Set(), new Set()], actD = new Set();
      const hrs = new Array(24).fill(0), mTot = {}, dTot = {}, dMod = {}, wsM = {};

      for (let i = 0; i < list.length; i++) {
        const rec = list[i];
        if (!rec?.days) continue;
        const rid = rec.cascadeId || S(i), isC = !!rec._cold, cN = isC ? mx(1, toNum(rec._sc || 1)) : 1;
        const bump = (idx) => (isC ? (cc[idx] += cN) : sets[idx].add(rid));
        const isS0 = !!(rec.subagent && !eqId(rec.parentId, rec.cascadeId) && (rec.parentId || !eqId(rec.rootId || rec.rootConversationId, rec.cascadeId)));
        const isA0 = !!walk(rec, (c) => c.archived);
        if (!isS0 && isA0) hasA = true;
        const wsId = S(walk(rec, (c) => c.workspace) || ''), dKs = Object.keys(rec.days), okW = !wsF || wsId === wsF;
        if (!isS0 && isA0 && okW && dKs.some((dk) => inR(dk) && (toNum(rec.days[dk]?.total) > 0 || toNum(rec.days[dk]?.calls) > 0))) bump(2);
        if (!incA && isA0) continue;

        const wsE = wsId ? (wsM[wsId] ||= { id: wsId, tokens: 0, s: new Set(), c: 0 }) : null;
        let hitS = false, hitW = false;
        const cMod = isC && !isS0 ? new Set() : null;
        for (const dk of dKs) {
          const day = rec.days[dk];
          if (!day) continue;
          const dT = toNum(day.total), dC = toNum(day.calls), okR = inR(dk);
          if (wsE && okR) { wsE.tokens += dT; if (!isS0 && (dT > 0 || dC > 0)) isC ? (!hitW && (wsE.c += cN, hitW = true)) : wsE.s.add(rid); }
          if (!okW) continue;
          dTot[dk] = (dTot[dk] || 0) + dT;
          if (day.models) { const dm = dMod[dk] ||= {}; for (const mId in day.models) dm[mId] = (dm[mId] || 0) + toNum(day.models[mId].total); }
          if (!okR) continue;
          if (dT > 0 || dC > 0) { if (dk !== '1970-01-01') actD.add(dk); if (!hitS) { hitS = true; if (isS0) bump(3); else { bump(0); if (!isA0) bump(1); } } }
          totT += dT;
          if (isS0) subT += dT; else mT += dT;
          totC += dC;
          const dCR = toNum(day.cacheRead);
          totIn += toNum(day.input) + dCR + toNum(day.cacheWrite);
          totCR += dCR;
          addHrs(hrs, day.hours);
          for (const mId in day.models || {}) {
            const md = day.models[mId], en = mTot[mId] ||= { id: mId, ...mkMod(), tokens: 0, subagentTokens: 0, s: new Set(), c: 0 }, mt = toNum(md.total);
            for (const k of M_KEYS) if (k !== 'total') en[k] += toNum(md[k]);
            en.tokens += mt;
            if (isS0) en.subagentTokens += mt;
            else if (cMod) { if (!cMod.has(mId)) { cMod.add(mId); en.c += cN; } }
            else en.s.add(rid);
          }
        }
      }

      let bH = 0, hS = 0;
      for (let h = 0; h < 24; h++) { hS += hrs[h]; if (hrs[h] > hrs[bH]) bH = h; }
      const models = Object.values(mTot).map(({ s, c, ...m }) => { const inp = m.input + m.cacheRead + m.cacheWrite; return { ...m, cacheHitRate: inp > 0 ? m.cacheRead / inp : null, sessions: s.size + c }; }).sort((a, b) => b.tokens - a.tokens || b.calls - a.calls || a.id.localeCompare(b.id));
      const workspaces = Object.values(wsM).map((w) => ({ id: w.id, tokens: w.tokens, sessions: w.s.size + w.c })).filter((w) => w.tokens > 0 || w.sessions > 0).sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id));

      let funBook = null;
      if (totT > 0) {
        const pk = isN(bPk) && fin(bPk) ? mx(0, mn(0.999999, bPk)) : 0.07;
        let idx = mn(HOME_BOOKS.length - 1, fl(pk * HOME_BOOKS.length));
        while (idx >= 0 && totT < HOME_BOOKS[idx].tokens) idx -= 1;
        if (idx >= 0) { const b = HOME_BOOKS[idx], l = resolveLang(zh); funBook = t8(0, l).replace('{c}', fmtHC(mx(1, rd(totT / b.tokens)))).replace('{t}', hBkT(b, l)); }
      }
      const cSt = hRngS(rObj.days > 0 && rObj.days < 30 ? rObj.days : 30, nowD);
      return {
        sessions: sets[0].size + cc[0], activeSessions: sets[1].size + cc[1], archivedSessions: sets[2].size + cc[2], hasArchived: hasA, subagentSessions: sets[3].size + cc[3],
        calls: totC, tokens: totT, mainTokens: mT, subagentTokens: subT, totalInput: totIn, cacheReadTokens: totCR,
        cacheHitRate: totIn > 0 ? totCR / totIn : null, activeDays: actD.size,
        peakHour: hS > 0 ? fmtHH(bH, zh) : null, model: models[0]?.id || null,
        grid: hGrid(dTot, nowD), funBook, models,
        modelDays: Object.keys(dMod).filter((dk) => dk >= cSt).sort().map((dk) => ({ date: dk, models: dMod[dk] })),
        workspaces,
      };
    },
    homeRangeLabel: (r, l) => ((r = isS(r) ? HOME_RANGES.find((x) => x.id === r) || HOME_RANGES[0] : r) ? (r.labels && (r.labels[resolveLang(l)] ?? r.labels.en)) || r.labelEn || '' : ''),
    formatCompactTokens: (c) => { const v = toNum(c); for (const [b, u] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']]) { const s = rd((v / b) * 10) / 10; if (s >= 1) return s + u; } return S(rd(v)); },
    homeShortDateFormat: (l) => new Intl.DateTimeFormat(pick8(['vi-VN', 'en-US'], l), { month: 'short', day: 'numeric' }),
    homeShortDate: (f, d) => { const p = S(d || '').split('-'); return p.length === 3 ? f.format(new Date(+p[0], +p[1] - 1, +p[2])) : S(d || ''); },
    quotaGroupLabel: (g, l) => Q_KIND_LBL[quotaGroupKind(g)] || S(g?.name || g?.id || '').trim() || t8(3, l),
    chooseQuotaGroup: (groups, models, sid) => {
      const list = isA(groups) ? groups.filter(isObj) : [];
      if (!list.length) return null;
      if (sid) { const hit = list.find((g) => g.id === sid || g.name === sid); if (hit) return hit; }
      const byK = (k) => list.find((g) => quotaGroupKind(g) === k), ms = (isA(models) ? models.join(' ') : S(models || '')).toLowerCase();
      return (/argon/.test(ms) ? byK('gemini-argon') || byK('gemini') : /claude|anthropic|sonnet|opus|haiku|gpt|openai|o1|o3|o4/.test(ms) ? byK('claude') : /gemini|carbon|hydrogen|pro|flash/.test(ms) ? byK('gemini') || byK('gemini-argon') : null) || list.find((g) => quotaWindows(g).length > 0) || list[0];
    },
    groupQuotaPace: (group, langOrZh, nowMs = Date.now()) => {
      const l = resolveLang(langOrZh), forecasts = quotaWindows(group).map(([wk, b]) => quotaForecast(b, wk, nowMs)).filter(Boolean), rank = { exhaust: 3, tight: 2, ok: 1, idle: 0 };
      let primary = null;
      for (const f of forecasts) if (!primary || (rank[f.status] ?? 0) > (rank[primary.status] ?? 0)) primary = f;
      const status = primary ? primary.status : 'idle';
      const det = !primary ? '' : primary.willExhaust && primary.exhaustInMs !== null ? t8(1, l).replace('{e}', shortEta(primary.exhaustInMs, l)) : primary.resetInMs > 0 ? t8(2, l).replace('{e}', shortEta(primary.resetInMs, l)).replace('{p}', S(rd(primary.endRemaining * 100))) : '';
      return { status, label: t8(Q_IDX[status] ?? 8, l), detail: det, primary, forecasts };
    },
    axisMax: (peak) => {
      const p = numOr(peak);
      if (!(p > 0)) return 0;
      const m = 10 ** fl(M.log10(p)), s = p / m;
      return (s <= 1 ? 1 : s <= 2 ? 2 : s <= 2.5 ? 2.5 : s <= 5 ? 5 : 10) * m;
    },
    homeChartTicks: (widths, axisW, gap = 8, colGap = 2) => {
      const n = widths.length, col = n && axisW > 0 ? (axisW - colGap * (n - 1)) / n : 0;
      if (!(col > 0)) return [];
      const w0 = mx(0, ...widths), need = w0 + gap + mx(0, (w0 - col) / 2);
      let step = 1;
      while (step < n && step * (col + colGap) < need) step += 1;
      const boxes = [], kept = [];
      for (let i = n - 1; i >= 0; i -= step) boxes.unshift({ index: i, left: mn(mx(i * (col + colGap) + (col - widths[i]) / 2, 0), mx(axisW - widths[i], 0)) });
      for (let i = boxes.length - 1; i >= 0; i--) if (!kept[0] || boxes[i].left + widths[boxes[i].index] + gap <= kept[0].left) kept.unshift(boxes[i]);
      return kept;
    },
    createHomeModelColours: () => {
      const assigned = new Map();
      return (ids) => {
        const out = {};
        for (const id of [...new Set(ids)].sort()) {
          if (assigned.has(id)) { out[id] = assigned.get(id); continue; }
          const used = new Set(assigned.values());
          let h = 2166136261;
          for (let i = 0; i < id.length; i++) h = M.imul(h ^ id.charCodeAt(i), 16777619);
          let c = (h >>> 0) % 10;
          while (used.size < 10 && used.has(c)) c = (c + 1) % 10;
          assigned.set(id, c); out[id] = c;
        }
        return out;
      };
    },
    fmtK: (n) => { const v = toNum(n); return v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : S(rd(v)); },
    fmtInt: (n) => toNum(n).toLocaleString(),
    fmtPct: (p, d = 1) => toNum(p).toFixed(d) + '%',
    fmtSec: (s) => { const v = toNum(s); return v <= 0 ? '—' : v < 1 ? rd(v * 1000) + 'ms' : v.toFixed(1) + 's'; },
    fmtResetTime: (ts, l, nowS) => { const n0 = numOr(nowS), sec = (isObj(ts) ? tsSec(ts) : toNum(ts)) - (isN(n0) ? n0 : Date.now() / 1000); return sec <= 0 ? t8(4, l) : fmtEtaSec(sec, resolveLang(l)); },
  };
});
