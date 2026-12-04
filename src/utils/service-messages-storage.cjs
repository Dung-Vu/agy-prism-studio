// Storage guard, telemetry & offline lossless archive user-facing message catalog (L0 pure CJS, merged with CLI catalog, <= 40 KB)
'use strict';

const { SUPPORTED_SERVICE_LOCALES, createMessageResolver } = require('./service-locale.cjs');
const { ARCHIVE_CLI_MESSAGES } = require('./service-messages-archive-cli.cjs');

const STORAGE_CORE_MESSAGES = Object.freeze({
  en: {
    archiveInProgress: 'An archive or restore task is already in progress. Please do not trigger it again.',
    hostBusyArchive: 'AI generation or Swarm tasks are active. Please wait until idle before archiving and restarting.',
    hostBusyRestore: 'AI generation or Swarm tasks are active. Please wait until idle before restoring and restarting.',
    noArchiveBatch: 'No historical archive batches were found.',
    batchNotFound: 'Archive batch not found: {batchName}',
    actionFailed: 'Action failed',
    waitingMainWindow: 'Waiting for Antigravity main window connection',
    rendererTelemetryUnavailable: 'Antigravity renderer telemetry channel is temporarily unavailable',
    archiveLocked: 'Another archive/restore process is already running (lock file exists: {lockPath}). Remove the lock file manually if no process is active and retry.',
    noCatalogIndex: 'Conversation catalog index not found (cannot distinguish subagents from main chats). Run --prepare while Antigravity is running or click Generate Archive Script in Settings first.',
    lsRunningArchive: 'language_server is still running (or process state could not be verified). Quit Antigravity completely before running the archive script.',
    noArchivableItems: 'No eligible old subagents or expired conversations to archive.',
    rollbackFailed: 'Rollback failed for some conversation files. Check partialSplits in manifest.json to verify file locations.',
    abortedHostRestart: 'Detected Antigravity/language_server starting mid-archive and aborted remaining moves. Completed items can be restored via --restore latest.',
    lsRunningRestore: 'Antigravity/language_server is still running (or state could not be verified). Quit Antigravity completely before restoring.',
    manualQuitCdp: 'Unable to close Antigravity automatically via local CDP. Please quit Antigravity completely and retry.',
    manualQuitShort: 'Please quit Antigravity completely and retry.',
    manualQuitNoMove: 'Unable to close Antigravity automatically via local CDP. Please quit Antigravity completely and retry (no files were moved).',
    hostExitTimeout: 'Timed out waiting for Antigravity and language_server to exit. Aborted safely; no files were moved.',
    restartedDuringSettle: 'Detected Antigravity restarting during the settle wait. Aborted safely.',
    restartedDuringRecheck: 'Detected Antigravity restarting during the second safety check. Aborted safely.',
    watcherRequiredWin32Sidecar: 'Windows sidecar runs inside Antigravity\'s non-breakaway Job Object; install AGY Prism Studio Watcher or run the offline archive helper after quitting Antigravity.',
  },
  vi: {
    archiveInProgress: "Đã có tác vụ lưu trữ hoặc khôi phục đang chạy. Không kích hoạt lại.",
    hostBusyArchive: "AI đang tạo nội dung hoặc có tác vụ Swarm đang chạy. Chờ hệ thống rảnh rồi mới lưu trữ và khởi động lại.",
    hostBusyRestore: "AI đang tạo nội dung hoặc có tác vụ Swarm đang chạy. Chờ hệ thống rảnh rồi mới khôi phục và khởi động lại.",
    noArchiveBatch: "Không tìm thấy đợt lưu trữ trước đó nào.",
    batchNotFound: "Không tìm thấy đợt lưu trữ: {batchName}",
    actionFailed: "Thao tác thất bại",
    waitingMainWindow: "Đang chờ kết nối cửa sổ chính Antigravity",
    rendererTelemetryUnavailable: "Kênh telemetry trình kết xuất Antigravity tạm thời không khả dụng",
    archiveLocked: "Một tiến trình lưu trữ/khôi phục khác đang chạy (đã có tệp khóa: {lockPath}). Xóa tệp khóa thủ công nếu không có tiến trình nào đang hoạt động rồi thử lại.",
    noCatalogIndex: "Không tìm thấy chỉ mục phân loại hội thoại (không thể phân biệt subagent với hội thoại chính). Hãy chạy --prepare khi Antigravity đang chạy hoặc bấm Tạo script lưu trữ trong Cài đặt trước.",
    lsRunningArchive: "language_server vẫn đang chạy (hoặc không thể xác minh trạng thái tiến trình). Thoát hẳn Antigravity trước khi chạy script lưu trữ.",
    noArchivableItems: "Không có subagent cũ hoặc hội thoại hết hạn nào đủ điều kiện lưu trữ.",
    rollbackFailed: "Hoàn tác thất bại đối với một số tệp hội thoại. Kiểm tra partialSplits trong manifest.json để xác minh vị trí tệp.",
    abortedHostRestart: "Phát hiện Antigravity/language_server khởi động giữa lúc lưu trữ nên đã ngừng di chuyển phần còn lại. Các mục đã xong có thể khôi phục bằng --restore latest.",
    lsRunningRestore: "Antigravity/language_server vẫn đang chạy (hoặc không thể xác minh trạng thái). Thoát hẳn Antigravity trước khi khôi phục.",
    manualQuitCdp: "Không thể tự động đóng Antigravity qua CDP cục bộ. Hãy thoát hẳn Antigravity thủ công rồi thử lại.",
    manualQuitShort: "Hãy thoát hẳn Antigravity rồi thử lại.",
    manualQuitNoMove: "Không thể tự động đóng Antigravity qua CDP cục bộ. Hãy thoát hẳn Antigravity thủ công rồi thử lại (chưa có tệp nào bị di chuyển).",
    hostExitTimeout: "Hết thời gian chờ Antigravity và language_server thoát. Đã hủy bỏ an toàn; chưa có tệp nào bị di chuyển.",
    restartedDuringSettle: "Phát hiện Antigravity khởi động lại trong lúc chờ ổn định. Đã hủy bỏ an toàn.",
    restartedDuringRecheck: "Phát hiện Antigravity khởi động lại trong lần kiểm tra an toàn thứ hai. Đã hủy bỏ an toàn.",
    watcherRequiredWin32Sidecar: "Windows Sidecar chạy bên trong Job Object không thể tách rời của Antigravity; hãy cài đặt AGY Prism Studio Watcher hoặc chạy công cụ lưu trữ ngoại tuyến sau khi thoát Antigravity.",
  },
});

const STORAGE_MESSAGES = Object.freeze(
  Object.fromEntries(
    SUPPORTED_SERVICE_LOCALES.map((loc) => [
      loc,
      Object.freeze({ ...STORAGE_CORE_MESSAGES[loc], ...ARCHIVE_CLI_MESSAGES[loc] }),
    ])
  )
);

const getStorageMessage = createMessageResolver(STORAGE_MESSAGES);

function sanitizeBatchEchoText(text) {
  return String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[&|<>^%!"]/g, '');
}

module.exports = {
  STORAGE_MESSAGES,
  getStorageMessage,
  sanitizeBatchEchoText,
};
