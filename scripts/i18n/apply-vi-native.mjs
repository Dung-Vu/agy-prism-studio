import fs from 'node:fs';
import path from 'node:path';
import { unescapeQuoted } from './extract-vi-native.mjs';

function patchOnce(src, before, after, label) {
  if (src.includes(after)) return src;
  if (!src.includes(before)) throw new Error(`Anchor missing in ${label}: ${before.slice(0, 120)}`);
  return src.replace(before, after);
}

function csStr(s) {
  let o = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') o += '\\\\';
    else if (c === '"') o += '\\"';
    else if (c === '\r') o += '\\r';
    else if (c === '\n') o += '\\n';
    else if (c === '\t') o += '\\t';
    else o += c;
  }
  return o + '"';
}

function swiftStr(s) {
  let o = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '(') {
      o += '\\(';
      i += 2;
      let d = 1;
      while (i < s.length && d > 0) {
        if (s[i] === '(') d++;
        else if (s[i] === ')') d--;
        o += s[i++];
      }
      i--;
      continue;
    }
    if (c === '\\') o += '\\\\';
    else if (c === '"') o += '\\"';
    else if (c === '\r') o += '\\r';
    else if (c === '\n') o += '\\n';
    else if (c === '\t') o += '\\t';
    else o += c;
  }
  return o + '"';
}

function readLit(src, pos, kind) {
  let i = pos;
  const parts = [];
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++;
    let verb = false;
    if (kind === 'cs' && src[i] === '@' && src[i + 1] === '"') { verb = true; i++; }
    if (src[i] !== '"') return null;
    i++;
    let raw = '';
    if (verb) {
      while (i < src.length) {
        if (src[i] === '"' && src[i + 1] === '"') { raw += '"'; i += 2; continue; }
        if (src[i] === '"') { i++; break; }
        raw += src[i++];
      }
      parts.push(raw);
    } else {
      while (i < src.length) {
        if (src[i] === '\\' && i + 1 < src.length) {
          if (kind === 'swift' && src[i + 1] === '(') {
            raw += '\\(';
            i += 2;
            let d = 1;
            while (i < src.length && d > 0) {
              if (src[i] === '(') d++;
              else if (src[i] === ')') d--;
              raw += src[i++];
            }
            continue;
          }
          raw += src.slice(i, i + 2);
          i += 2;
        } else if (src[i] === '"') { i++; break; }
        else raw += src[i++];
      }
      parts.push(unescapeQuoted(raw, kind));
    }
    let j = i;
    while (j < src.length && /\s/.test(src[j])) j++;
    if (src[j] === '+') { i = j + 1; continue; }
    return { value: parts.join(''), next: i };
  }
  return null;
}

function findCloseParen(src, openIdx, kind) {
  let i = openIdx;
  let d = 1;
  let inStr = false;
  while (i < src.length && d > 0) {
    const ch = src[i];
    if (inStr) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === '"') inStr = false;
    } else if (ch === '"') {
      if (kind === 'cs' && i > 0 && src[i - 1] === '@') {
        i++;
        while (i < src.length) {
          if (src[i] === '"' && src[i + 1] === '"') { i += 2; continue; }
          if (src[i] === '"') break;
          i++;
        }
      } else inStr = true;
    } else if (ch === '(') d++;
    else if (ch === ')') d--;
    i++;
  }
  return i - 1;
}

function applyNonOverlappingInnerFirst(src, collectEdits) {
  let out = src;
  for (let pass = 0; pass < 5; pass++) {
    const rawEdits = collectEdits(out).filter((e) => e.rep !== out.slice(e.start, e.end));
    if (rawEdits.length === 0) break;
    rawEdits.sort((a, b) => a.start - b.start || a.end - b.end);
    // Keep innermost edits whenever an outer call encloses an inner call
    const edits = [];
    for (let i = 0; i < rawEdits.length; i++) {
      const cur = rawEdits[i];
      const next = rawEdits[i + 1];
      if (next && next.start < cur.end) continue;
      if (edits.length && cur.start < edits[edits.length - 1].end) continue;
      edits.push(cur);
    }
    for (let i = edits.length - 1; i >= 0; i--) {
      out = out.slice(0, edits[i].start) + edits[i].rep + out.slice(edits[i].end);
    }
  }
  return out;
}

function patchCsCalls(rootDir, relFile, entries, kindPrefix, writeUtf8Lf) {
  const fullPath = path.join(rootDir, relFile);
  const src = fs.readFileSync(fullPath, 'utf8');
  const map = new Map();
  const ternPairs = new Map();
  for (const [id, item] of entries) {
    if (!id.startsWith(kindPrefix) || id.startsWith('cs:filepicker:')) continue;
    let viVal = item.vi;
    if (viVal.includes('--lang <zh|en>')) viVal = viVal.replace('--lang <zh|en>', '--lang <vi|zh|en>');
    if (id.endsWith(':a') || id.endsWith(':b')) {
      const base = id.slice(0, -2);
      const cur = ternPairs.get(base) || {};
      cur[id.slice(-1)] = { zh: item.zhCN, en: item.en, vi: viVal };
      ternPairs.set(base, cur);
    } else {
      map.set(`${item.zhCN}\0${item.en}`, viVal);
    }
  }
  const out = applyNonOverlappingInnerFirst(src, (curSrc) => {
    const re = /\bInstallerI18n\.(TrFormat3|TrFormat|Tr)\s*\(/g;
    const edits = [];
    for (let m; (m = re.exec(curSrc));) {
      const fn = m[1];
      const openIdx = re.lastIndex;
      const closeIdx = findCloseParen(curSrc, openIdx, 'cs');
      const body = curSrc.slice(openIdx, closeIdx);
      const l1 = readLit(body, 0, 'cs');
      if (l1) {
        let j = l1.next;
        while (j < body.length && /\s/.test(body[j])) j++;
        if (body[j] === ',') {
          const l2 = readLit(body, j + 1, 'cs');
          if (l2) {
            let k = l2.next;
            while (k < body.length && /\s/.test(body[k])) k++;
            const key = `${l1.value}\0${l2.value}`;
            if (map.has(key)) {
              const viLit = csStr(map.get(key));
              let nextCall = null;
              if (fn === 'Tr') {
                nextCall = `InstallerI18n.Tr(${body.slice(0, l2.next)}, ${viLit})`;
              } else if (fn === 'TrFormat') {
                const tail = body.slice(k);
                nextCall = `InstallerI18n.TrFormat3(${body.slice(0, l2.next)}, ${viLit}${tail})`;
              } else if (fn === 'TrFormat3') {
                const l3 = body[k] === ',' ? readLit(body, k + 1, 'cs') : null;
                const tail = l3 ? body.slice(l3.next) : '';
                nextCall = `InstallerI18n.TrFormat3(${body.slice(0, l2.next)}, ${viLit}${tail})`;
              }
              if (nextCall) edits.push({ start: m.index, end: closeIdx + 1, rep: nextCall });
              continue;
            }
          }
        }
      }
      const ternRe = /^(\s*[^?]+\?\s*(?:@?"(?:\\.|""|[^"\\])*")\s*:\s*(?:@?"(?:\\.|""|[^"\\])*")\s*,\s*([^?]+)\?\s*(?:@?"(?:\\.|""|[^"\\])*")\s*:\s*(?:@?"(?:\\.|""|[^"\\])*"))([\s\S]*)$/s;
      const tm = body.match(ternRe);
      if (tm) {
        const cond = tm[2].trim();
        for (const pair of ternPairs.values()) {
          if (pair.a && pair.b && tm[1].includes(pair.a.en.slice(0, 20))) {
            let rest = tm[3];
            if (fn === 'TrFormat3') {
              const qm = rest.match(/^\s*,\s*[^?]+\?\s*(?:@?"(?:\\.|""|[^"\\])*")\s*:\s*(?:@?"(?:\\.|""|[^"\\])*")([\s\S]*)$/s);
              if (qm) rest = qm[1];
            }
            const viTern = `${cond} ? ${csStr(pair.a.vi)} : ${csStr(pair.b.vi)}`;
            const nextCall = `InstallerI18n.TrFormat3(${tm[1]}, ${viTern}${rest})`;
            edits.push({ start: m.index, end: closeIdx + 1, rep: nextCall });
            break;
          }
        }
      }
    }
    return edits;
  });
  writeUtf8Lf(fullPath, out);
}

function patchSwiftCalls(rootDir, relFile, entries, kindPrefix, writeUtf8Lf) {
  const fullPath = path.join(rootDir, relFile);
  const src = fs.readFileSync(fullPath, 'utf8');
  const map = new Map();
  for (const [id, item] of entries) {
    if (!id.startsWith(kindPrefix) || id.startsWith('swift:launcher:')) continue;
    map.set(`${item.zhCN}\0${item.en}`, item.vi);
  }
  const out = applyNonOverlappingInnerFirst(src, (curSrc) => {
    const re = /\bInstallerI18n\.tr\s*\(/g;
    const edits = [];
    for (let m; (m = re.exec(curSrc));) {
      const openIdx = re.lastIndex;
      const closeIdx = findCloseParen(curSrc, openIdx, 'swift');
      const body = curSrc.slice(openIdx, closeIdx);
      const l1 = readLit(body, 0, 'swift');
      if (!l1) continue;
      let j = l1.next;
      while (j < body.length && /\s/.test(body[j])) j++;
      if (body[j] !== ',') continue;
      const l2 = readLit(body, j + 1, 'swift');
      if (!l2) continue;
      const key = `${l1.value}\0${l2.value}`;
      if (!map.has(key)) continue;
      const viLit = swiftStr(map.get(key));
      const nextCall = `InstallerI18n.tr(${body.slice(0, l2.next)}, ${viLit})`;
      edits.push({ start: m.index, end: closeIdx + 1, rep: nextCall });
    }
    return edits;
  });
  writeUtf8Lf(fullPath, out);
}

function applyCliDaemon(rootDir, getVi, writeUtf8Lf, getEntriesByPrefix) {
  // 1. service-locale.cjs
  const locPath = path.join(rootDir, 'src', 'utils', 'service-locale.cjs');
  let loc = fs.readFileSync(locPath, 'utf8');
  loc = patchOnce(loc, "  'tr',\n]);", "  'tr',\n  'vi',\n]);", 'service-locale SUPPORTED');
  loc = patchOnce(loc, "const NON_CJK_SERVICE_LOCALES = Object.freeze(['en', 'ko', 'es', 'fr', 'de', 'tr']);", "const NON_CJK_SERVICE_LOCALES = Object.freeze(['en', 'ko', 'es', 'fr', 'de', 'tr', 'vi']);", 'service-locale NON_CJK');
  loc = patchOnce(
    loc,
    "if (s === 'tr' || s.startsWith('tr-') || s === 'turkish' || s === 'türkçe' || s === 'turkce') return 'tr';",
    "if (s === 'tr' || s.startsWith('tr-') || s === 'turkish' || s === 'türkçe' || s === 'turkce') return 'tr';\n  if (s === 'vi' || s.startsWith('vi-') || s === 'vietnamese' || s === 'tieng viet' || s === 'tieng-viet' || s === 'tiếng việt' || s === 'tiếng-việt') return 'vi';",
    'service-locale normalize'
  );
  writeUtf8Lf(locPath, loc);

  const insertViBlock = (filePath, marker, keys, prefix) => {
    let txt = fs.readFileSync(filePath, 'utf8');
    const lines = ['  vi: {'];
    for (const k of keys) lines.push(`    ${k}: ${JSON.stringify(getVi(`${prefix}:${k}`))},`);
    lines.push('  },');
    const block = `${marker}\n${lines.join('\n')}`;
    txt = patchOnce(txt, marker, block, filePath);
    writeUtf8Lf(filePath, txt);
  };

  insertViBlock(
    path.join(rootDir, 'src', 'utils', 'install-summary-i18n.cjs'),
    "    healthy: 'Durum sağlıklı. İstediğiniz zaman `node tools/install-plugin.cjs --status` ile doğrulayabilirsiniz.',\n  },",
    ['header', 'prefix', 'pluginDir', 'statusLine', 'daemonRunning', 'daemonStopped', 'ready', 'missing', 'watcherInstalled', 'watcherNotInstalled', 'shortcuts', 'skippedPart', 'registryWarn', 'shortcutsErr', 'launcherMac', 'launcherErr', 'thoughtOff', 'thoughtOn', 'bareWarn', 'healthy'],
    'summary'
  );
  insertViBlock(
    path.join(rootDir, 'src', 'utils', 'service-messages-core.cjs'),
    "    emptyReply: 'Model yanıt içeriği döndürmedi',\n  },",
    ['defaultProfileName', 'profileFallbackName', 'missingModel', 'missingApiKey', 'testPrompt', 'invalidJson', 'emptyReplyLength', 'emptyReply'],
    'translator-msg'
  );
  insertViBlock(
    path.join(rootDir, 'src', 'utils', 'service-messages-core.cjs'),
    "    openDirFailed: 'Dizin açılamadı: {detail}',\n  },",
    ['folderNameType', 'folderNameEmpty', 'folderNameTooLong', 'folderNameInvalidPath', 'folderNameEdgeDot', 'folderNameInvalidChars', 'folderNameReserved', 'sandboxRootSymlink', 'sandboxRootInitFailed', 'targetPathOutOfBounds', 'refuseSymlinkTarget', 'targetRealPathOutOfBounds', 'sameNameFileExists', 'createdDirOutOfBounds', 'createSandboxDirFailed', 'serviceDisposed', 'unknownAction', 'pickWorkspaceTitle', 'pickFolderFailed', 'invalidDirPath', 'notValidDirectory', 'dirNotFoundOrInaccessible', 'openDirFailed'],
    'sidebar-msg'
  );
  insertViBlock(
    path.join(rootDir, 'src', 'utils', 'service-messages-archive-cli.cjs'),
    "    cliRestoreDone: '[TAMAM] {batchName} grubu kayıpsız geri yüklendi: {restored} geri yüklendi ({skipped} çakışma nedeniyle atlandı).',\n  },",
    ['cmdQuitReminder', 'cmdArchiveOldMainTitle', 'cmdArchiveTitle', 'cmdRestoreTitle', 'cliWaitLs', 'cliNoBatches', 'cliScanPath', 'cliScanTotal', 'cliScanHint', 'cliReadyArchive', 'cliReadyRestore', 'cliWaitTimeout', 'cliTagAbort', 'cliTagDenied', 'cliTagFailed', 'cliTagError', 'cliDryRun', 'cliArchiveDone', 'cliArchiveReopen', 'cliRestoreDone'],
    'archive-cli'
  );
  insertViBlock(
    path.join(rootDir, 'src', 'utils', 'service-messages-storage.cjs'),
    "    watcherRequiredWin32Sidecar: 'Windows sidecar, Antigravity’nin ayrılamaz Job Object ortamında çalışıyor; Obsidian Prism Watcher’ı kurun veya Antigravity’yi kapattıktan sonra çevrimdışı arşiv yardımcısını çalıştırın.',\n  },",
    ['archiveInProgress', 'hostBusyArchive', 'hostBusyRestore', 'noArchiveBatch', 'batchNotFound', 'actionFailed', 'waitingMainWindow', 'rendererTelemetryUnavailable', 'archiveLocked', 'noCatalogIndex', 'lsRunningArchive', 'noArchivableItems', 'rollbackFailed', 'abortedHostRestart', 'lsRunningRestore', 'manualQuitCdp', 'manualQuitShort', 'manualQuitNoMove', 'hostExitTimeout', 'restartedDuringSettle', 'restartedDuringRecheck', 'watcherRequiredWin32Sidecar'],
    'storage-msg'
  );

  // locale-dialog.cjs
  const ldPath = path.join(rootDir, 'src', 'platform', 'locale-dialog.cjs');
  let ld = fs.readFileSync(ldPath, 'utf8');
  const viLdBlock = `    if (low === 'vi' || low.startsWith('vi-') || low.startsWith('vi_') || low === 'vietnamese' || low === 'tieng viet' || low === 'tiếng việt') {\n      return {\n        title: ${JSON.stringify(getVi('locale-dialog:title'))},\n        body:\n          ${JSON.stringify(getVi('locale-dialog:body'))},\n        laterBtn: ${JSON.stringify(getVi('locale-dialog:laterBtn'))},\n        relaunchBtn: ${JSON.stringify(getVi('locale-dialog:relaunchBtn'))},\n      };\n    }`;
  ld = patchOnce(ld, "    const isZh = low.startsWith('zh') || low === 'yue';", `${viLdBlock}\n    const isZh = low.startsWith('zh') || low === 'yue';`, 'locale-dialog vi');
  writeUtf8Lf(ldPath, ld);

  // storage-guard-coordinator.mjs
  const sgPath = path.join(rootDir, 'src', 'daemon', 'storage-guard-coordinator.mjs');
  let sg = fs.readFileSync(sgPath, 'utf8');
  sg = patchOnce(
    sg,
    "    if (s === 'tr' || s.startsWith('tr-') || s === 'turkish' || s === 'türkçe' || s === 'turkce') return 'tr';",
    "    if (s === 'tr' || s.startsWith('tr-') || s === 'turkish' || s === 'türkçe' || s === 'turkce') return 'tr';\n    if (s === 'vi' || s.startsWith('vi-') || s === 'vietnamese' || s === 'tieng viet' || s === 'tieng-viet' || s === 'tiếng việt') return 'vi';",
    'storage-guard normalize'
  );
  sg = patchOnce(sg, "    tr: 'Kapat',\n  };", `    tr: 'Kapat',\n    vi: ${JSON.stringify(getVi('storage-guard:closeLabel'))},\n  };`, 'storage-guard closeLabels');
  writeUtf8Lf(sgPath, sg);

  // conversation-archive.mjs
  const caPath = path.join(rootDir, 'sidecars', 'daemon', 'conversation-archive.mjs');
  let ca = fs.readFileSync(caPath, 'utf8');
  const wbKeys = ['summary', 'archiveOldMain', 'restoreBtn', 'refreshBtn', 'restoreReadyTpl', 'oldMainReadyTpl', 'breakdown', 'main', 'subagent', 'wal', 'unknown', 'lsMem', 'archivable', 'archSub', 'archOld', 'topTitle', 'batchTitle', 'none', 'hint'];
  const wbPairs = wbKeys.map((k) => `${k}: ${JSON.stringify(getVi(`archive-wb:${k}`))}`).join(', ');
  ca = patchOnce(
    ca,
    "  tr: { summary: 'Depolama ayrıntıları ve kayıpsız arşiv çalışma alanı', archiveOldMain: '14 günden eski ana sohbetleri dahil et', restoreBtn: 'Çevrimdışı geri yükleme betiği', refreshBtn: 'Yenile', restoreReadyTpl: 'Geri yükleme betiği hazır ({0}): {1} (önce Antigravity’yi kapatın)', oldMainReadyTpl: 'Arşiv betiği hazır ({0} öğe / {1}): {2} (önce Antigravity’yi kapatın)', breakdown: 'Dağılım', main: 'Ana sohbetler', subagent: 'Alt ajanlar', wal: 'WAL', unknown: 'Dizine eklenmemiş', lsMem: 'Arka plan belleği', archivable: 'Arşivlenebilir', archSub: 'Tamamlanan alt ajanlar', archOld: '14 günden eski ana sohbetler (son 20 sohbet korunur)', topTitle: 'En büyük 5 sohbet (salt okunur)', batchTitle: 'Kayıpsız arşiv grupları', none: 'Yok', hint: 'Kayıpsız ilke: yalnızca manifest.json ile taşıma ve toplu geri yükleme; betikleri çalıştırmadan önce Antigravity’yi kapatın.', },\n};",
    `  tr: { summary: 'Depolama ayrıntıları ve kayıpsız arşiv çalışma alanı', archiveOldMain: '14 günden eski ana sohbetleri dahil et', restoreBtn: 'Çevrimdışı geri yükleme betiği', refreshBtn: 'Yenile', restoreReadyTpl: 'Geri yükleme betiği hazır ({0}): {1} (önce Antigravity’yi kapatın)', oldMainReadyTpl: 'Arşiv betiği hazır ({0} öğe / {1}): {2} (önce Antigravity’yi kapatın)', breakdown: 'Dağılım', main: 'Ana sohbetler', subagent: 'Alt ajanlar', wal: 'WAL', unknown: 'Dizine eklenmemiş', lsMem: 'Arka plan belleği', archivable: 'Arşivlenebilir', archSub: 'Tamamlanan alt ajanlar', archOld: '14 günden eski ana sohbetler (son 20 sohbet korunur)', topTitle: 'En büyük 5 sohbet (salt okunur)', batchTitle: 'Kayıpsız arşiv grupları', none: 'Yok', hint: 'Kayıpsız ilke: yalnızca manifest.json ile taşıma ve toplu geri yükleme; betikleri çalıştırmadan önce Antigravity’yi kapatın.', },\n  vi: { ${wbPairs}, },\n};`,
    'conversation-archive STORAGE_WB_I18N'
  );
  ca = patchOnce(ca, "export const WORKBENCH_SUPPORTED_LANGS = Object.freeze(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr']);", "export const WORKBENCH_SUPPORTED_LANGS = Object.freeze(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr', 'vi']);", 'conversation-archive LANGS');
  ca = patchOnce(ca, "if (s === 'tr' || s.startsWith('tr-') || s === 'turkish' || s === 'türkçe') return 'tr';", "if (s === 'tr' || s.startsWith('tr-') || s === 'turkish' || s === 'türkçe') return 'tr';\n  if (s === 'vi' || s.startsWith('vi-') || s === 'vietnamese' || s === 'tieng viet' || s === 'tieng-viet' || s === 'tiếng việt') return 'vi';", 'conversation-archive normalize');
  writeUtf8Lf(caPath, ca);

  // tools/install-plugin.cjs
  const ipPath = path.join(rootDir, 'tools', 'install-plugin.cjs');
  let ip = fs.readFileSync(ipPath, 'utf8');
  ip = patchOnce(
    ip,
    '    "    *zh*|*ZH*|*cn*|*CN*)",\n    "      NOT_FOUND_MSG=\\"$(printf \'未在 /Applications 或 ~/Applications 中找到 Antigravity.app。\')\\"",\n    "      ;;",',
    `    "    *zh*|*ZH*|*cn*|*CN*)",\n    "      NOT_FOUND_MSG=\\"$(printf '未在 /Applications 或 ~/Applications 中找到 Antigravity.app。')\\"",\n    "      ;;",\n    "    *vi*|*VI*)",\n    "      NOT_FOUND_MSG=\\"$(printf '${getVi('launcher:notFound').replace(/'/g, "'\\''")}')\\"",\n    "      ;;",`,
    'install-plugin launcher notFound'
  );
  const msgLines = getVi('launcher:promptMsg').replace(/\n/g, '\\n').replace(/'/g, "'\\''");
  ip = patchOnce(
    ip,
    '    "    *zh*|*ZH*|*cn*|*CN*)",\n    \'      PROMPT_BTN="立即重启并开启"\',',
    `    "    *vi*|*VI*)",\n    '      PROMPT_BTN="${getVi('launcher:promptBtn')}"',\n    '      KEEP_BTN="${getVi('launcher:keepBtn')}"',\n    '      PROMPT_TITLE="Antigravity Prism"',\n    "      PROMPT_MSG=\\"$(printf '${msgLines}')\\"",\n    "      ;;",\n    "    *zh*|*ZH*|*cn*|*CN*)",\n    '      PROMPT_BTN="立即重启并开启"',`,
    'install-plugin launcher prompt'
  );
  ip = patchOnce(
    ip,
    'const CLI_USAGE =\n  "Usage: node tools/install-plugin.cjs [--install | --uninstall | --status | --help]\\n" +\n  "Options: --target <dir> --no-daemon --no-cdp --cdp-port <port> --no-shortcuts --purge-data --create-launcher|--no-launcher --lang <code>";\n\nif (require.main === module) {\n  const cli = parseCliArgs(process.argv);\n  if (cli.action === "help") {\n    console.log(CLI_USAGE);\n    process.exit(0);\n  }\n  if (cli.action === "unknown") {\n    console.error(`Unknown or incomplete argument(s): ${cli.unknownArgs.join(" ")}\\n${CLI_USAGE}`);',
    `const CLI_USAGE =\n  "Usage: node tools/install-plugin.cjs [--install | --uninstall | --status | --help]\\n" +\n  "Options: --target <dir> --no-daemon --no-cdp --cdp-port <port> --no-shortcuts --purge-data --create-launcher|--no-launcher --lang <code>";\nconst CLI_USAGE_VI = ${JSON.stringify(getVi('install-cli:usage'))};\nfunction resolveCliLocale(langArg) {\n  try {\n    const { resolveServiceLocale, detectSystemServiceLocale } = require("../src/utils/service-locale.cjs");\n    return langArg ? resolveServiceLocale(langArg, "en") : detectSystemServiceLocale({ fallback: "en" });\n  } catch { return "en"; }\n}\n\nif (require.main === module) {\n  const cli = parseCliArgs(process.argv);\n  const cliUsage = resolveCliLocale(cli.lang) === "vi" ? CLI_USAGE_VI : CLI_USAGE;\n  if (cli.action === "help") {\n    console.log(cliUsage);\n    process.exit(0);\n  }\n  if (cli.action === "unknown") {\n    const unkMsg = resolveCliLocale(cli.lang) === "vi" ? \`${getVi('install-cli:unknownArgs')}\` : \`Unknown or incomplete argument(s): \${cli.unknownArgs.join(" ")}\`;\n    console.error(\`\${unkMsg}\\n\${cliUsage}\`);`,
    'install-plugin CLI_USAGE'
  );
  writeUtf8Lf(ipPath, ip);

  // inject.js & remove.js
  for (const [relFile, pfx] of [['inject.js', 'inject-cli'], ['remove.js', 'remove-cli']]) {
    const fPath = path.join(rootDir, relFile);
    let txt = fs.readFileSync(fPath, 'utf8');
    const matches = getEntriesByPrefix(`${pfx}:`);
    for (const [id, item] of matches) {
      if (!item.zhCN) continue;
      if (txt.includes(item.vi)) continue;
      if (!txt.includes(item.zhCN)) throw new Error(`Missing ${id} (${item.zhCN}) in ${relFile}`);
      txt = txt.replace(item.zhCN, item.vi);
    }
    writeUtf8Lf(fPath, txt);
  }
}

export function applyViNative(ctx) {
  const { rootDir, getVi, writeUtf8Lf, getEntriesByPrefix } = ctx;
  applyCliDaemon(rootDir, getVi, writeUtf8Lf, getEntriesByPrefix);

  // C# InstallerI18n + CanonicalLangValues + BuildConfigRefreshExpression + calls
  const cdpCsPath = path.join(rootDir, 'installer', 'common', 'CdpClient.cs');
  let csCdp = fs.readFileSync(cdpCsPath, 'utf8');
  csCdp = patchOnce(
    csCdp,
    'if (s == "zh" || s.StartsWith("zh-", StringComparison.Ordinal) || s.StartsWith("zh_", StringComparison.Ordinal) || s == "cn" || s == "chinese") return "zh";',
    'if (s == "vi" || s.StartsWith("vi-", StringComparison.Ordinal) || s.StartsWith("vi_", StringComparison.Ordinal) || s == "vn" || s == "vietnamese") return "vi";\n            if (s == "zh" || s.StartsWith("zh-", StringComparison.Ordinal) || s.StartsWith("zh_", StringComparison.Ordinal) || s == "cn" || s == "chinese") return "zh";',
    'CdpClient.cs NormalizeLang'
  );
  csCdp = patchOnce(
    csCdp,
    'return uiName.StartsWith("zh", StringComparison.OrdinalIgnoreCase) ? "zh" : "en";',
    'if (uiName.StartsWith("vi", StringComparison.OrdinalIgnoreCase)) return "vi";\n                return uiName.StartsWith("zh", StringComparison.OrdinalIgnoreCase) ? "zh" : "en";',
    'CdpClient.cs EffectiveLang'
  );
  csCdp = patchOnce(
    csCdp,
    '        public static string Tr(string zh, string en)\n        {\n            return IsZhUi ? (zh ?? "") : (en ?? "");\n        }\n\n        public static string TrFormat(string zhFormat, string enFormat, params object[] args)\n        {\n            string fmt = IsZhUi ? (zhFormat ?? "") : (enFormat ?? "");\n            if (args == null || args.Length == 0) return fmt;\n            return string.Format(CultureInfo.InvariantCulture, fmt, args);\n        }',
    '        public static bool IsViUi\n        {\n            get { return string.Equals(EffectiveLang, "vi", StringComparison.Ordinal); }\n        }\n\n        public static string Tr(string zh, string en)\n        {\n            return IsZhUi ? (zh ?? "") : (en ?? "");\n        }\n\n        public static string Tr(string zh, string en, string vi)\n        {\n            return IsViUi ? (vi ?? en ?? "") : (IsZhUi ? (zh ?? "") : (en ?? ""));\n        }\n\n        public static string TrFormat(string zhFormat, string enFormat, params object[] args)\n        {\n            string fmt = IsZhUi ? (zhFormat ?? "") : (enFormat ?? "");\n            if (args == null || args.Length == 0) return fmt;\n            return string.Format(CultureInfo.InvariantCulture, fmt, args);\n        }\n\n        public static string TrFormat3(string zhFormat, string enFormat, string viFormat, params object[] args)\n        {\n            string fmt = IsViUi ? (viFormat ?? enFormat ?? "") : (IsZhUi ? (zhFormat ?? "") : (enFormat ?? ""));\n            if (args == null || args.Length == 0) return fmt;\n            return string.Format(CultureInfo.InvariantCulture, fmt, args);\n        }',
    'CdpClient.cs Tr/TrFormat3'
  );
  csCdp = patchOnce(
    csCdp,
    'private static readonly string[] CanonicalLangValues = new string[] { "auto", "zh-CN", "zh-TW", "en", "ja", "ko", "es", "fr", "de", "tr" };',
    'private static readonly string[] CanonicalLangValues = new string[] { "auto", "zh-CN", "zh-TW", "en", "ja", "ko", "es", "fr", "de", "tr", "vi" };',
    'CdpClient.cs CanonicalLangValues'
  );
  csCdp = patchOnce(
    csCdp,
    "else if ((hiLang && hiLang !== 'zh-CN' && hiLang !== 'tr' && hiLang !== 'auto') || ((!hiLang || hiLang === 'auto') && navL && !/^(?:zh(?:$|-(?:cn|hans|sg)(?:-|$))|tr(?:$|-))/i.test(navL)))",
    "else if ((hiLang && hiLang !== 'zh-CN' && hiLang !== 'tr' && hiLang !== 'vi' && hiLang !== 'auto') || ((!hiLang || hiLang === 'auto') && navL && !/^(?:zh(?:$|-(?:cn|hans|sg)(?:-|$))|tr(?:$|-)|vi(?:$|-))/i.test(navL)))",
    'CdpClient.cs BuildConfigRefreshExpression'
  );
  writeUtf8Lf(cdpCsPath, csCdp);

  // Setup Program.cs: watch.log + --lang help
  const setupCsPath = path.join(rootDir, 'installer', 'setup', 'Program.cs');
  let csSetup = fs.readFileSync(setupCsPath, 'utf8');
  csSetup = patchOnce(
    csSetup,
    'bool watcherInjected = logContent.IndexOf("[✓] 已注入 obsidian-prism:", StringComparison.Ordinal) >= 0 ||\n                                                   logContent.IndexOf("[✓] Injected obsidian-prism:", StringComparison.Ordinal) >= 0 ||',
    'bool watcherInjected = logContent.IndexOf("[✓] 已注入 obsidian-prism:", StringComparison.Ordinal) >= 0 ||\n                                                   logContent.IndexOf("[✓] Đã nạp obsidian-prism:", StringComparison.Ordinal) >= 0 ||\n                                                   logContent.IndexOf("[✓] Injected obsidian-prism:", StringComparison.Ordinal) >= 0 ||',
    'Setup Program.cs watch.log'
  );
  csSetup = csSetup.replace(/--lang <zh\|en>/g, '--lang <vi|zh|en>');
  writeUtf8Lf(setupCsPath, csSetup);

  const watcherCsPath = path.join(rootDir, 'installer', 'watcher', 'Program.cs');
  let csWatch = fs.readFileSync(watcherCsPath, 'utf8');
  csWatch = csWatch.replace(/--lang <zh\|en>/g, '--lang <vi|zh|en>');
  writeUtf8Lf(watcherCsPath, csWatch);

  // FilePicker.cs
  const fpPath = path.join(rootDir, 'installer', 'watcher', 'FilePicker.cs');
  let fp = fs.readFileSync(fpPath, 'utf8');
  fp = patchOnce(
    fp,
    '                else if (a == "--out" && i + 1 < args.Length) outFile = args[++i];\n            }',
    '                else if (a == "--out" && i + 1 < args.Length) outFile = args[++i];\n                else { string pl; if (AgyClaudeStyle.Common.InstallerI18n.TryParseLangArg(args, ref i, out pl)) AgyClaudeStyle.Common.InstallerI18n.SetPreferredLang(pl); }\n            }',
    'FilePicker.cs TryParseLangArg'
  );
  fp = patchOnce(
    fp,
    'byte[] errBytes = new UTF8Encoding(false).GetBytes(ex.Message ?? "picker failed");',
    `byte[] errBytes = new UTF8Encoding(false).GetBytes(ex.Message ?? AgyClaudeStyle.Common.InstallerI18n.Tr("picker failed", "picker failed", ${csStr(getVi('cs:filepicker:errFallback'))}));`,
    'FilePicker.cs errFallback'
  );
  fp = patchOnce(
    fp,
    '                    dlg.Title = string.IsNullOrEmpty(title) ? "Select Wallpaper (Image / Video)" : title;\n                    dlg.Filter = string.IsNullOrEmpty(filter) ? DefaultMediaFilter : filter;',
    `                    dlg.Title = string.IsNullOrEmpty(title) ? AgyClaudeStyle.Common.InstallerI18n.Tr("Select Wallpaper (Image / Video)", "Select Wallpaper (Image / Video)", ${csStr(getVi('cs:filepicker:title'))}) : title;\n                    dlg.Filter = string.IsNullOrEmpty(filter) ? AgyClaudeStyle.Common.InstallerI18n.Tr(DefaultMediaFilter, DefaultMediaFilter, ${csStr(getVi('cs:filepicker:filter'))}) : filter;`,
    'FilePicker.cs title+filter'
  );
  writeUtf8Lf(fpPath, fp);

  const csEntries = getEntriesByPrefix('cs:');
  patchCsCalls(rootDir, 'installer/common/CdpClient.cs', csEntries, 'cs:cdp:', writeUtf8Lf);
  patchCsCalls(rootDir, 'installer/setup/Program.cs', csEntries, 'cs:setup:', writeUtf8Lf);
  patchCsCalls(rootDir, 'installer/watcher/Program.cs', csEntries, 'cs:watcher:', writeUtf8Lf);

  // Swift InstallerI18n + CanonicalLangValues + buildConfigRefreshExpression + calls
  const cdpSwPath = path.join(rootDir, 'installer', 'macos', 'Common', 'CdpClient.swift');
  let swCdp = fs.readFileSync(cdpSwPath, 'utf8');
  swCdp = patchOnce(
    swCdp,
    '        if s == "zh" || s.hasPrefix("zh-") || s.hasPrefix("zh_") || s == "cn" { return "zh" }\n        if s == "en" || s.hasPrefix("en-") || s.hasPrefix("en_") { return "en" }',
    '        if s == "vi" || s.hasPrefix("vi-") || s.hasPrefix("vi_") || s == "vn" || s == "vietnamese" { return "vi" }\n        if s == "zh" || s.hasPrefix("zh-") || s.hasPrefix("zh_") || s == "cn" { return "zh" }\n        if s == "en" || s.hasPrefix("en-") || s.hasPrefix("en_") { return "en" }',
    'CdpClient.swift normalizeLangCode'
  );
  swCdp = patchOnce(
    swCdp,
    '        if let first = preferredLanguages.first?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), first.hasPrefix("zh") { return "zh" }',
    '        if let first = preferredLanguages.first?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {\n            if first.hasPrefix("vi") { return "vi" }\n            if first.hasPrefix("zh") { return "zh" }\n        }',
    'CdpClient.swift detectLanguage'
  );
  swCdp = patchOnce(
    swCdp,
    '    static var isChinese: Bool { return currentLanguage == "zh" }\n    static func tr(_ zh: String, _ en: String) -> String { return isChinese ? zh : en }',
    '    static var isChinese: Bool { return currentLanguage == "zh" }\n    static var isVietnamese: Bool { return currentLanguage == "vi" }\n    static func tr(_ zh: String, _ en: String, _ vi: String? = nil) -> String { if isVietnamese, let v = vi { return v }; return isChinese ? zh : en }',
    'CdpClient.swift tr'
  );
  swCdp = patchOnce(
    swCdp,
    'private static let canonicalLangValues = ["auto", "zh-CN", "zh-TW", "en", "ja", "ko", "es", "fr", "de", "tr"]',
    'private static let canonicalLangValues = ["auto", "zh-CN", "zh-TW", "en", "ja", "ko", "es", "fr", "de", "tr", "vi"]',
    'CdpClient.swift canonicalLangValues'
  );
  swCdp = patchOnce(
    swCdp,
    "else if ((hiLang && hiLang !== 'zh-CN' && hiLang !== 'tr' && hiLang !== 'auto') || ((!hiLang || hiLang === 'auto') && navL && !/^(?:zh(?:$|-(?:cn|hans|sg)(?:-|$))|tr(?:$|-))/i.test(navL)))",
    "else if ((hiLang && hiLang !== 'zh-CN' && hiLang !== 'tr' && hiLang !== 'vi' && hiLang !== 'auto') || ((!hiLang || hiLang === 'auto') && navL && !/^(?:zh(?:$|-(?:cn|hans|sg)(?:-|$))|tr(?:$|-)|vi(?:$|-))/i.test(navL)))",
    'CdpClient.swift buildConfigRefreshExpression'
  );
  writeUtf8Lf(cdpSwPath, swCdp);

  const setupSwPath = path.join(rootDir, 'installer', 'macos', 'Setup', 'main.swift');
  let swSetup = fs.readFileSync(setupSwPath, 'utf8');
  const swLauncherMsg = getVi('swift:launcher:promptMsg').replace(/\n/g, '\\n');
  swSetup = patchOnce(
    swSetup,
    '            "    *zh*|*ZH*|*cn*|*CN*)",\n            "      PROMPT_BTN=\\"立即重启并开启\\"",',
    `            "    *vi*|*VI*)",\n            "      PROMPT_BTN=\\"${getVi('swift:launcher:promptBtn')}\\"",\n            "      KEEP_BTN=\\"${getVi('swift:launcher:keepBtn')}\\"",\n            "      PROMPT_TITLE=\\"Antigravity Prism\\"",\n            "      PROMPT_MSG=\\"$(printf '${swLauncherMsg}')\\"",\n            "      ;;",\n            "    *zh*|*ZH*|*cn*|*CN*)",\n            "      PROMPT_BTN=\\"立即重启并开启\\"",`,
    'Setup/main.swift launcher LOCALE_HINT'
  );
  swSetup = patchOnce(
    swSetup,
    '                        let watcherInjected = logContent.contains("[✓] 已注入 obsidian-prism:") ||\n                            logContent.contains("[✓] Injected obsidian-prism:") ||',
    '                        let watcherInjected = logContent.contains("[✓] 已注入 obsidian-prism:") ||\n                            logContent.contains("[✓] Đã nạp obsidian-prism:") ||\n                            logContent.contains("[✓] Injected obsidian-prism:") ||',
    'Setup/main.swift watch.log'
  );
  writeUtf8Lf(setupSwPath, swSetup);

  const swEntries = getEntriesByPrefix('swift:');
  patchSwiftCalls(rootDir, 'installer/macos/Common/CdpClient.swift', swEntries, 'swift:cdp:', writeUtf8Lf);
  patchSwiftCalls(rootDir, 'installer/macos/Common/LaunchGuard.swift', swEntries, 'swift:guard:', writeUtf8Lf);
  patchSwiftCalls(rootDir, 'installer/macos/Setup/main.swift', swEntries, 'swift:setup:', writeUtf8Lf);
  patchSwiftCalls(rootDir, 'installer/macos/Watcher/main.swift', swEntries, 'swift:watcher:', writeUtf8Lf);
}
