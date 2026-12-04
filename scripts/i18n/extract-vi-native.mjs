import fs from 'node:fs';
import path from 'node:path';

export function unescapeQuoted(str, kind = 'js') {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\\' && i + 1 < str.length) {
      const nxt = str[i + 1];
      if (nxt === 'n') out += '\n';
      else if (nxt === 'r') out += '\r';
      else if (nxt === 't') out += '\t';
      else if (nxt === '"' || nxt === "'" || nxt === '\\') out += nxt;
      else if (kind === 'swift' && nxt === '(') {
        out += '\\(';
        i += 2;
        let depth = 1;
        while (i < str.length && depth > 0) {
          if (str[i] === '(') depth++;
          else if (str[i] === ')') depth--;
          out += str[i++];
        }
        i--;
        continue;
      } else out += nxt;
      i++;
    } else {
      out += str[i];
    }
  }
  return out;
}

function readStringExpr(src, pos, kind) {
  let i = pos;
  const parts = [];
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++;
    let isVerbatim = false;
    if (kind === 'cs' && src[i] === '@' && src[i + 1] === '"') {
      isVerbatim = true;
      i++;
    }
    if (src[i] !== '"') return null;
    i++;
    let raw = '';
    if (isVerbatim) {
      while (i < src.length) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            raw += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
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
        } else if (src[i] === '"') {
          i++;
          break;
        } else {
          raw += src[i++];
        }
      }
      parts.push(unescapeQuoted(raw, kind));
    }
    let j = i;
    while (j < src.length && /\s/.test(src[j])) j++;
    if (src[j] === '+') {
      i = j + 1;
      continue;
    }
    return { value: parts.join(''), next: i };
  }
  return null;
}

function readBalancedArgs(src, openParenIdx, kind) {
  let i = openParenIdx;
  let depth = 1;
  let quote = '';
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === quote) quote = '';
    } else if (ch === '"') {
      if (kind === 'cs' && i > 0 && src[i - 1] === '@') {
        i++;
        while (i < src.length) {
          if (src[i] === '"') {
            if (src[i + 1] === '"') { i += 2; continue; }
            break;
          }
          i++;
        }
      } else {
        quote = '"';
      }
    } else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    i++;
  }
  return src.slice(openParenIdx, i - 1);
}

function parseInstallerCalls(root, relFile, fnNames, kind) {
  const src = fs.readFileSync(path.join(root, relFile), 'utf8');
  const re = new RegExp(`\\b(${fnNames.join('|')})\\s*\\(`, 'g');
  const out = [];
  for (let m; (m = re.exec(src));) {
    const line = src.slice(0, m.index).split(/\r?\n/).length;
    const body = readBalancedArgs(src, re.lastIndex, kind);
    const trimmed = body.trim();
    const firstLit = readStringExpr(body, 0, kind);
    if (firstLit) {
      let j = firstLit.next;
      while (j < body.length && /\s/.test(body[j])) j++;
      if (body[j] === ',') {
        const secondLit = readStringExpr(body, j + 1, kind);
        if (secondLit) {
          out.push({ fn: m[1], line, def: `${relFile}:${line}`, zh: firstLit.value, en: secondLit.value });
          continue;
        }
      }
    }
    // Handle ternary pairs like: cond ? "zhA" : "zhB", cond ? "enA" : "enB"
    const ternRe = /^([^?]+)\?\s*("(?:\\.|[^"\\])*")\s*:\s*("(?:\\.|[^"\\])*")\s*,\s*[^?]+\?\s*("(?:\\.|[^"\\])*")\s*:\s*("(?:\\.|[^"\\])*")/s;
    const tm = trimmed.match(ternRe);
    if (tm) {
      out.push({
        fn: m[1],
        line,
        def: `${relFile}:${line}`,
        suffix: 'a',
        zh: unescapeQuoted(tm[2].slice(1, -1), kind),
        en: unescapeQuoted(tm[4].slice(1, -1), kind),
      });
      out.push({
        fn: m[1],
        line,
        def: `${relFile}:${line}`,
        suffix: 'b',
        zh: unescapeQuoted(tm[3].slice(1, -1), kind),
        en: unescapeQuoted(tm[5].slice(1, -1), kind),
      });
      continue;
    }
    throw new Error(`Unable to parse ${m[1]} call at ${relFile}:${line}`);
  }
  return out;
}

function findEnclosingCallers(ctx, relFile, lineNum) {
  const lines = ctx.fileLines(relFile);
  for (let l = lineNum - 1; l >= Math.max(0, lineNum - 45); l--) {
    const m = lines[l].match(/(?:static|public|private|internal|func)\s+(?:static\s+)?(?:func\s+)?(?:\w+\s+)?([A-Za-z_]\w*)\s*\(/);
    if (m) {
      const fn = m[1];
      if (!/^(?:if|for|while|switch|catch|using|lock)$/.test(fn)) {
        const callers = ctx.findUsesInFiles(fn, [relFile], `${relFile}:${l + 1}`).filter((u) => !u.startsWith(`${relFile}:${l + 1}`));
        return callers.slice(0, 5);
      }
    }
  }
  return [];
}

export function extractCliDaemon(ctx) {
  const out = {};
  const addObjDict = (prefix, file, exportName, scopeFiles, varHints) => {
    const mod = ctx.requireCjs(file);
    const dict = exportName ? mod[exportName] : mod;
    const src = ctx.read(file);
    const blockStart = exportName ? Math.max(1, ctx.findLine(src, exportName)) : 1;
    const enStart = ctx.findLine(src, 'en:', blockStart);
    for (const [k, enVal] of Object.entries(dict.en || {})) {
      const zhVal = dict['zh-CN']?.[k] ?? '';
      const defLine = ctx.findLine(src, `${k}:`, enStart) || ctx.findLine(src, `${k}:`, blockStart) || enStart;
      const uses = ctx.findPropOrCallUses(k, scopeFiles, varHints, `${file}:${defLine}`);
      out[`${prefix}:${k}`] = { en: enVal, zhCN: zhVal, def: `${file}:${defLine}`, uses };
    }
  };

  addObjDict('summary', 'src/utils/install-summary-i18n.cjs', 'INSTALL_SUMMARY_I18N', ['src/utils/install-summary-i18n.cjs', 'tools/install-plugin.cjs'], ['d', 'INSTALL_SUMMARY_I18N']);
  addObjDict('translator-msg', 'src/utils/service-messages-core.cjs', 'TRANSLATOR_MESSAGES', ['vendor/thought-translator/translator-service.mjs', 'src/utils/service-messages-core.cjs'], ['getTranslatorMessage', 'tMsg']);
  addObjDict('sidebar-msg', 'src/utils/service-messages-core.cjs', 'SIDEBAR_MESSAGES', ['vendor/sidebar-studio/sidebar-service.mjs', 'src/utils/service-messages-core.cjs'], ['getSidebarMessage', 'sbMsg']);
  addObjDict('archive-cli', 'src/utils/service-messages-archive-cli.cjs', 'ARCHIVE_CLI_MESSAGES', ['sidecars/daemon/conversation-archive.mjs', 'src/daemon/storage-guard-actions.mjs', 'src/utils/service-messages-archive-cli.cjs'], ['sMsg', 'getStorageMessage']);

  // service-messages-storage.cjs: STORAGE_CORE_MESSAGES (22 unique keys; STORAGE_MESSAGES merges ARCHIVE_CLI_MESSAGES)
  const storSrc = ctx.read('src/utils/service-messages-storage.cjs');
  const storMod = ctx.requireCjs('src/utils/service-messages-storage.cjs');
  const cliMod = ctx.requireCjs('src/utils/service-messages-archive-cli.cjs');
  const cliKeys = new Set(Object.keys(cliMod.ARCHIVE_CLI_MESSAGES.en || {}));
  const storEnStart = ctx.findLine(storSrc, 'en:', ctx.findLine(storSrc, 'STORAGE_CORE_MESSAGES'));
  for (const [k, enVal] of Object.entries(storMod.STORAGE_MESSAGES.en || {})) {
    if (cliKeys.has(k)) continue;
    const defLine = ctx.findLine(storSrc, `${k}:`, storEnStart) || storEnStart;
    out[`storage-msg:${k}`] = {
      en: enVal,
      zhCN: storMod.STORAGE_MESSAGES['zh-CN']?.[k] ?? '',
      def: `src/utils/service-messages-storage.cjs:${defLine}`,
      uses: ctx.findPropOrCallUses(k, ['src/', 'sidecars/'], ['getStorageMessage', 'sMsg'], `src/utils/service-messages-storage.cjs:${defLine}`),
    };
  }

  // locale-dialog.cjs (4 keys)
  const ldFile = 'src/platform/locale-dialog.cjs';
  const ldMod = ctx.requireCjs(ldFile).createLocaleDialog();
  const ldSrc = ctx.read(ldFile);
  const ldEn = ldMod.buildRelaunchDialogCopy('en');
  const ldZh = ldMod.buildRelaunchDialogCopy('zh-CN');
  const ldBase = ctx.findLine(ldSrc, 'function buildRelaunchDialogCopy');
  const ldEnStart = ctx.findLine(ldSrc, 'return {', ctx.findLine(ldSrc, 'if (isZh)', ldBase) + 1);
  const ldUses = ctx.findUsesInFiles('promptUserForHostRelaunch', ['src/', 'tools/'], `${ldFile}:${ldBase}`);
  for (const k of ['title', 'body', 'laterBtn', 'relaunchBtn']) {
    const dl = ctx.findLine(ldSrc, `${k}:`, ldEnStart) || ldEnStart;
    out[`locale-dialog:${k}`] = { en: ldEn[k], zhCN: ldZh[k], def: `${ldFile}:${dl}`, uses: ldUses.length ? ldUses : [`${ldFile}:139`] };
  }

  // storage-guard-coordinator.mjs closeLabels (1 key)
  const sgFile = 'src/daemon/storage-guard-coordinator.mjs';
  out['storage-guard:closeLabel'] = {
    en: 'Close',
    zhCN: '关闭',
    def: `${sgFile}:364`,
    uses: [`${sgFile}:379`],
  };

  // sidecars/daemon/conversation-archive.mjs STORAGE_WB_I18N (19 keys)
  const caFile = 'sidecars/daemon/conversation-archive.mjs';
  const caSrc = ctx.read(caFile);
  const wbMatch = caSrc.match(/const STORAGE_WB_I18N = \{([\s\S]*?)\n\};/);
  if (wbMatch) {
    const wbObj = Function(`return {${wbMatch[1]}}`)();
    const wbLine = ctx.findLine(caSrc, 'const STORAGE_WB_I18N = {');
    const enLine = ctx.findLine(caSrc, 'en:', wbLine);
    for (const [k, enVal] of Object.entries(wbObj.en || {})) {
      const uses = ctx.findPropOrCallUses(k, [caFile], ['L', 'labels'], `${caFile}:${enLine}`);
      out[`archive-wb:${k}`] = { en: enVal, zhCN: wbObj['zh-CN']?.[k] ?? '', def: `${caFile}:${enLine}`, uses };
    }
  }

  // tools/install-plugin.cjs launcher 4 + CLI_USAGE 2
  const ipFile = 'tools/install-plugin.cjs';
  const ipSrc = ctx.read(ipFile);
  const ipLines = ctx.fileLines(ipFile);
  out['launcher:notFound'] = {
    en: 'Antigravity.app was not found in /Applications or ~/Applications.',
    zhCN: '未在 /Applications 或 ~/Applications 中找到 Antigravity.app。',
    def: `${ipFile}:657`,
    uses: [`${ipFile}:654`, `${ipFile}:660`],
  };
  out['launcher:promptBtn'] = {
    en: 'Relaunch with Prism',
    zhCN: '立即重启并开启',
    def: `${ipFile}:754`,
    uses: [`${ipFile}:748`, `${ipFile}:760`],
  };
  out['launcher:keepBtn'] = {
    en: 'Keep Running',
    zhCN: '保持现状',
    def: `${ipFile}:755`,
    uses: [`${ipFile}:749`, `${ipFile}:760`],
  };
  out['launcher:promptMsg'] = {
    en: 'Antigravity is currently running without --remote-debugging-port=0.\n\nGracefully relaunch Antigravity now to enable Obsidian Prism?',
    zhCN: '检测到 Antigravity 当前正在运行，但未开启光学桥接端口（--remote-debugging-port=0）。\n\n是否温和重启 Antigravity 以激活 Obsidian Prism？',
    def: `${ipFile}:757`,
    uses: [`${ipFile}:751`, `${ipFile}:760`],
  };
  const usageM = ipSrc.match(/const CLI_USAGE =\s*([\s\S]*?);/);
  if (usageM) {
    out['install-cli:usage'] = {
      en: Function(`return ${usageM[1]}`)(),
      zhCN: '',
      def: `${ipFile}:1840`,
      uses: [`${ipFile}:1847`, `${ipFile}:1851`],
    };
  }
  out['install-cli:unknownArgs'] = {
    en: 'Unknown or incomplete argument(s): ${cli.unknownArgs.join(" ")}',
    zhCN: '',
    def: `${ipFile}:1851`,
    uses: [`${ipFile}:1851`],
  };
  void ipLines;

  // inject.js (20) & remove.js (10) hardcoded zh-CN CLI strings
  for (const [file, pfx] of [['inject.js', 'inject-cli'], ['remove.js', 'remove-cli']]) {
    const lines = ctx.fileLines(file);
    let idx = 0;
    lines.forEach((rawLine, i) => {
      const t = rawLine.trim();
      if (t.startsWith('//') || !/[\u4e00-\u9fff]/.test(t)) return;
      idx++;
      const strM = t.match(/(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/);
      const zhVal = strM ? strM[1].slice(1, -1) : t;
      out[`${pfx}:L${i + 1}`] = {
        en: '',
        zhCN: zhVal,
        def: `${file}:${i + 1}`,
        uses: [`${file}:${i + 1}`],
      };
    });
    if (!idx) throw new Error(`Expected CLI strings in ${file}`);
  }

  return out;
}

export function extractInstallerCs(ctx) {
  const out = {};
  const specs = [
    ['cdp', 'installer/common/CdpClient.cs', ['InstallerI18n\\.Tr', 'InstallerI18n\\.TrFormat']],
    ['setup', 'installer/setup/Program.cs', ['InstallerI18n\\.Tr', 'InstallerI18n\\.TrFormat']],
    ['watcher', 'installer/watcher/Program.cs', ['InstallerI18n\\.Tr', 'InstallerI18n\\.TrFormat']],
  ];
  for (const [modName, file, fns] of specs) {
    const calls = parseInstallerCalls(ctx.root, file, fns, 'cs');
    for (const c of calls) {
      const id = `cs:${modName}:L${c.line}${c.suffix ? `:${c.suffix}` : ''}`;
      const callers = findEnclosingCallers(ctx, file, c.line);
      out[id] = {
        en: c.en,
        zhCN: c.zh,
        def: c.def,
        uses: [c.def, ...callers].slice(0, 6),
      };
    }
  }
  const fpFile = 'installer/watcher/FilePicker.cs';
  out['cs:filepicker:filter'] = {
    en: 'Wallpapers (*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.mp4;*.webm)|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.mp4;*.webm|Images (*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif)|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif|Videos (*.mp4;*.webm)|*.mp4;*.webm',
    zhCN: '',
    def: `${fpFile}:15`,
    uses: [`${fpFile}:141`],
  };
  out['cs:filepicker:title'] = {
    en: 'Select Wallpaper (Image / Video)',
    zhCN: '',
    def: `${fpFile}:140`,
    uses: [`${fpFile}:140`, 'vendor/wallpaper/wallpaper-service.mjs:1341'],
  };
  out['cs:filepicker:errFallback'] = {
    en: 'picker failed',
    zhCN: '',
    def: `${fpFile}:67`,
    uses: [`${fpFile}:67`],
  };
  return out;
}

export function extractInstallerSwift(ctx) {
  const out = {};
  const specs = [
    ['cdp', 'installer/macos/Common/CdpClient.swift'],
    ['guard', 'installer/macos/Common/LaunchGuard.swift'],
    ['setup', 'installer/macos/Setup/main.swift'],
    ['watcher', 'installer/macos/Watcher/main.swift'],
  ];
  for (const [modName, file] of specs) {
    const calls = parseInstallerCalls(ctx.root, file, ['InstallerI18n\\.tr'], 'swift');
    for (const c of calls) {
      const id = `swift:${modName}:L${c.line}`;
      const callers = findEnclosingCallers(ctx, file, c.line);
      const extraUses = file.endsWith('Setup/main.swift') && c.line === 977 ? [`${file}:1007`] : [];
      out[id] = {
        en: c.en,
        zhCN: c.zh,
        def: c.def,
        uses: [c.def, ...extraUses, ...callers].slice(0, 6),
      };
    }
  }
  const msFile = 'installer/macos/Setup/main.swift';
  out['swift:launcher:promptBtn'] = {
    en: 'Relaunch with Prism',
    zhCN: '立即重启并开启',
    def: `${msFile}:1102`,
    uses: [`${msFile}:1096`, `${msFile}:1108`],
  };
  out['swift:launcher:keepBtn'] = {
    en: 'Keep Running',
    zhCN: '保持现状',
    def: `${msFile}:1103`,
    uses: [`${msFile}:1097`, `${msFile}:1108`],
  };
  out['swift:launcher:promptMsg'] = {
    en: 'Antigravity is currently running without --remote-debugging-port=0.\n\nGracefully relaunch Antigravity now to enable Obsidian Prism?',
    zhCN: '检测到 Antigravity 当前正在运行，但未开启光学桥接端口（--remote-debugging-port=0）。\n\n是否温和重启 Antigravity 以激活 Obsidian Prism？',
    def: `${msFile}:1105`,
    uses: [`${msFile}:1099`, `${msFile}:1108`],
  };
  return out;
}
