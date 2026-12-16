using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using JsonObj = System.Collections.Generic.Dictionary<string, object>;

namespace AgyClaudeStyle.Watcher
{
    internal static partial class Program
    {
        private const long RelaunchDeclineCooldownMs = 86400000L;
        private const uint MbYesNo = 0x00000004u;
        private const uint MbIconQuestion = 0x00000020u;
        private const uint MbSetForeground = 0x00010000u;
        private const int IdYes = 6;
        private const int MaxTaskFileBytes = 1024 * 1024;
        private const int MaxAppStorageBytes = 8 * 1024 * 1024;
        private static readonly Regex SafeHostArgRe = new Regex("^--[a-zA-Z0-9-]+(?:=[a-zA-Z0-9._-]+)?$", RegexOptions.CultureInvariant);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct StartupInfo
        {
            public int cb;
            public string lpReserved, lpDesktop, lpTitle;
            public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
            public short wShowWindow, cbReserved2;
            public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct ProcessInformation
        {
            public IntPtr hProcess, hThread;
            public int dwProcessId, dwThreadId;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JobBasicLimitInfo
        {
            public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass, SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IoCounters
        {
            public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
            public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JobExtendedLimitInfo
        {
            public JobBasicLimitInfo BasicLimitInformation;
            public IoCounters IoInfo;
            public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int MessageBoxW(IntPtr hWnd, string text, string caption, uint type);

        private static string QuoteArgStrict(string value)
        {
            if (string.IsNullOrEmpty(value)) return "\"\"";
            if (value.IndexOf('"') >= 0 || value.IndexOf('\r') >= 0 || value.IndexOf('\n') >= 0 || value.IndexOf('\0') >= 0)
                throw new InvalidOperationException("Argument contains illegal quotes or control characters");
            int trailing = 0;
            for (int i = value.Length - 1; i >= 0 && value[i] == '\\'; i--) trailing++;
            return trailing > 0 ? "\"" + value + new string('\\', trailing) + "\"" : "\"" + value + "\"";
        }

        private static void SafeReleaseCom(object obj)
        {
            try { if (obj != null && Marshal.IsComObject(obj)) Marshal.FinalReleaseComObject(obj); } catch { }
        }

        private static string GetSelfExecutablePath()
        {
            try
            {
                string loc = System.Reflection.Assembly.GetExecutingAssembly().Location;
                if (!string.IsNullOrEmpty(loc) && File.Exists(loc)) return Path.GetFullPath(loc);
            }
            catch { }
            try
            {
                using (Process self = Process.GetCurrentProcess()) return Path.GetFullPath(self.MainModule.FileName);
            }
            catch { return null; }
        }

        private static Timer StartHardWatchdog(ManualResetEventSlim exitEvent, int timeoutMs)
        {
            return new Timer(_ =>
            {
                try { if (exitEvent != null) exitEvent.Set(); } catch { }
                try { Thread.Sleep(1500); } catch { }
                Environment.Exit(2);
            }, null, timeoutMs, Timeout.Infinite);
        }

        private static int ReadClampedInt(JsonObj obj, string key, int fallback, int minVal, int maxVal)
        {
            int v = ReadPositiveIntField(obj, key);
            if (v <= 0)
            {
                object raw;
                if (minVal == 0 && obj != null && obj.TryGetValue(key, out raw) && ((raw is int && (int)raw == 0) || (raw is long && (long)raw == 0L) || (raw is double && (double)raw == 0.0))) return 0;
                v = fallback;
            }
            return v < minVal ? minVal : (v > maxVal ? maxVal : v);
        }

        private static string BuildHelpText()
        {
            return InstallerI18n.Tr(
                "Công cụ hỗ trợ AGY Prism Studio (agy-prism-studio-watcher)\r\n" +
                "Cách dùng: agy-prism-studio-watcher.exe [tùy chọn]\r\n\r\n" +
                "Tùy chọn:\r\n" +
                "  --watch                 Theo dõi liên tục và nạp vào cửa sổ Antigravity (chế độ cũ)\r\n" +
                "  --once                  Nạp một lần rồi thoát\r\n" +
                "  --once-archive          Thực hiện một tác vụ lưu trữ/khôi phục ngoại tuyến rồi thoát\r\n" +
                "  --once-relaunch         Thực hiện một lần mở lại Host rồi thoát\r\n" +
                "  --once-relaunch-prompt  Hiển thị nhắc mở lại một lần khi phát hiện Host chạy thiếu cờ CDP\r\n" +
                "  --remove                Gỡ giao diện đã nạp và dừng Watcher đang chạy\r\n" +
                "  --archive-dir <dir>     Chỉ định thư mục lưu trữ hội thoại\r\n" +
                "  --task-file <file>      Chỉ định tệp tác vụ mở lại Host\r\n" +
                "  --dir <dir>             Chỉ định thư mục Watcher\r\n" +
                "  --plugin-dir <dir>      Chỉ định thư mục plugin gốc\r\n" +
                "  --cdp-port <port>       Chỉ định cổng gỡ lỗi CDP\r\n" +
                "  --no-native-daemon      Không tự động khởi chạy daemon nền cục bộ\r\n" +
                "  --no-relaunch-prompt    Tắt hộp thoại nhắc mở lại khi khởi chạy thiếu cờ CDP\r\n" +
                "  --lang <vi|en>          Đặt ngôn ngữ giao diện/log (ghi đè AG_PRISM_LANG và hệ thống)\r\n" +
                "  --out <file>            Ghi kết quả ra tệp chỉ định\r\n" +
                "  --help, -h              Hiển thị thông báo trợ giúp này",
                "AGY Prism Studio Background Watcher (agy-prism-studio-watcher)\r\n" +
                "Usage: agy-prism-studio-watcher.exe [options]\r\n\r\n" +
                "Options:\r\n" +
                "  --watch                 Continuously monitor and inject Antigravity windows (legacy)\r\n" +
                "  --once                  Inject once and exit\r\n" +
                "  --once-archive          Run one offline archive/restore task and exit\r\n" +
                "  --once-relaunch         Run one host relaunch task and exit\r\n" +
                "  --once-relaunch-prompt  Prompt once if a bare host launch is detected\r\n" +
                "  --remove                Remove injected UI and stop running watcher\r\n" +
                "  --archive-dir <dir>     Specify conversation archive directory\r\n" +
                "  --task-file <file>      Specify host relaunch task file\r\n" +
                "  --dir <dir>             Specify watcher directory\r\n" +
                "  --plugin-dir <dir>      Specify native plugin directory\r\n" +
                "  --cdp-port <port>       Specify CDP debug port\r\n" +
                "  --no-native-daemon      Do not auto-start local background daemon\r\n" +
                "  --no-relaunch-prompt    Disable bare-launch relaunch prompt\r\n" +
                "  --lang <vi|en>          Set UI/log language (overrides AG_PRISM_LANG and OS locale)\r\n" +
                "  --out <file>            Write result to the specified file\r\n" +
                "  --help, -h              Show this help message"
            );
        }

        private static long NowEpochMsUtc()
        {
            DateTime epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
            return (long)(DateTime.UtcNow - epoch).TotalMilliseconds;
        }

        private static bool IsAllowedAntigravityExe(string exePath)
        {
            if (string.IsNullOrEmpty(exePath) || !Path.IsPathRooted(exePath)) return false;
            if (!File.Exists(exePath) || CdpHelper.IsUnsafeReparsePoint(exePath)) return false;
            string name = Path.GetFileName(exePath) ?? "";
            return string.Equals(name, "Antigravity.exe", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(name, "agy.exe", StringComparison.OrdinalIgnoreCase);
        }

        private static List<string> ValidateRelaunchArgs(JsonObj task)
        {
            List<string> outArgs = new List<string>();
            object rawArgs;
            if (task != null && task.TryGetValue("args", out rawArgs) && rawArgs is List<object>)
            {
                List<object> list = (List<object>)rawArgs;
                for (int i = 0; i < list.Count; i++)
                {
                    string s = list[i] as string;
                    if (string.IsNullOrEmpty(s) || !SafeHostArgRe.IsMatch(s)) return null;
                    outArgs.Add(s);
                }
            }
            if (outArgs.Count == 0) outArgs.Add("--remote-debugging-port=0");
            return outArgs;
        }

        private static void WriteFileAtomicNoBom(string filePath, string content)
        {
            if (string.IsNullOrEmpty(filePath) || CdpHelper.IsUnsafeReparsePoint(filePath))
            {
                throw new InvalidOperationException("Refused unsafe atomic write target");
            }
            string tmp = filePath + ".tmp." + Process.GetCurrentProcess().Id + "." + Guid.NewGuid().ToString("N").Substring(0, 6);
            File.WriteAllText(tmp, content, new UTF8Encoding(false));
            try
            {
                if (File.Exists(filePath))
                {
                    CdpHelper.ClearReadOnlyAndHiddenAttributes(filePath);
                    File.Replace(tmp, filePath, null);
                }
                else
                {
                    File.Move(tmp, filePath);
                }
            }
            catch
            {
                try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
                throw;
            }
        }

        private static JsonObj LoadStorageObj(string storagePath)
        {
            if (string.IsNullOrEmpty(storagePath) || !File.Exists(storagePath) || CdpHelper.IsUnsafeReparsePoint(storagePath)) return null;
            if (new FileInfo(storagePath).Length > MaxAppStorageBytes) return null;
            return MiniJson.ParseObject(File.ReadAllText(storagePath, Encoding.UTF8).TrimStart('\uFEFF'));
        }

        private static bool SuspendRunInBackground(string storagePath, out object originalValue)
        {
            originalValue = null;
            try
            {
                JsonObj obj = LoadStorageObj(storagePath);
                object cur;
                if (obj == null || !obj.TryGetValue("runInBackground", out cur)) return false;
                bool isTrueBool = (cur is bool) && (bool)cur;
                if (!isTrueBool && !((cur is string) && string.Equals((string)cur, "true", StringComparison.Ordinal))) return false;
                originalValue = cur;
                obj["runInBackground"] = isTrueBool ? (object)false : "false";
                WriteFileAtomicNoBom(storagePath, MiniJson.Stringify(obj, true) + "\n");
                return true;
            }
            catch { originalValue = null; return false; }
        }

        private static void RestoreRunInBackground(string storagePath, object originalValue)
        {
            if (string.IsNullOrEmpty(storagePath) || originalValue == null) return;
            for (int attempt = 0; attempt < 3; attempt++)
            {
                try
                {
                    JsonObj obj = LoadStorageObj(storagePath);
                    if (obj == null) return;
                    obj["runInBackground"] = originalValue;
                    WriteFileAtomicNoBom(storagePath, MiniJson.Stringify(obj, true) + "\n");
                    return;
                }
                catch { if (attempt < 2) Thread.Sleep(50); }
            }
        }

        private static async Task<bool> TryCdpBrowserCloseAsync(int cdpPort)
        {
            if (cdpPort <= 0 || cdpPort > 65535) return false;
            try
            {
                HttpClientHandler handler = new HttpClientHandler { UseProxy = false };
                using (HttpClient client = new HttpClient(handler) { Timeout = TimeSpan.FromMilliseconds(2000) })
                {
                    string verJson = await client.GetStringAsync(string.Format("http://127.0.0.1:{0}/json/version", cdpPort)).ConfigureAwait(false);
                    JsonObj ver = MiniJson.ParseObject(verJson);
                    object wsObj;
                    string wsUrl = (ver != null && ver.TryGetValue("webSocketDebuggerUrl", out wsObj)) ? (wsObj as string) : null;
                    Uri wsUri;
                    if (string.IsNullOrEmpty(wsUrl) || !Uri.TryCreate(wsUrl, UriKind.Absolute, out wsUri)) return false;
                    if (wsUri.Scheme != "ws" || wsUri.Port != cdpPort || (wsUri.Host != "127.0.0.1" && wsUri.Host != "localhost") || !wsUri.AbsolutePath.StartsWith("/devtools/browser/", StringComparison.OrdinalIgnoreCase)) return false;
                    using (CdpSession sess = await CdpSession.ConnectAsync(wsUrl, 2000).ConfigureAwait(false))
                    {
                        await sess.SendAsync("Browser.close", null, 2500).ConfigureAwait(false);
                        return true;
                    }
                }
            }
            catch { return false; }
        }

        private static bool IsTargetHostPidAlive(int pid)
        {
            if (pid <= 0) return false;
            try
            {
                using (Process p = Process.GetProcessById(pid))
                {
                    if (p.HasExited) return false;
                    string n = (p.ProcessName ?? "").ToLowerInvariant();
                    return n == "antigravity" || n == "agy";
                }
            }
            catch { return false; }
        }

        private static string GetHostExeVersion(string exePath)
        {
            if (string.IsNullOrEmpty(exePath)) return "";
            try
            {
                if (!File.Exists(exePath) || CdpHelper.IsUnsafeReparsePoint(exePath)) return "";
                FileVersionInfo fvi = FileVersionInfo.GetVersionInfo(exePath);
                return (fvi.ProductVersion ?? fvi.FileVersion ?? "").Trim();
            }
            catch { return ""; }
        }

        private static bool IsDeclineCooldownActiveInFile(string filePath, string hostExePath)
        {
            if (string.IsNullOrEmpty(filePath) || !File.Exists(filePath) || CdpHelper.IsUnsafeReparsePoint(filePath)) return false;
            try
            {
                string raw = File.ReadAllText(filePath, Encoding.UTF8).TrimStart('\uFEFF').Trim();
                if (string.IsNullOrEmpty(raw)) return false;
                JsonObj obj = MiniJson.ParseObject(raw);
                if (obj == null) return false;
                object decObj;
                if (!obj.TryGetValue("decision", out decObj) || !(decObj is string) ||
                    !string.Equals((string)decObj, "no", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
                long declinedAtMs = 0L;
                object daObj;
                if (obj.TryGetValue("declinedAtMs", out daObj) && daObj != null)
                {
                    try { declinedAtMs = Convert.ToInt64(daObj); } catch { declinedAtMs = 0L; }
                }
                if (declinedAtMs <= 0L && obj.TryGetValue("updatedAt", out daObj) && daObj != null)
                {
                    try { declinedAtMs = Convert.ToInt64(daObj); } catch { declinedAtMs = 0L; }
                }
                long nowMs = NowEpochMsUtc();
                if (declinedAtMs <= 0L || nowMs < declinedAtMs || (nowMs - declinedAtMs) >= RelaunchDeclineCooldownMs)
                {
                    return false;
                }
                if (string.IsNullOrEmpty(hostExePath)) return true;
                string curVer = GetHostExeVersion(hostExePath);
                object savedVerObj, savedPathObj;
                string savedVer = obj.TryGetValue("hostVersion", out savedVerObj) ? (savedVerObj as string ?? "") : "";
                string savedPath = obj.TryGetValue("exePath", out savedPathObj) ? (savedPathObj as string ?? "") : "";
                bool verOk = string.IsNullOrEmpty(savedVer) || string.IsNullOrEmpty(curVer) || string.Equals(savedVer, curVer, StringComparison.OrdinalIgnoreCase);
                bool pathOk = string.IsNullOrEmpty(savedPath) || string.Equals(Path.GetFullPath(savedPath), Path.GetFullPath(hostExePath), StringComparison.OrdinalIgnoreCase);
                return verOk && pathOk;
            }
            catch { return false; }
        }

        private static bool HasPromptedOrCoolingDownForHost(int hostPid, long startTimeMs, string hostExePath)
        {
            if (CdpHelper.HasPromptedForHost(hostPid, startTimeMs, _baseDir, _pluginDir)) return true;
            string[] dirs = new string[] { _pluginDir, _baseDir };
            for (int i = 0; i < dirs.Length; i++)
            {
                if (string.IsNullOrEmpty(dirs[i])) continue;
                if (IsDeclineCooldownActiveInFile(Path.Combine(dirs[i], ".relaunch-prompt-state.json"), hostExePath))
                {
                    return true;
                }
            }
            return false;
        }

        private static void RecordPromptedWithCooldownForHost(int hostPid, long startTimeMs, string decision, string hostExePath)
        {
            CdpHelper.RecordPromptedForHost(hostPid, startTimeMs, decision, _baseDir, _pluginDir);
            if (hostPid <= 0) return;
            string decStr = string.IsNullOrEmpty(decision) ? "prompted" : decision;
            bool isDecline = string.Equals(decStr, "no", StringComparison.OrdinalIgnoreCase);
            if (!isDecline && string.IsNullOrEmpty(hostExePath)) return;
            long nowMs = NowEpochMsUtc();
            string hostVer = !string.IsNullOrEmpty(hostExePath) ? GetHostExeVersion(hostExePath) : "";
            string[] dirs = new string[] { _pluginDir, _baseDir };
            for (int i = 0; i < dirs.Length; i++)
            {
                if (string.IsNullOrEmpty(dirs[i])) continue;
                try
                {
                    string fp = Path.Combine(dirs[i], ".relaunch-prompt-state.json");
                    if (!File.Exists(fp) || CdpHelper.IsUnsafeReparsePoint(fp)) continue;
                    JsonObj obj = MiniJson.ParseObject(File.ReadAllText(fp, Encoding.UTF8).TrimStart('\uFEFF'));
                    if (obj == null) continue;
                    if (isDecline) obj["declinedAtMs"] = nowMs;
                    if (!string.IsNullOrEmpty(hostExePath)) obj["exePath"] = hostExePath;
                    if (!string.IsNullOrEmpty(hostVer)) obj["hostVersion"] = hostVer;
                    WriteFileAtomicNoBom(fp, MiniJson.Stringify(obj, true) + "\n");
                }
                catch { }
            }
        }

        private static string GetOneShotRelaunchPromptCaption()
        {
            return InstallerI18n.Tr(
                "Bật kết nối AGY Prism Studio",
                "Enable AGY Prism Studio Connection"
            );
        }

        private static string GetOneShotRelaunchPromptText()
        {
            return InstallerI18n.Tr(
                "Phát hiện Antigravity hiện đang chạy chưa bật kết nối plugin (thường gặp sau khi cập nhật ứng dụng).\r\nBạn có muốn tự động sửa và mở lại cửa sổ ngay không?\r\n\r\nChọn \"Không\" sẽ tạm ẩn nhắc nhở này trong 24 giờ (bạn cũng có thể tắt trong Prism Dock -> Hệ thống).",
                "Antigravity launched without the AGY Prism Studio connection enabled (common after an app update).\r\nRepair and reopen the window now?\r\n\r\nChoosing \"No\" pauses this reminder for 24 hours (you can also turn it off in Prism Dock -> System)."
            );
        }

        private static bool PromptUserForOneShotCdpRelaunch()
        {
#if DEBUG
            string mockDec = Environment.GetEnvironmentVariable("AG_PRISM_MOCK_RELAUNCH_DECISION");
            if (!string.IsNullOrEmpty(mockDec))
            {
                return string.Equals(mockDec.Trim(), "yes", StringComparison.OrdinalIgnoreCase) ||
                       string.Equals(mockDec.Trim(), "1", StringComparison.OrdinalIgnoreCase);
            }
#endif
            int ans = MessageBoxW(
                IntPtr.Zero,
                GetOneShotRelaunchPromptText(),
                GetOneShotRelaunchPromptCaption(),
                MbYesNo | MbIconQuestion | MbSetForeground
            );
            return ans == IdYes;
        }

        private static bool IsAutoPromptCdpRelaunchDisabled(JsonObj curCfg)
        {
            object autoObj;
            if (curCfg != null && curCfg.TryGetValue("autoPromptCdpRelaunch", out autoObj) && autoObj != null)
            {
                if (autoObj is bool) return !((bool)autoObj);
                string autoStr = Convert.ToString(autoObj);
                if (string.Equals(autoStr, "off", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(autoStr, "false", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
            return false;
        }

        private static bool IsAutoPromptCdpRelaunchDisabledOnDisk()
        {
            string[] dirs = new string[] { _pluginDir, _baseDir };
            for (int i = 0; i < dirs.Length; i++)
            {
                if (string.IsNullOrEmpty(dirs[i])) continue;
                try
                {
                    string cfgPath = Path.Combine(dirs[i], "config.json");
                    if (!File.Exists(cfgPath) || CdpHelper.IsUnsafeReparsePoint(cfgPath)) continue;
                    string raw = File.ReadAllText(cfgPath, Encoding.UTF8).TrimStart('\uFEFF').Trim();
                    if (string.IsNullOrEmpty(raw)) continue;
                    JsonObj parsed = MiniJson.ParseObject(raw);
                    if (parsed != null && parsed.ContainsKey("autoPromptCdpRelaunch"))
                    {
                        return IsAutoPromptCdpRelaunchDisabled(parsed);
                    }
                }
                catch { }
            }
            try
            {
                string manifestPath = Path.Combine(_baseDir, "manifest.json");
                if (File.Exists(manifestPath) && !CdpHelper.IsUnsafeReparsePoint(manifestPath))
                {
                    PluginManifest manifest = PluginManifest.Load(_baseDir);
                    return IsAutoPromptCdpRelaunchDisabled(CdpHelper.ReadConfig(_baseDir, manifest));
                }
            }
            catch { }
            return false;
        }

        private static async Task<int> RunOnceRelaunchAsync(string taskFileArg, string customDir, string outFile, bool escaped)
        {
            if (string.IsNullOrEmpty(taskFileArg))
            {
                WriteResult(outFile, false, "missing --task-file", null);
                return 1;
            }
            string taskFile = Path.GetFullPath(taskFileArg);
            string taskDir = Path.GetDirectoryName(taskFile);
            if (!File.Exists(taskFile) || CdpHelper.IsUnsafeReparsePoint(taskFile) || (!string.IsNullOrEmpty(taskDir) && CdpHelper.IsUnsafeReparsePoint(taskDir)))
            {
                WriteResult(outFile, false, "task file missing or unsafe", null);
                return 1;
            }
            if (!escaped && NeedsJobEscape())
            {
                StringBuilder escArgs = new StringBuilder("--once-relaunch --task-file ");
                escArgs.Append(QuoteArgStrict(taskFile));
                if (!string.IsNullOrEmpty(customDir)) escArgs.Append(" --dir ").Append(QuoteArgStrict(Path.GetFullPath(customDir)));
                if (TryEscape(escArgs.ToString(), outFile, null)) return 0;
                WriteResult(outFile, false, "failed to escape KILL_ON_JOB_CLOSE Job Object", null);
                return 2;
            }
            if (!EnforceChildEscapedJobGuard(escaped, outFile)) return 2;

            using (ManualResetEventSlim exitEvent = new ManualResetEventSlim(false))
            using (Timer watchdog = StartHardWatchdog(exitEvent, OneShotWatchdogMs))
            {
                try
                {
                    FileInfo fi = new FileInfo(taskFile);
                    if (fi.Length <= 0 || fi.Length > MaxTaskFileBytes) { WriteResult(outFile, false, "invalid task file size", null); return 1; }
                    JsonObj task = MiniJson.ParseObject(File.ReadAllText(taskFile, Encoding.UTF8).TrimStart('\uFEFF'));
                    if (task == null) { WriteResult(outFile, false, "invalid task json", null); return 1; }
                    object exeObj, storageObj;
                    string exePath = task.TryGetValue("exePath", out exeObj) ? (exeObj as string) : null;
                    if (!IsAllowedAntigravityExe(exePath)) { WriteResult(outFile, false, "refused invalid exePath", null); return 1; }
                    List<string> launchArgs = ValidateRelaunchArgs(task);
                    if (launchArgs == null) { WriteResult(outFile, false, "refused unsafe relaunch args", null); return 1; }

                    int hostPid = ReadPositiveIntField(task, "hostPid");
                    int cdpPort = ReadPositiveIntField(task, "cdpPort");
                    string appStoragePath = task.TryGetValue("appStoragePath", out storageObj) ? (storageObj as string) : null;
                    int maxWaitMs = ReadClampedInt(task, "maxWaitMs", 25000, 200, 45000);
                    int pollMs = ReadClampedInt(task, "pollMs", 250, 20, 2000);
                    int settleMs = ReadClampedInt(task, "settleMs", 350, 0, 10000);

                    object origBg;
                    bool suspended = SuspendRunInBackground(appStoragePath, out origBg);
                    bool exited = false;
                    try
                    {
                        if (cdpPort > 0 && cdpPort <= 65535) await TryCdpBrowserCloseAsync(cdpPort).ConfigureAwait(false);
                        DateTime deadline = DateTime.UtcNow.AddMilliseconds(maxWaitMs);
                        while (DateTime.UtcNow <= deadline && !exitEvent.IsSet)
                        {
                            if (!IsTargetHostPidAlive(hostPid)) { exited = true; break; }
                            if (WaitExitSafe(exitEvent, pollMs)) break;
                        }
                    }
                    finally
                    {
                        if (suspended) RestoreRunInBackground(appStoragePath, origBg);
                    }
                    if (!exited) { WriteResult(outFile, false, "host-did-not-exit", null); return 1; }
                    if (settleMs > 0 && WaitExitSafe(exitEvent, settleMs)) return 1;

                    StringBuilder argLine = new StringBuilder();
                    for (int i = 0; i < launchArgs.Count; i++)
                    {
                        if (i > 0) argLine.Append(' ');
                        argLine.Append(launchArgs[i]);
                    }
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = exePath,
                        Arguments = argLine.ToString(),
                        WorkingDirectory = Path.GetDirectoryName(exePath) ?? "",
                        UseShellExecute = false,
                    };
                    psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
                    using (Process started = Process.Start(psi))
                    {
                        bool ok = started != null;
                        Log(ok
                            ? "[once-relaunch] Relaunched Antigravity (PID " + started.Id + ")"
                            : "[once-relaunch] Process.Start returned null for " + exePath);
                        WriteResult(outFile, ok, ok ? "relaunched" : "launch-returned-null", null);
                        return ok ? 0 : 1;
                    }
                }
                finally
                {
                    TryDeleteStaleLockFile(taskFile);
                }
            }
        }

        private static Task<int> RunOnceRelaunchPromptAsync(string customDir, string customPluginDir, string outFile, bool escaped)
        {
            bool hasMockDec = false;
#if DEBUG
            hasMockDec = !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("AG_PRISM_MOCK_RELAUNCH_DECISION"));
#endif
            bool allowPrompt = !_noRelaunchPrompt &&
                               Environment.GetEnvironmentVariable("PRISM_NO_RELAUNCH_PROMPT") != "1" &&
                               Environment.GetEnvironmentVariable("AG_PRISM_NO_RELAUNCH_PROMPT") != "1" &&
                               !string.Equals(Environment.GetEnvironmentVariable("NODE_ENV"), "test", StringComparison.OrdinalIgnoreCase) &&
                               (!CdpHelper.IsTestSandboxEnvironment(_baseDir) || hasMockDec);
            if (allowPrompt && IsAutoPromptCdpRelaunchDisabledOnDisk())
            {
                allowPrompt = false;
            }
            if (!allowPrompt) { WriteResult(outFile, true, "suppressed", null); return Task.FromResult(0); }

            BareHostProcessInfo bare = CdpHelper.FindBareAntigravityMainProcess();
            if (bare == null) { WriteResult(outFile, true, "no bare host", null); return Task.FromResult(0); }
            if (bare.UptimeMs < 8000L || HasPromptedOrCoolingDownForHost(bare.Pid, bare.StartTimeMs, bare.ExePath))
            {
                WriteResult(outFile, true, "bare host ineligible or already prompted", null);
                return Task.FromResult(0);
            }

            if (!escaped && NeedsJobEscape())
            {
                StringBuilder sb = new StringBuilder("--once-relaunch-prompt");
                if (!string.IsNullOrEmpty(customDir)) sb.Append(" --dir ").Append(QuoteArgStrict(Path.GetFullPath(customDir)));
                if (!string.IsNullOrEmpty(customPluginDir)) sb.Append(" --plugin-dir ").Append(QuoteArgStrict(Path.GetFullPath(customPluginDir)));
                if (TryEscape(sb.ToString(), outFile, _baseDir)) return Task.FromResult(0);
                WriteResult(outFile, false, "failed to escape KILL_ON_JOB_CLOSE Job Object", null);
                return Task.FromResult(2);
            }
            if (!EnforceChildEscapedJobGuard(escaped, outFile)) return Task.FromResult(2);

            string defaultWatcherDir = GetDefaultWatcherInstallDir();
            string shortcutStateDir = !string.IsNullOrEmpty(_pluginDir) ? _pluginDir : _baseDir;
            CdpHelper.EnsureAntigravityShortcutsOptIn(_baseDir, defaultWatcherDir, shortcutStateDir, Log);
            RecordPromptedWithCooldownForHost(bare.Pid, bare.StartTimeMs, "prompted", bare.ExePath);
            bool confirmed = PromptUserForOneShotCdpRelaunch();
            RecordPromptedWithCooldownForHost(bare.Pid, bare.StartTimeMs, confirmed ? "yes" : "no", bare.ExePath);
            if (!confirmed)
            {
                Log("[once-relaunch-prompt] User declined relaunch for bare host PID " + bare.Pid);
                WriteResult(outFile, true, "user declined", null);
                return Task.FromResult(0);
            }
            Log(InstallerI18n.TrFormat(
                "[*] Người dùng đã xác nhận mở lại Antigravity với --remote-debugging-port=0 (PID cũ {0})",
                "[*] User confirmed relaunching Antigravity with --remote-debugging-port=0 (old PID {0})",
                bare.Pid
            ));
            bool ok = CdpHelper.RelaunchAntigravityWithCdp(bare, 15000, Log);
            WriteResult(outFile, ok, ok ? "relaunched" : "relaunch failed", null);
            return Task.FromResult(ok ? 0 : 1);
        }
    }
}
