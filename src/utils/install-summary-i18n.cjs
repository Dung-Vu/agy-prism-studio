// Bilingual (vi / en) self-check summary formatter for tools/install-plugin.cjs (L0 pure CJS; supports single-locale & legacy bilingual output)
'use strict';

const {
  resolveServiceLocale,
  detectSystemServiceLocale,
  formatTemplate,
} = require('./service-locale.cjs');

const INSTALL_SUMMARY_I18N = Object.freeze({
  en: {
    header: '================ AGY Prism Studio Self-Check Summary ================',
    prefix: '[EN] ',
    pluginDir: 'Plugin Dir: {dir}',
    statusLine: 'Daemon: {daemon} | Attached Windows: {attached} | ThoughtTranslator: {thought} | Wallpaper(Ch7): {wallpaper} | Watcher: {watcher}',
    daemonRunning: 'alive (PID {pid})',
    daemonStopped: 'stopped',
    ready: 'ready',
    missing: 'missing',
    watcherInstalled: 'installed',
    watcherNotInstalled: 'not-installed',
    shortcuts: 'Shortcuts --remote-debugging-port=0: patched {patched}, already ready {already}{skippedPart}.',
    skippedPart: ', skipped {count} due to permissions (system directory or security policy)',
    registryWarn: 'Note: Could not update ~/.gemini/config/config.json automatically (symlink or read-only). Ensure plugins["agy-prism-studio"].enabled is true.',
    shortcutsErr: 'Shortcut maintenance note (non-fatal): {error}',
    launcherMac: 'macOS lossless launcher ready: {path} (pin to Dock for 1-click launch without modifying Antigravity.app).',
    launcherErr: '{os} launcher note (non-fatal): {error}',
    thoughtOff: 'Note: Thought Translator is OFF by default (0 B injected). Enable Machine or AI streaming mode in Settings -> Appearance -> AGY Prism Studio.',
    thoughtOn: 'Thought Translator mode: {mode} (use the 1-click Diagnose bar in Settings if translation fails).',
    bareWarn: 'Action Required: Antigravity is currently running bare without --remote-debugging-port=0 (common after an in-app update). Close and relaunch Antigravity once via a patched shortcut or launcher to activate.',
    healthy: 'Status healthy. Run `node tools/install-plugin.cjs --status` anytime to verify.',
  },
  vi: {
    header: "================ Tóm tắt tự kiểm tra AGY Prism Studio ================",
    prefix: "[VI] ",
    pluginDir: "Thư mục plugin: {dir}",
    statusLine: "Daemon: {daemon} | Cửa sổ đã kết nối: {attached} | Dịch suy nghĩ: {thought} | Hình nền (Ch7): {wallpaper} | Watcher: {watcher}",
    daemonRunning: "đang chạy (PID {pid})",
    daemonStopped: "đã dừng",
    ready: "sẵn sàng",
    missing: "thiếu",
    watcherInstalled: "đã cài đặt",
    watcherNotInstalled: "chưa cài đặt",
    shortcuts: "Lối tắt --remote-debugging-port=0: đã vá {patched}, đã sẵn sàng {already}{skippedPart}.",
    skippedPart: ", đã bỏ qua {count} mục do thiếu quyền (thư mục hệ thống hoặc chính sách bảo mật)",
    registryWarn: "Lưu ý: Không thể tự động cập nhật ~/.gemini/config/config.json (symlink hoặc chỉ đọc). Hãy bảo đảm plugins[\"agy-prism-studio\"].enabled là true.",
    shortcutsErr: "Lưu ý bảo trì lối tắt (không nghiêm trọng): {error}",
    launcherMac: "Trình khởi chạy bảo toàn gốc macOS đã sẵn sàng: {path} (ghim vào Dock để mở bằng 1 nhấp mà không chỉnh sửa Antigravity.app).",
    launcherErr: "Lưu ý trình khởi chạy {os} (không nghiêm trọng): {error}",
    thoughtOff: "Lưu ý: Dịch suy nghĩ mặc định đang TẮT (nạp 0 B). Bật chế độ Dịch máy hoặc AI theo luồng tại Cài đặt -> Giao diện -> AGY Prism Studio.",
    thoughtOn: "Chế độ Dịch suy nghĩ: {mode} (dùng thanh Chẩn đoán 1 nhấp trong Cài đặt nếu dịch lỗi).",
    bareWarn: "Cần thao tác: Antigravity hiện đang chạy không kèm --remote-debugging-port=0 (thường gặp sau khi cập nhật trong ứng dụng). Hãy đóng và mở lại Antigravity một lần qua lối tắt đã vá hoặc trình khởi chạy để kích hoạt.",
    healthy: "Trạng thái ổn định. Có thể chạy `node tools/install-plugin.cjs --status` bất cứ lúc nào để kiểm tra.",
  },
});

function buildLocaleSummaryLines(lang, ctx, includePrefix) {
  const d = INSTALL_SUMMARY_I18N[lang] || INSTALL_SUMMARY_I18N.en;
  const p = includePrefix ? d.prefix : '';
  const daemonText = ctx.daemonAlive ? formatTemplate(d.daemonRunning, { pid: ctx.daemonPid }) : d.daemonStopped;
  const skippedPart = ctx.skippedCount > 0 ? formatTemplate(d.skippedPart, { count: ctx.skippedCount }) : '';
  const lines = [
    p + formatTemplate(d.pluginDir, { dir: ctx.targetDir }),
    p + formatTemplate(d.statusLine, {
      daemon: daemonText,
      attached: ctx.attachedCount,
      thought: ctx.hasThoughtTranslator ? d.ready : d.missing,
      wallpaper: ctx.hasWallpaperChannel ? d.ready : d.missing,
      watcher: ctx.watcherInstalled ? d.watcherInstalled : d.watcherNotInstalled,
    }),
    p + formatTemplate(d.shortcuts, {
      patched: ctx.patchedCount,
      already: ctx.alreadySetCount,
      skippedPart,
    }),
  ];
  if (ctx.registrySynced === false) {
    lines.push(p + d.registryWarn);
  }
  if (ctx.shortcutsError) {
    lines.push(p + formatTemplate(d.shortcutsErr, { error: ctx.shortcutsError }));
  }
  if (ctx.launcherCreated && ctx.launcherPath) {
    lines.push(p + formatTemplate(d.launcherMac, { path: ctx.launcherPath }));
  }
  if (ctx.launcherError) {
    lines.push(p + formatTemplate(d.launcherErr, { os: 'macOS', error: ctx.launcherError }));
  }
  lines.push(
    p + (ctx.thoughtMode === 'off' ? d.thoughtOff : formatTemplate(d.thoughtOn, { mode: ctx.thoughtMode }))
  );
  lines.push(p + (ctx.needsRelaunch ? d.bareWarn : d.healthy));
  return lines;
}

function formatInstallSelfCheckSummaryLocalized(res, opts = {}) {
  const sc = (res && res.selfCheck) || {};
  const ctx = {
    targetDir: res?.targetDir || opts?.defaultTargetDir || '',
    daemonAlive: Boolean(res?.daemon?.pidVerified || res?.daemon?.started),
    daemonPid: res?.daemon?.pid || '?',
    patchedCount: Array.isArray(res?.shortcuts?.patched) ? res.shortcuts.patched.length : 0,
    alreadySetCount: Array.isArray(res?.shortcuts?.alreadySet) ? res.shortcuts.alreadySet.length : 0,
    skippedCount: Array.isArray(res?.shortcuts?.skipped) ? res.shortcuts.skipped.length : 0,
    attachedCount: Array.isArray(res?.live?.attachedPages) ? res.live.attachedPages.length : 0,
    hasThoughtTranslator: Boolean(sc.hasThoughtTranslator),
    hasWallpaperChannel: Boolean(sc.hasWallpaperChannel),
    watcherInstalled: Boolean(sc.watcherInstalled),
    thoughtMode: sc.thoughtTranslateMode || 'off',
    launcherCreated: Boolean(res?.launcher?.created),
    launcherPath: res?.launcher?.appPath || null,
    launcherError: res?.launcher?.error || '',
    shortcutsError: res?.shortcuts?.error || '',
    registrySynced: res?.registrySynced,
    needsRelaunch: Boolean(sc.bareAntigravityRunning || sc.needsHostRelaunch),
  };

  const envObj = opts && opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const explicitLang =
    (typeof opts?.lang === 'string' && opts.lang.trim()) ||
    (typeof opts?.locale === 'string' && opts.locale.trim()) ||
    (typeof res?.lang === 'string' && res.lang.trim()) ||
    (typeof envObj?.AG_PRISM_LANG === 'string' && envObj.AG_PRISM_LANG.trim()) ||
    '';
  const hasExplicitEnv = Boolean(opts && opts.env && typeof opts.env === 'object');
  const shouldSingleLocale = Boolean(explicitLang || opts?.autoLocale || hasExplicitEnv);

  if (shouldSingleLocale) {
    const lang = explicitLang
      ? resolveServiceLocale({ lang: explicitLang, env: envObj, systemLocale: opts?.systemLocale }, 'en')
      : detectSystemServiceLocale({ env: envObj, systemLocale: opts?.systemLocale, fallback: 'en' });
    const d = INSTALL_SUMMARY_I18N[lang] || INSTALL_SUMMARY_I18N.en;
    return [
      '',
      d.header,
      ...buildLocaleSummaryLines(lang, ctx, false),
      '==================================================================================',
    ].join('\n');
  }

  // Zero-arg compatibility mode: output full Vietnamese and English self-check summaries together
  return [
    '',
    '================ Tóm tắt tự kiểm tra AGY Prism Studio / Self-Check Summary ================',
    ...buildLocaleSummaryLines('vi', ctx, true),
    ...buildLocaleSummaryLines('en', ctx, true),
    '==================================================================================',
  ].join('\n');
}

module.exports = {
  INSTALL_SUMMARY_I18N,
  formatInstallSelfCheckSummaryLocalized,
};
