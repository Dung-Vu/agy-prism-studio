using System;
using System.IO;

namespace AgyClaudeStyle
{
    public static class InstallerStrings
    {
        public static string SetupHelpText()
        {
            return InstallerI18n.Tr(
                "Trình cài đặt AGY Prism Studio cho Windows\r\n" +
                "Cách dùng: agy-prism-studio-installer.exe [tùy chọn]\r\n\r\n" +
                "Tùy chọn:\r\n" +
                "  --silent, -s, /S      Chạy ẩn không mở cửa sổ giao diện\r\n" +
                "  --uninstall           Gỡ cài đặt AGY Prism Studio và khôi phục giao diện gốc\r\n" +
                "  --purge-data          Xóa luôn cấu hình, cài đặt dịch suy nghĩ & cache telemetry khi gỡ\r\n" +
                "  --status              In trạng thái cài đặt và chạy hiện tại dạng JSON\r\n" +
                "  --popup               Hiện hộp thoại kết quả sau khi chạy ẩn\r\n" +
                "  --no-autostart        Bỏ qua lối tắt khởi động và mục registry Gỡ cài đặt\r\n" +
                "  --no-kill-legacy      Không dừng tiến trình Watcher Node cũ khi cài đặt\r\n" +
                "  --no-native-daemon    Không tự động khởi chạy daemon nền cục bộ\r\n" +
                "  --no-relaunch-prompt  Tắt hộp thoại nhắc mở lại Antigravity kèm CDP\r\n" +
                "  --install-dir <dir>   Thư mục tùy chỉnh cho các tệp Watcher nền\r\n" +
                "  --plugin-dir <dir>    Thư mục tùy chỉnh cho plugin cục bộ\r\n" +
                "  --cdp-port <port>     Ghi đè cổng gỡ lỗi CDP của Antigravity\r\n" +
                "  --lang <vi|en>        Đặt ngôn ngữ giao diện/log (ghi đè AG_PRISM_LANG và hệ thống)\r\n" +
                "  --out <file>          Ghi kết quả đầu ra vào tệp chỉ định\r\n" +
                "  --help, -h, /?        Hiển thị thông báo trợ giúp này",
                "AGY Prism Studio Installer for Windows\r\n" +
                "Usage: agy-prism-studio-installer.exe [options]\r\n\r\n" +
                "Options:\r\n" +
                "  --silent, -s, /S      Run silently without the GUI window\r\n" +
                "  --uninstall           Uninstall AGY Prism Studio and restore the native UI\r\n" +
                "  --purge-data          Also purge saved configs, thought settings & telemetry cache on uninstall\r\n" +
                "  --status              Print current installation and runtime status as JSON\r\n" +
                "  --popup               Show a result dialog after silent execution\r\n" +
                "  --no-autostart        Skip startup shortcut and Uninstall registry registration\r\n" +
                "  --no-kill-legacy      Do not stop legacy Node watcher processes during install\r\n" +
                "  --no-native-daemon    Do not auto-start the local background daemon\r\n" +
                "  --no-relaunch-prompt  Disable the Antigravity CDP relaunch prompt\r\n" +
                "  --install-dir <dir>   Custom directory for background watcher files\r\n" +
                "  --plugin-dir <dir>    Custom directory for the local plugin\r\n" +
                "  --cdp-port <port>     Override the Antigravity CDP debug port\r\n" +
                "  --lang <vi|en>        Set UI/log language (overrides AG_PRISM_LANG and OS locale)\r\n" +
                "  --out <file>          Write result output to the specified file\r\n" +
                "  --help, -h, /?        Show this help message"
            );
        }

        public static string BuildSetupFailureHint(Exception root, string stepCode)
        {
            string msg = root != null ? (root.Message ?? "") : "";
            if (root is InvalidOperationException &&
                (msg.IndexOf("liên kết tượng trưng", StringComparison.OrdinalIgnoreCase) >= 0 ||
                 msg.IndexOf("điểm phân tích lại", StringComparison.OrdinalIgnoreCase) >= 0 ||
                 msg.IndexOf("symbolic link", StringComparison.OrdinalIgnoreCase) >= 0 ||
                 msg.IndexOf("symlink", StringComparison.OrdinalIgnoreCase) >= 0 ||
                 msg.IndexOf("reparse point", StringComparison.OrdinalIgnoreCase) >= 0 ||
                 msg.IndexOf("junction", StringComparison.OrdinalIgnoreCase) >= 0))
            {
                return InstallerI18n.Tr(
                    "Đường dẫn đích chứa liên kết tượng trưng hoặc directory junction. Hãy xóa symlink/junction hoặc chỉ định thư mục cục bộ thông thường qua --install-dir / --plugin-dir.",
                    "Target path contains a symbolic link or directory junction. Remove the symlink/junction or specify a standard local folder via --install-dir / --plugin-dir.");
            }
            if (root is IOException || msg.IndexOf("being used by another process", StringComparison.OrdinalIgnoreCase) >= 0 || msg.IndexOf("chiếm dụng", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return InstallerI18n.Tr(
                    "Tệp đích đang bị Watcher cũ, Antigravity hoặc phần mềm diệt virus chiếm dụng. Đóng hoàn toàn Antigravity rồi thử lại.",
                    "Target file is in use by a legacy watcher, Antigravity, or antivirus software. Close Antigravity completely and try again.");
            }
            if (root is UnauthorizedAccessException || msg.IndexOf("không đủ quyền", StringComparison.OrdinalIgnoreCase) >= 0 || msg.IndexOf("từ chối truy cập", StringComparison.OrdinalIgnoreCase) >= 0 || msg.IndexOf("denied", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return InstallerI18n.Tr(
                    "Không đủ quyền hoặc bị Windows Defender / phần mềm diệt virus chặn. Kiểm tra quyền thư mục hoặc thêm thư mục cài đặt vào danh sách loại trừ rồi thử lại.",
                    "Insufficient permissions or blocked by Windows Defender / antivirus. Check folder permissions or add the install folder to exclusions and retry.");
            }
            if (string.Equals(stepCode, "start-watcher", StringComparison.Ordinal))
            {
                return InstallerI18n.Tr(
                    "Watcher nền agy-prism-studio-watcher.exe bị chặn khởi chạy. Kiểm tra vùng cách ly diệt virus hoặc thêm %LOCALAPPDATA%\\agy-prism-studio vào danh sách loại trừ.",
                    "Background watcher agy-prism-studio-watcher.exe was blocked from starting. Check antivirus quarantine or add %LOCALAPPDATA%\\agy-prism-studio to exclusions.");
            }
            return InstallerI18n.Tr(
                "Hãy chia sẻ ảnh chụp màn hình log này và thử lại sau khi đóng hoàn toàn Antigravity.",
                "Please share a screenshot of this log and retry after closing Antigravity completely.");
        }
    }
}
