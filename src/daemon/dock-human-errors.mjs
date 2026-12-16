// AGY Prism Studio -- Bilingual (vi + en) human-readable error catalog for Prism Dock RPCs (0 CJK)

const ACTION_IDS = Object.freeze({
  auth_invalid: 'review-key',
  rate_limited: 'retry',
  network_unreachable: 'retry',
  timeout: 'retry',
  invalid_url: 'review-url',
  ssrf_blocked: 'review-url',
  host_bridge_unavailable: 'open-native-settings',
  profile_not_found: 'choose-profile',
  config_write_failed: 'retry',
  bridge_offline: 'retry',
  unknown_error: 'retry',
  ai_reenter_key_for_new_url: 'review-key',
  open_archive_dir_failed: 'copy-archive-path',
  host_busy: 'retry',
  archive_busy: 'retry',
  watcher_required_win32_sidecar: 'retry',
  watcher_handoff_unclaimed: 'retry',
  archive_spawn_failed: 'retry',
});

const ERROR_CODES = Object.keys(ACTION_IDS);

const COPY = Object.freeze({
  en: Object.freeze([
    ['Credentials rejected.', 'The API key is invalid or lacks permission.', 'Check the API key and its permissions.'],
    ['Requests are limited.', 'The service reached its request or quota limit.', 'Wait a moment and retry.'],
    ['Cannot reach the service.', 'The connection failed or was interrupted.', 'Check your network connection and retry.'],
    ['Request timed out.', 'The service did not respond in time.', 'Wait a moment and retry.'],
    ['Invalid service URL.', 'The URL format or protocol is unsupported.', 'Review the service URL.'],
    ['Service URL blocked.', 'Network safety rules restrict this destination.', 'Use an allowed service URL.'],
    ['Cannot open host settings.', 'The host settings bridge is unavailable.', 'Open settings directly in Antigravity.'],
    ['AI profile missing.', 'It was removed or is unavailable.', 'Choose another AI profile.'],
    ['Settings could not be saved.', 'The settings file could not be written.', 'Check folder permissions and retry.'],
    ['Dock is offline.', 'The background service connection was lost.', 'Wait for the service and retry.'],
    ['Action failed.', 'The service returned an unexpected result.', 'Try again.'],
    ['API key re-entry required.', 'The endpoint origin changed, so the stored key will not be sent to the new address.', 'Re-enter the API key for this endpoint or clear it explicitly.'],
    ['Could not open archive folder.', 'The system file manager failed to launch for the archive directory.', 'Copy the archive path and open it manually.'],
    ['Antigravity is busy.', 'An active conversation or Swarm session is running.', 'Wait until idle and retry.'],
    ['Archive already running.', 'Another archive operation is currently in progress.', 'Wait for it to finish before retrying.'],
    ['Windows Watcher required.', 'Safe offline restart requires the Windows Watcher helper.', 'Run the Windows installer or watcher helper and retry.'],
    ['Watcher handoff not claimed.', 'The one-shot watcher did not confirm the archive handoff in time.', 'Retry once Antigravity is idle.'],
    ['Could not start archiver.', 'The offline archive process failed to launch.', 'Check logs and retry.'],
  ]),
  vi: Object.freeze([
    ['Thông tin xác thực bị từ chối.', 'API key không hợp lệ hoặc thiếu quyền truy cập.', 'Kiểm tra lại API key và quyền của khóa.'],
    ['Yêu cầu bị giới hạn.', 'Dịch vụ đã chạm giới hạn lượt gọi hoặc quota.', 'Chờ một lát rồi thử lại.'],
    ['Không thể kết nối dịch vụ.', 'Kết nối thất bại hoặc bị gián đoạn.', 'Kiểm tra kết nối mạng rồi thử lại.'],
    ['Yêu cầu hết thời gian chờ.', 'Dịch vụ không phản hồi kịp thời.', 'Chờ một lát rồi thử lại.'],
    ['URL dịch vụ không hợp lệ.', 'Định dạng URL hoặc giao thức không được hỗ trợ.', 'Kiểm tra lại URL dịch vụ.'],
    ['URL dịch vụ bị chặn.', 'Quy tắc an toàn mạng hạn chế địa chỉ đích này.', 'Sử dụng URL dịch vụ được phép.'],
    ['Không thể mở cài đặt ứng dụng chủ.', 'Cầu nối cài đặt hiện không khả dụng.', 'Mở cài đặt trực tiếp trong Antigravity.'],
    ['Không tìm thấy hồ sơ AI.', 'Hồ sơ đã bị xóa hoặc hiện không khả dụng.', 'Chọn một hồ sơ AI khác.'],
    ['Không thể lưu cài đặt.', 'Không thể ghi vào tệp cài đặt.', 'Kiểm tra quyền ghi thư mục rồi thử lại.'],
    ['Dock đang ngoại tuyến.', 'Mất kết nối tới dịch vụ chạy nền.', 'Chờ dịch vụ khôi phục rồi thử lại.'],
    ['Thao tác thất bại.', 'Dịch vụ trả về kết quả ngoài dự kiến.', 'Vui lòng thử lại.'],
    ['Cần nhập lại API key.', 'Nguồn gốc địa chỉ đích đã thay đổi nên khóa đã lưu sẽ không được gửi sang địa chỉ mới.', 'Nhập lại API key cho địa chỉ này hoặc xóa khóa rõ ràng.'],
    ['Không thể mở thư mục lưu trữ.', 'Trình quản lý tệp hệ thống không mở được thư mục lưu trữ.', 'Sao chép đường dẫn lưu trữ và mở thủ công.'],
    ['Antigravity đang bận.', 'Một hội thoại hoặc phiên Swarm đang hoạt động.', 'Chờ hoàn tất rồi thử lại.'],
    ['Đang lưu trữ.', 'Một tiến trình lưu trữ khác đang chạy.', 'Chờ hoàn tất trước khi thử lại.'],
    ['Cần Windows Watcher.', 'Khởi động lại để lưu trữ an toàn cần tiến trình Watcher trên Windows.', 'Chạy bộ cài Windows hoặc Watcher rồi thử lại.'],
    ['Watcher chưa xác nhận bàn giao.', 'Tiến trình Watcher một lần không kịp nhận lệnh lưu trữ.', 'Thử lại khi Antigravity rảnh.'],
    ['Không thể khởi chạy trình lưu trữ.', 'Tiến trình lưu trữ ngoại tuyến không thể khởi động.', 'Kiểm tra nhật ký rồi thử lại.'],
  ]),
});

function normalizeErrorLocale(raw) {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/_/g, '-') : '';
  if (!s || s === 'auto' || s === 'vi' || s.startsWith('vi-')) return 'vi';
  return 'en';
}

export function formatDockHumanError(code, ctx = {}, locale = 'vi') {
  const status = Number(ctx?.status ?? code);
  const requested = typeof code === 'string' ? code.toLowerCase() : '';
  let normalized = Object.hasOwn(ACTION_IDS, requested) && requested !== 'unknown_error' ? requested : '';
  if (!normalized && (status === 401 || status === 403)) normalized = 'auth_invalid';
  if (!normalized && status === 429) normalized = 'rate_limited';
  normalized ||= 'unknown_error';
  const loc = normalizeErrorLocale(locale);
  const dictionary = COPY[loc] || COPY.en;
  const [what, why, action] = dictionary[ERROR_CODES.indexOf(normalized)];
  return {
    code: normalized,
    what,
    why,
    action,
    actionId: ACTION_IDS[normalized],
    message: `${what} ${why} ${action}`,
  };
}
