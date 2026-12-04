import fs from 'node:fs';
import path from 'node:path';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function validatePattern(regex, replacement, flags, label) {
  let re;
  try {
    re = new RegExp(regex, flags || '');
  } catch (err) {
    throw new Error(`Invalid regex in ${label}: ${regex} (${err.message})`);
  }
  const groupCount = new RegExp(`${regex}|`).exec('').length - 1;
  const refs = [...String(replacement).matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
  for (const r of refs) {
    if (r > groupCount) {
      throw new Error(`Backref $${r} exceeds ${groupCount} groups in ${label}: ${regex} -> ${replacement}`);
    }
  }
  return re;
}

function patchOnce(src, before, after, label) {
  if (src.includes(after)) return src;
  if (!src.includes(before)) {
    throw new Error(`Anchor not found in ${label}: ${before.slice(0, 100)}`);
  }
  return src.replace(before, after);
}

function applyHostDicts(rootDir, getVi, writeUtf8Lf) {
  const swZhPath = path.join(rootDir, 'vendor', 'host-i18n', 'swarm-zh-CN.json');
  const swZh = JSON.parse(fs.readFileSync(swZhPath, 'utf8'));
  const swExact = {};
  for (const k of Object.keys(swZh.exact || {})) {
    swExact[k] = getVi(`swarm-exact:${k}`);
  }
  const swPatterns = (swZh.patterns || []).map((p, idx) => {
    const id = `swarm-pattern:${String(idx + 1).padStart(4, '0')}`;
    const replacement = getVi(id);
    validatePattern(p.regex, replacement, p.flags, id);
    return p.flags ? { regex: p.regex, flags: p.flags, replacement } : { regex: p.regex, replacement };
  });
  const swOptions = (swZh.optionPatterns || []).map((p, idx) => {
    const id = `swarm-option:${String(idx + 1).padStart(4, '0')}`;
    const replacement = getVi(id);
    validatePattern(p.regex, replacement, p.flags, id);
    return p.flags ? { regex: p.regex, flags: p.flags, replacement } : { regex: p.regex, replacement };
  });
  const swProtected = {};
  for (const k of Object.keys(swZh.protectedUiKeys || {})) {
    swProtected[k] = getVi(`protected:${k}`);
  }
  const swVi = {
    version: swZh.version,
    locale: 'vi',
    exact: swExact,
    patterns: swPatterns,
    optionPatterns: swOptions,
    protectedUiKeys: swProtected,
  };
  writeUtf8Lf(path.join(rootDir, 'vendor', 'host-i18n', 'swarm-vi.json'), `${JSON.stringify(swVi, null, 2)}\n`);

  const zhPath = path.join(rootDir, 'vendor', 'host-i18n', 'zh-CN.json');
  const zh = JSON.parse(fs.readFileSync(zhPath, 'utf8'));
  const exact = {};
  for (const k of Object.keys(zh.exact || {})) {
    exact[k] = getVi(`exact:${k}`);
  }
  const patterns = [];
  (zh.patterns || []).forEach((p, idx) => {
    const num = idx + 1;
    const id = `pattern:${String(num).padStart(4, '0')}`;
    const replacement = getVi(id);
    if (num >= 33 && num <= 44) {
      const mName = MONTHS[num - 33];
      const viMonthRe = `(?<=\\b\\d{1,2}\\s+)${mName}\\b`;
      validatePattern(viMonthRe, replacement, p.flags, id);
      patterns.push(p.flags ? { regex: viMonthRe, flags: p.flags, replacement } : { regex: viMonthRe, replacement });
      return;
    }
    if (num === 99) {
      const scRe = '^(?:Shortcuts|快捷键)\\s+for quick navigation and control\\.?$';
      validatePattern(scRe, replacement, p.flags, id);
      patterns.push(p.flags ? { regex: scRe, flags: p.flags, replacement } : { regex: scRe, replacement });
      return;
    }
    if (num === 100) {
      const tailRe = '^for quick navigation and control\\.?$';
      validatePattern(tailRe, replacement, p.flags, id);
      patterns.push(p.flags ? { regex: tailRe, flags: p.flags, replacement } : { regex: tailRe, replacement });
      return;
    }
    validatePattern(p.regex, replacement, p.flags, id);
    patterns.push(p.flags ? { regex: p.regex, flags: p.flags, replacement } : { regex: p.regex, replacement });
  });
  const viDict = { locale: 'vi', exact, patterns };
  writeUtf8Lf(path.join(rootDir, 'vendor', 'host-i18n', 'vi.json'), `${JSON.stringify(viDict, null, 2)}\n`);
  return { swarmEntries: Object.keys(swExact).length, hostExact: Object.keys(exact).length, hostPatterns: patterns.length };
}

function patchHostRuntime(rootDir, getVi, writeUtf8Lf) {
  const planAlertVi = getVi('cross-node:planAlertType');
  const alsoLeadVi = getVi('cross-node:alsoIncludesLead');
  const alsoTailVi = getVi('cross-node:alsoIncludesTail');

  const rtPath = path.join(rootDir, 'vendor', 'host-i18n', 'host-i18n-runtime.js');
  let rt = fs.readFileSync(rtPath, 'utf8');

  const viVerbs = [
    'Đã đọc', 'Đã chỉnh sửa', 'Đã sửa', 'Đã phân tích', 'Đang phân tích', 'Đã tìm kiếm', 'Đang tìm kiếm',
    'Đã chạy', 'Đang chạy', 'Đã xem', 'Đã khám phá', 'Đã tạo', 'Đang tạo', 'Đã cập nhật',
    'Đã xóa', 'Đã liệt kê', 'Đã kiểm tra', 'Đã đăng', 'Đã ngắt', 'Đã xử lý',
  ];
  const oldStepLine = "var STEP_VERB_SET = toLookupMap(['Read', 'Edited', 'Analyzed', 'Searched', 'Ran', 'Running', 'Viewed', 'Explored', 'Created', 'Updated', 'Deleted', 'Listed', 'Checked', 'Posted', 'Killed', '已读取', '已编辑', '已分析', '已搜索', '已运行', '正在运行', '已查看', '已探索', '已创建', '创建于', '已更新', '更新于', '已删除', '已列出', '已检查', '已发布', '已终止', 'Okundu', 'Düzenlendi', 'Analiz edildi', 'Arandı', 'Çalıştırıldı', 'Çalışıyor', 'Görüntülendi', 'Keşfedildi', 'Oluşturuldu', 'Güncellendi', 'Silindi', 'Listelendi', 'Kontrol edildi', 'Gönderildi', 'Sonlandırıldı', 'İncelendi']);";
  const newStepLine = oldStepLine.replace("]);", `, ${viVerbs.map((v) => `'${v}'`).join(', ')}]);`);
  rt = patchOnce(rt, oldStepLine, newStepLine, 'host-i18n-runtime STEP_VERB_SET');

  rt = patchOnce(
    rt,
    "var STEP_SAFE_SUFFIX_RE = /^(?:Task Log|任务日志|Görev günlüğü|finished|Finished)$|(?:^|\\s)finished$|(?:^|\\s|·\\s*)Exited\\s+with\\s+code\\s+-?\\d+$|:\\s*Notification\\s+timeout\\s+reached$|^Notification\\s+timeout\\s+reached$/;",
    "var STEP_SAFE_SUFFIX_RE = /^(?:Task Log|任务日志|Görev günlüğü|Log tác vụ|finished|Finished|đã hoàn tất)$|(?:^|\\s)(?:finished|đã hoàn tất)$|(?:^|\\s|·\\s*)Exited\\s+with\\s+code\\s+-?\\d+$|:\\s*Notification\\s+timeout\\s+reached$|^Notification\\s+timeout\\s+reached$/;",
    'host-i18n-runtime STEP_SAFE_SUFFIX_RE'
  );
  rt = patchOnce(
    rt,
    "if (len >= 9 && trimmed.slice(len - 8) === 'finished') {\n var prevCh = trimmed.charAt(len - 9);\n if (isStepWhitespaceChar(prevCh.charCodeAt(0)) || /\\s/.test(prevCh)) return true;\n }",
    "if (len >= 9 && trimmed.slice(len - 8) === 'finished') {\n var prevCh = trimmed.charAt(len - 9);\n if (isStepWhitespaceChar(prevCh.charCodeAt(0)) || /\\s/.test(prevCh)) return true;\n }\n if (len >= 13 && trimmed.slice(len - 11) === 'đã hoàn tất') {\n var prevChVi = trimmed.charAt(len - 12);\n if (isStepWhitespaceChar(prevChVi.charCodeAt(0)) || /\\s/.test(prevChVi)) return true;\n }",
    'host-i18n-runtime isStepPlainTextAllowed'
  );
  rt = patchOnce(
    rt,
    "return txt === 'Task Log' || txt === '任务日志' || txt === 'Görev günlüğü';",
    "return txt === 'Task Log' || txt === '任务日志' || txt === 'Görev günlüğü' || txt === 'Log tác vụ';",
    'host-i18n-runtime isAllowedStaticUriLabel'
  );
  rt = patchOnce(
    rt,
    "var engOpts = engineOptions || {};\n var direction = engOpts.direction === 'reverse' ? 'reverse' : 'forward';\n var data = dictData || {};",
    "var engOpts = engineOptions || {};\n var direction = engOpts.direction === 'reverse' ? 'reverse' : 'forward';\n var data = dictData || {};\n var engLocale = engOpts.locale || data.locale || '';",
    'host-i18n-runtime engLocale'
  );
  rt = patchOnce(
    rt,
    "function translateSingleUnit(rawStr) {\n if (!rawStr || typeof rawStr !== 'string' || rawStr.length > 512) return null;",
    "var maxFwdUnitLen = engLocale === 'vi' ? 2048 : 512;\n function translateSingleUnit(rawStr) {\n if (!rawStr || typeof rawStr !== 'string' || rawStr.length > maxFwdUnitLen) return null;",
    'host-i18n-runtime maxFwdUnitLen'
  );
  rt = patchOnce(
    rt,
    "if (pm && pm[1].trim() in exactLookup) return cacheAndReturn(normalized, exactLookup[pm[1].trim()] + (pm[2] === ':' ? '：' : pm[2]));",
    "if (pm && pm[1].trim() in exactLookup) return cacheAndReturn(normalized, exactLookup[pm[1].trim()] + (pm[2] === ':' && engLocale !== 'vi' && engLocale !== 'tr' ? '：' : pm[2]));",
    'host-i18n-runtime colon punctuation'
  );
  rt = patchOnce(
    rt,
    "if (!tp || /^[.!?。！？\\s]+$/.test(part)) { tps.push(part.replace(/\\.\\s*/g, '。 ')); continue; }",
    "if (!tp || /^[.!?。！？\\s]+$/.test(part)) { tps.push(engLocale === 'vi' || engLocale === 'tr' ? part : part.replace(/\\.\\s*/g, '。 ')); continue; }",
    'host-i18n-runtime multi-sentence sep'
  );
  rt = patchOnce(
    rt,
    "if (pMatch && pMatch[1].trim() in exactLookup) tr = exactLookup[pMatch[1].trim()] + (pMatch[2] === ':' ? '：' : pMatch[2]);\n }\n if (tr) { anyT = true; tps.push(tr); } else { allT = false; break; }\n }\n if (anyT && allT) return cacheAndReturn(normalized, tps.join('').replace(/([。！？])[。！？.]*\\s*/g, '$1 ').trim());",
    "if (pMatch && pMatch[1].trim() in exactLookup) tr = exactLookup[pMatch[1].trim()] + (pMatch[2] === ':' && engLocale !== 'vi' && engLocale !== 'tr' ? '：' : pMatch[2]);\n }\n if (tr) { anyT = true; tps.push(tr); } else { allT = false; break; }\n }\n if (anyT && allT) return cacheAndReturn(normalized, (engLocale === 'vi' || engLocale === 'tr' ? tps.join('').replace(/([.!?])[.!?]+(\\s*)/g, '$1$2') : tps.join('').replace(/([。！？])[。！？.]*\\s*/g, '$1 ')).trim());",
    'host-i18n-runtime multi-sentence join'
  );
  rt = patchOnce(
    rt,
    "function translateForwardText(rawStr) {\n if (!rawStr || typeof rawStr !== 'string' || rawStr.length > 512) return null;",
    "function translateForwardText(rawStr) {\n if (!rawStr || typeof rawStr !== 'string' || rawStr.length > maxFwdUnitLen) return null;",
    'host-i18n-runtime translateForwardText cap'
  );
  rt = patchOnce(
    rt,
    "var locale = opts.locale === 'tr' ? 'tr' : 'zh-CN';",
    "var locale = opts.locale === 'tr' ? 'tr' : opts.locale === 'vi' ? 'vi' : 'zh-CN';",
    'host-i18n-runtime mountHostI18n locale'
  );
  rt = patchOnce(
    rt,
    "if (!forwardEngine) forwardEngine = createHostI18nEngine(internalDictSeed, { direction: 'forward', root: win });",
    "if (!forwardEngine) forwardEngine = createHostI18nEngine(internalDictSeed, { direction: 'forward', locale: locale, root: win });",
    'host-i18n-runtime forwardEngine locale'
  );
  rt = patchOnce(
    rt,
    "if (trimmed === '.' && node.previousSibling && ZH_CHAR_RE.test(node.previousSibling.textContent || '')) { applyTextWrite(node, original, original.replace('.', '。')); return; }",
    "if (trimmed === '.' && state.locale === 'zh-CN' && node.previousSibling && ZH_CHAR_RE.test(node.previousSibling.textContent || '')) { applyTextWrite(node, original, original.replace('.', '。')); return; }",
    'host-i18n-runtime dot zh-CN guard'
  );
  rt = patchOnce(
    rt,
    "if (/[a-zA-Z0-9]$/.test(prevText) && /^[\\u4e00-\\u9fa5]/.test(translated)) leadingSpace = ' ';",
    "if (/[a-zA-Z0-9]$/.test(prevText) && (/^[\\u4e00-\\u9fa5]/.test(translated) || (state.locale === 'vi' && /^[a-zA-Z\\u00C0-\\u024F\\u1E00-\\u1EFF]/.test(translated)))) leadingSpace = ' ';",
    'host-i18n-runtime vi leadingSpace'
  );
  rt = patchOnce(
    rt,
    "var typeRep = state.locale === 'tr' ? 'Yazın' : state.locale === 'zh-CN' ? '输入' : '';",
    `var typeRep = state.locale === 'tr' ? 'Yazın' : state.locale === 'vi' ? ${JSON.stringify(planAlertVi)} : state.locale === 'zh-CN' ? '输入' : '';`,
    'host-i18n-runtime planAlertType'
  );
  rt = patchOnce(
    rt,
    "var fwdSw = state.locale !== 'tr' && state.locale === 'zh-CN' && !isScopedChrome ? matchSandwich(el.firstChild, function (t) { return t === 'Also includes'; }, function (t) { return t === 'when working in this project.'; }) : null;\n if (fwdSw) {\n applyTextWrite(fwdSw.lead, fwdSw.lead.nodeValue, '在此项目中工作时，也包含');\n for (var bw = fwdSw.lead.nextSibling; bw && bw !== fwdSw.tail; bw = bw.nextSibling) {\n if (bw.nodeType === 3 && !(bw.nodeValue || '').trim()) applyTextWrite(bw, bw.nodeValue, '');\n }\n applyTextWrite(fwdSw.tail, fwdSw.tail.nodeValue, '。');\n }",
    `var fwdSw = state.locale === 'zh-CN' && !isScopedChrome ? matchSandwich(el.firstChild, function (t) { return t === 'Also includes'; }, function (t) { return t === 'when working in this project.'; }) : null;\n if (fwdSw) {\n applyTextWrite(fwdSw.lead, fwdSw.lead.nodeValue, '在此项目中工作时，也包含');\n for (var bw = fwdSw.lead.nextSibling; bw && bw !== fwdSw.tail; bw = bw.nextSibling) {\n if (bw.nodeType === 3 && !(bw.nodeValue || '').trim()) applyTextWrite(bw, bw.nodeValue, '');\n }\n applyTextWrite(fwdSw.tail, fwdSw.tail.nodeValue, '。');\n }\n if (state.locale === 'vi' && !isScopedChrome) {\n var fwdSwVi = matchSandwich(el.firstChild, function (t) { return t === 'Also includes'; }, function (t) { return t === 'when working in this project.'; });\n if (fwdSwVi) {\n var lEdgeVi = sliceEdgeWhitespace(fwdSwVi.lead.nodeValue), tEdgeVi = sliceEdgeWhitespace(fwdSwVi.tail.nodeValue);\n applyTextWrite(fwdSwVi.lead, fwdSwVi.lead.nodeValue, lEdgeVi.leading + ${JSON.stringify(alsoLeadVi)} + lEdgeVi.trailing);\n applyTextWrite(fwdSwVi.tail, fwdSwVi.tail.nodeValue, tEdgeVi.leading + ${JSON.stringify(alsoTailVi)} + tEdgeVi.trailing);\n }\n }`,
    'host-i18n-runtime alsoIncludes vi'
  );
  writeUtf8Lf(rtPath, rt);

  const swRtPath = path.join(rootDir, 'vendor', 'host-i18n', 'swarm-i18n-runtime.js');
  let swRt = fs.readFileSync(swRtPath, 'utf8');
  swRt = patchOnce(
    swRt,
    '  var RE_RMETA_EN = /^(\\d+) of (\\d+) tasks done$/;\n  var RE_RMETA_ZH = /^(\\d+) \\/ (\\d+) 项任务已完成$/;',
    '  var RE_RMETA_EN = /^(\\d+) of (\\d+) tasks done$/;\n  var RE_RMETA_ZH = /^(\\d+) \\/ (\\d+) 项任务已完成$/;\n  var RE_RMETA_VI = /^(\\d+) \\/ (\\d+) tác vụ đã xong$/;',
    'swarm-i18n-runtime RE_RMETA_VI decl'
  );
  swRt = patchOnce(
    swRt,
    "      } else if (rec.isRmeta && typeof node.nodeValue === 'string' && RE_RMETA_ZH.test(node.nodeValue) && RE_RMETA_EN.test(rec.orig)) {\n       // 兼容 hive.js:742 对 .o2-rmeta 执行过 .replace(/^\\d+/, f.done) 原位更新\n       node.nodeValue = node.nodeValue.replace(RE_RMETA_ZH, '$1 of $2 tasks done');\n  }",
    "      } else if (rec.isRmeta && typeof node.nodeValue === 'string' && RE_RMETA_ZH.test(node.nodeValue) && RE_RMETA_EN.test(rec.orig)) {\n       // 兼容 hive.js:742 对 .o2-rmeta 执行过 .replace(/^\\d+/, f.done) 原位更新\n       node.nodeValue = node.nodeValue.replace(RE_RMETA_ZH, '$1 of $2 tasks done');\n  } else if (rec.isRmeta && typeof node.nodeValue === 'string' && RE_RMETA_VI.test(node.nodeValue) && RE_RMETA_EN.test(rec.orig)) {\n       node.nodeValue = node.nodeValue.replace(RE_RMETA_VI, '$1 of $2 tasks done');\n  }",
    'swarm-i18n-runtime RE_RMETA_VI restore'
  );
  writeUtf8Lf(swRtPath, swRt);

  const revPath = path.join(rootDir, 'vendor', 'host-i18n', 'reverse-patterns.js');
  let rev = fs.readFileSync(revPath, 'utf8');
  const viExactEntries = [
    "'Mới': 1", "'Sắp ngừng hỗ trợ': 1", "'Thông báo': 1",
    "'Xem mức sử dụng': 1", "'Xem sử dụng': 1", "'Xem mức sử dụng model': 1", "'Xem chi tiết sử dụng': 1",
    "'Mức sử dụng': 1", "'Sử dụng & Hạn mức': 1", "'Các model Gemini': 1", "'Model Claude và GPT': 1",
    "'Giới hạn hằng tuần': 1", "'Giới hạn tuần': 1", "'Giới hạn 5 giờ': 1",
    "'Đang tải mức sử dụng token...': 1", "'Đặt lại sau < 1 phút': 1", "'Đặt lại sau < 1 phút.': 1",
    "'Chuyển các bước thường ngày sang bộ thực thi nhanh hơn. Cùng chất lượng, tốn ít token hơn.': 1",
    "'Chuyển các bước thường ngày sang bộ thực thi nhanh hơn. Cùng chất lượng, tốn ít token hơn': 1",
    "'Cho hầu hết tác vụ suy luận sâu và vấn đề phức tạp': 1",
    "'Cho hầu hết tác vụ suy luận sâu và vấn đề phức tạp.': 1",
    "'Cho những tác vụ khó nhất và dài hạn của bạn': 1",
    "'Cho những tác vụ khó nhất và dài hạn của bạn.': 1",
    "'Cho tốc độ và hiệu quả trong tác vụ thực thi': 1",
    "'Cho tốc độ và hiệu quả trong tác vụ thực thi.': 1",
  ].join(', ');
  rev = patchOnce(
    rev,
    "      'Yürütme görevlerinde hız ve verimlilik için.': 1,\n    },",
    `      'Yürütme görevlerinde hız ve verimlilik için.': 1,\n      ${viExactEntries},\n    },`,
    'reverse-patterns safeExact vi'
  );
  const viSafeReAlts =
    '|giới\\s{1,2}hạn\\s{1,2}(?:\\d{1,4}\\s{0,2}(?:giờ|ngày|phút|giây)|tốc\\s{1,2}độ\\s{1,2}\\d{1,4}\\s{0,2}(?:giờ|ngày|phút|giây)|5\\s{1,2}giờ|hằng\\s{1,2}tuần)' +
    '|còn\\s{1,2}\\d{1,3}(?:\\.\\d{1,2})?%' +
    '|đặt\\s{1,2}lại\\s{1,2}sau\\s{1,2}(?:<\\s{0,2}1\\s{1,2}phút|\\d{1,4}\\s{0,2}(?:ngày|giờ|phút|giây)|vài\\s{1,2}giây)|đặt\\s{1,2}lại\\s{1,2}lúc' +
    '|dùng\\s{1,2}[^\\r\\n]{1,80}?\\s{1,2}để\\s{1,2}có\\s{1,2}chất\\s{1,2}lượng\\s{1,2}tốt\\s{1,2}hơn' +
    '|sắp\\s{1,2}ngừng\\s{1,2}hỗ\\s{1,2}trợ|bị\\s{1,2}gỡ\\s{1,2}khỏi\\s{1,2}antigravity';
  rev = patchOnce(
    rev,
    "tarihinde\\s{1,2}(?:antigravity'den\\s{1,2})?kaldırılacak)/i,",
    `tarihinde\\s{1,2}(?:antigravity'den\\s{1,2})?kaldırılacak${viSafeReAlts})/i,`,
    'reverse-patterns safeRe vi'
  );
  writeUtf8Lf(revPath, rev);
}

export function applyViHost(ctx) {
  const { rootDir, getVi, writeUtf8Lf } = ctx;
  const counts = applyHostDicts(rootDir, getVi, writeUtf8Lf);
  patchHostRuntime(rootDir, getVi, writeUtf8Lf);
  return counts;
}
