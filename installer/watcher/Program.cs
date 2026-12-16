using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using JsonObj = System.Collections.Generic.Dictionary<string, object>;

namespace AgyClaudeStyle.Watcher
{
    internal class FrameContextMeta
    {
        public string FrameId;
        public bool IsDefault;
        public string ContextType;
    }

    internal class AttachedEntry
    {
        public CdpSession Session;
        public string ScriptId;
        public string OmniScriptId;
        public string InlineDiffScriptId;
        public readonly Dictionary<string, string> RuntimeChannelScriptIds = new Dictionary<string, string>(StringComparer.Ordinal);
        public string Title;
        public string MainFrameId;
        public volatile bool HasFrameTree;
        public volatile bool HostVerified;
        public int BindingsAdded;
        public readonly ConcurrentDictionary<long, FrameContextMeta> ContextFrames = new ConcurrentDictionary<long, FrameContextMeta>();

        public bool IsTrustedMainFrameBinding(JsonObj p)
        {
            if (!HostVerified || !HasFrameTree || string.IsNullOrEmpty(MainFrameId) || p == null) return false;
            object ctxIdObj;
            if (!p.TryGetValue("executionContextId", out ctxIdObj) || ctxIdObj == null) return false;
            long ctxId;
            try { ctxId = Convert.ToInt64(ctxIdObj); }
            catch { return false; }
            FrameContextMeta meta;
            if (!ContextFrames.TryGetValue(ctxId, out meta) || meta == null) return false;
            if (!meta.IsDefault) return false;
            if (!string.Equals(meta.ContextType, "default", StringComparison.Ordinal)) return false;
            if (string.IsNullOrEmpty(meta.FrameId) || !string.Equals(meta.FrameId, MainFrameId, StringComparison.Ordinal)) return false;
            return true;
        }
    }

    internal static partial class Program
    {
        private const string ShellWindowsClsid = "9BA05972-F6A8-11CF-A442-00A0C90A8F39";
        private const int SwcDesktop = 8;
        private const int SwfoNeedDispatch = 1;
        private const int JobObjectExtendedLimitInfo = 9;
        private const uint JobLimitKillOnJobClose = 0x2000u;
        private const uint CreateBreakawayFromJob = 0x01000000u;
        private const uint CreateNewProcessGroup = 0x00000200u;
        private const uint CreateNoWindow = 0x08000000u;
        private const uint WaitTimeout = 0x00000102u;
        private const int ErrorAccessDenied = 5;
        private const int OneShotWatchdogMs = 210000;

        [DllImport("kernel32.dll")]
        private static extern IntPtr GetCurrentProcess();
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool IsProcessInJob(IntPtr processHandle, IntPtr jobHandle, out bool result);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool QueryInformationJobObject(IntPtr hJob, int infoClass, out JobExtendedLimitInfo info, int infoLength, out int returnLength);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateProcessW(string lpApplicationName, string lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref StartupInfo lpStartupInfo, out ProcessInformation lpProcessInformation);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        private static readonly object LogLock = new object();
        private static string _baseDir;
        private static string _pluginDir;
        private static string _archiveDirOverride;
        private static string _logFile;
        private static string _pidFile;
        private static bool _noNativeDaemon;
        private static bool _noRelaunchPrompt;
        private static int _manualArchiveInFlight;

        private static string GetDefaultWatcherInstallDir()
        {
            string localAppData = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            if (string.IsNullOrEmpty(localAppData)) localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.GetFullPath(Path.Combine(localAppData, "agy-prism-studio")).TrimEnd('\\', '/');
        }

        private static bool NeedsJobEscape()
        {
            try
            {
                bool inJob;
                if (!IsProcessInJob(GetCurrentProcess(), IntPtr.Zero, out inJob) || !inJob) return false;
                JobExtendedLimitInfo info;
                int retLen;
                int size = Marshal.SizeOf(typeof(JobExtendedLimitInfo));
                if (!QueryInformationJobObject(IntPtr.Zero, JobObjectExtendedLimitInfo, out info, size, out retLen)) return true;
                return (info.BasicLimitInformation.LimitFlags & JobLimitKillOnJobClose) != 0;
            }
            catch { return false; }
        }

        private static bool TryRelaunchViaBreakawayCreateProcess(string selfExe, string arguments, string workDir, out int lastErr, out bool childStillInJob)
        {
            lastErr = 0;
            childStillInJob = false;
            if (string.IsNullOrEmpty(selfExe) || !File.Exists(selfExe) || CdpHelper.IsUnsafeReparsePoint(selfExe)) return false;
            StartupInfo si = new StartupInfo();
            si.cb = Marshal.SizeOf(typeof(StartupInfo));
            ProcessInformation pi;
            string cmdLine = QuoteArgStrict(selfExe) + (string.IsNullOrEmpty(arguments) ? "" : " " + arguments);
            string safeWork = !string.IsNullOrEmpty(workDir) ? workDir : (Path.GetDirectoryName(selfExe) ?? "");
            bool ok = CreateProcessW(selfExe, cmdLine, IntPtr.Zero, IntPtr.Zero, false, CreateBreakawayFromJob | CreateNewProcessGroup | CreateNoWindow, IntPtr.Zero, safeWork, ref si, out pi);
            if (!ok) { lastErr = Marshal.GetLastWin32Error(); return false; }
            try
            {
                // Detect nested-job partial breakaway where child starts and immediately fails closed with exit code 2.
                if (pi.hProcess != IntPtr.Zero && WaitForSingleObject(pi.hProcess, 1500) != WaitTimeout)
                {
                    uint childExit = 0;
                    if (GetExitCodeProcess(pi.hProcess, out childExit) && childExit == 2)
                    {
                        childStillInJob = true;
                        return false;
                    }
                }
                return true;
            }
            finally
            {
                if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
                if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
            }
        }

        private static bool TryRelaunchViaExplorerDesktopShell(string selfExe, string arguments, string workDir)
        {
            if (string.IsNullOrEmpty(selfExe) || !File.Exists(selfExe) || CdpHelper.IsUnsafeReparsePoint(selfExe)) return false;
            object shellWindows = null, desktop = null, doc = null, app = null;
            try
            {
                Type swType = Type.GetTypeFromCLSID(new Guid(ShellWindowsClsid));
                if (swType == null) return false;
                shellWindows = Activator.CreateInstance(swType);
                if (shellWindows == null) return false;
                object[] findArgs = new object[] { 0, Type.Missing, SwcDesktop, 0, SwfoNeedDispatch };
                ParameterModifier pm = new ParameterModifier(5);
                pm[3] = true;
                desktop = swType.InvokeMember("FindWindowSW", BindingFlags.InvokeMethod, null, shellWindows, findArgs, new ParameterModifier[] { pm }, null, null);
                if (desktop == null) return false;
                doc = desktop.GetType().InvokeMember("Document", BindingFlags.GetProperty, null, desktop, null);
                if (doc == null) return false;
                app = doc.GetType().InvokeMember("Application", BindingFlags.GetProperty, null, doc, null);
                if (app == null) return false;
                string safeWork = !string.IsNullOrEmpty(workDir) ? workDir : (Path.GetDirectoryName(selfExe) ?? "");
                app.GetType().InvokeMember("ShellExecute", BindingFlags.InvokeMethod, null, app, new object[] { selfExe, arguments ?? "", safeWork, "open", 0 });
                return true;
            }
            catch { return false; }
            finally
            {
                SafeReleaseCom(app);
                SafeReleaseCom(doc);
                SafeReleaseCom(desktop);
                SafeReleaseCom(shellWindows);
            }
        }

        private static bool TryEscape(string subArgs, string outFile, string workDir)
        {
            string selfExe = GetSelfExecutablePath();
            if (string.IsNullOrEmpty(selfExe)) return false;
            StringBuilder sb = new StringBuilder(subArgs);
            if (!string.IsNullOrEmpty(outFile)) sb.Append(" --out ").Append(QuoteArgStrict(Path.GetFullPath(outFile)));
            if (!string.IsNullOrEmpty(InstallerI18n.ExplicitLang)) sb.Append(" --lang ").Append(QuoteArgStrict(InstallerI18n.ExplicitLang));
            sb.Append(" --escaped");
            string childArgs = sb.ToString();
            string safeWork = !string.IsNullOrEmpty(workDir) ? workDir : Path.GetDirectoryName(selfExe);
            int winErr;
            bool childStillInJob;
            if (TryRelaunchViaBreakawayCreateProcess(selfExe, childArgs, safeWork, out winErr, out childStillInJob))
            {
                Log("[escape] Level 1 CreateProcessW(CREATE_BREAKAWAY_FROM_JOB) succeeded; delegating to --escaped child");
                return true;
            }
            if (winErr == ErrorAccessDenied || childStillInJob)
            {
                if (childStillInJob && !string.IsNullOrEmpty(outFile)) { try { if (File.Exists(outFile)) File.Delete(outFile); } catch { } }
                if (TryRelaunchViaExplorerDesktopShell(selfExe, childArgs, safeWork))
                {
                    Log("[escape] Level 2 desktop shell delegation succeeded (" + (childStillInJob ? "nested-job" : "err=5") + " fallback); delegating to --escaped child");
                    return true;
                }
            }
            Log("[escape] Refusing one-shot execution: failed to escape KILL_ON_JOB_CLOSE Job Object (CreateProcessW err=" + winErr + ", childStillInJob=" + childStillInJob + ")");
            return false;
        }

        private static bool EnforceChildEscapedJobGuard(bool escaped, string outFile)
        {
            if (escaped && NeedsJobEscape() && string.IsNullOrEmpty(Environment.GetEnvironmentVariable("NODE_TEST_CONTEXT")))
            {
                Log("[escape] Fail-Closed: --escaped child is still confined in KILL_ON_JOB_CLOSE Job Object");
                WriteResult(outFile, false, "escaped child still inside KILL_ON_JOB_CLOSE Job Object", null);
                return false;
            }
            return true;
        }

        [STAThread]
        private static int Main(string[] args)
        {
            int pickExit;
            if (FilePicker.TryHandleCli(args, out pickExit)) return pickExit;
            string mode = "watch", customDir = null, customPluginDir = null, archiveDirArg = null, taskFileArg = null, outFile = null, langArg = null;
            int? overridePort = null;
            bool showHelp = false, escaped = false;

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i], parsedLang;
                if (a == "--watch") mode = "watch";
                else if (a == "--once") mode = "once";
                else if (a == "--once-archive") mode = "once-archive";
                else if (a == "--once-relaunch") mode = "once-relaunch";
                else if (a == "--once-relaunch-prompt") mode = "once-relaunch-prompt";
                else if (a == "--remove") mode = "remove";
                else if (a == "--escaped") escaped = true;
                else if (a == "--help" || a == "-h" || a == "/?") showHelp = true;
                else if (InstallerI18n.TryParseLangArg(args, ref i, out parsedLang)) langArg = parsedLang;
                else if (a == "--no-native-daemon") _noNativeDaemon = true;
                else if (a == "--no-relaunch-prompt") _noRelaunchPrompt = true;
                else if (a == "--dir" && i + 1 < args.Length) customDir = args[++i];
                else if (a == "--plugin-dir" && i + 1 < args.Length) customPluginDir = args[++i];
                else if (a == "--archive-dir" && i + 1 < args.Length) archiveDirArg = args[++i];
                else if (a == "--task-file" && i + 1 < args.Length) taskFileArg = args[++i];
                else if (a == "--cdp-port" && i + 1 < args.Length) { int p; if (int.TryParse(args[++i], out p) && p > 0) overridePort = p; }
                else if (a == "--out" && i + 1 < args.Length) outFile = args[++i];
            }

            if (!string.IsNullOrEmpty(langArg)) InstallerI18n.SetPreferredLang(langArg);

            if (showHelp)
            {
                string helpText = BuildHelpText();
                if (!string.IsNullOrEmpty(outFile)) { try { File.WriteAllText(outFile, helpText, new UTF8Encoding(false)); } catch { } }
                else { try { Console.WriteLine(helpText); } catch { } }
                return 0;
            }

            _baseDir = Path.GetFullPath(string.IsNullOrEmpty(customDir) ? AppDomain.CurrentDomain.BaseDirectory : customDir).TrimEnd('\\', '/');
            if (!string.IsNullOrEmpty(customPluginDir)) _pluginDir = Path.GetFullPath(customPluginDir).TrimEnd('\\', '/');
            else if (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable("AG_PRISM_PLUGIN_DIR"))) _pluginDir = CdpHelper.GetDefaultNativePluginDir();
            else if (string.IsNullOrEmpty(customDir) || string.Equals(_baseDir, GetDefaultWatcherInstallDir(), StringComparison.OrdinalIgnoreCase)) _pluginDir = CdpHelper.GetDefaultNativePluginDir();
            else
            {
                string parentDir = Path.GetDirectoryName(_baseDir);
                string baseName = Path.GetFileName(_baseDir);
                _pluginDir = Path.Combine(string.IsNullOrEmpty(parentDir) ? _baseDir : parentDir, (string.IsNullOrEmpty(baseName) ? "agy-prism-studio" : baseName) + "-native-plugin");
            }
            _logFile = Path.Combine(_baseDir, "watch.log");
            _pidFile = Path.Combine(_baseDir, ".watch.pid");

            try
            {
                if (mode == "once") return RunOnceAsync(overridePort, outFile).GetAwaiter().GetResult();
                if (mode == "once-archive") return RunOnceArchiveAsync(archiveDirArg, customDir, customPluginDir, outFile, escaped).GetAwaiter().GetResult();
                if (mode == "once-relaunch") return RunOnceRelaunchAsync(taskFileArg, customDir, outFile, escaped).GetAwaiter().GetResult();
                if (mode == "once-relaunch-prompt") return RunOnceRelaunchPromptAsync(customDir, customPluginDir, outFile, escaped).GetAwaiter().GetResult();
                if (mode == "remove") return RunRemoveAsync(overridePort, outFile).GetAwaiter().GetResult();
                return RunWatchAsync(overridePort).GetAwaiter().GetResult();
            }
            catch (Exception ex) { Log("[!] Fatal error: " + ex.Message); WriteResult(outFile, false, ex.Message, null); return 1; }
        }

        private static void Log(string line)
        {
            if (string.IsNullOrEmpty(_logFile)) return;
            lock (LogLock)
            {
                try
                {
                    string dir = Path.GetDirectoryName(_logFile);
                    if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
                    if (CdpHelper.IsUnsafeReparsePoint(_logFile)) return;
                    FileInfo fi = new FileInfo(_logFile);
                    if (fi.Exists && fi.Length > 1024 * 1024) File.WriteAllText(_logFile, "", new UTF8Encoding(false));
                    string entry = string.Format("[{0}] {1}\n", DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"), line);
                    byte[] bytes = new UTF8Encoding(false).GetBytes(entry);
                    using (FileStream fs = new FileStream(_logFile, FileMode.Append, FileAccess.Write, FileShare.ReadWrite)) fs.Write(bytes, 0, bytes.Length);
                }
                catch { }
            }
        }

        private static void WriteResult(string outFile, bool ok, string message, List<string> pages)
        {
            if (string.IsNullOrEmpty(outFile)) return;
            try
            {
                JsonObj res = new JsonObj(StringComparer.Ordinal);
                res["ok"] = ok; res["message"] = message ?? "";
                if (pages != null) res["pages"] = pages;
                File.WriteAllText(outFile, MiniJson.Stringify(res, true), new UTF8Encoding(false));
            }
            catch { }
        }

        public static string GetDirHash(string dir) { return CdpHelper.ComputeHash(Path.GetFullPath(dir).TrimEnd('\\', '/').ToLowerInvariant()); }

        private static int? ReadPidFile()
        {
            try { int pid; if (File.Exists(_pidFile) && int.TryParse(File.ReadAllText(_pidFile, Encoding.UTF8).Trim(), out pid) && pid > 0) return pid; }
            catch { }
            return null;
        }

        private static void ReleasePidFile(int selfPid)
        {
            try
            {
                if (CdpHelper.IsUnsafeReparsePoint(_pidFile)) return;
                int? current = ReadPidFile();
                if (current.HasValue && current.Value == selfPid) File.Delete(_pidFile);
            }
            catch { }
        }

        private static async Task TryEvalOptionalAsync(CdpSession session, string expr)
        {
            if (!string.IsNullOrEmpty(expr)) { try { await session.EvaluateAsync(expr, false).ConfigureAwait(false); } catch { } }
        }

        private static async Task<string> ReplaceNewDocAsync(CdpSession session, string oldId, string newExpr)
        {
            await RuntimeChannelFallback.RemoveNewDocScriptAsync(session, oldId).ConfigureAwait(false);
            if (string.IsNullOrEmpty(newExpr)) return null;
            try { return await RuntimeChannelFallback.AddNewDocScriptAsync(session, newExpr).ConfigureAwait(false); }
            catch { return null; }
        }

        private static async Task SyncChannelAsync(CdpSession session, string expr, bool hadPrev, string removeExpr)
        {
            if (!string.IsNullOrEmpty(expr)) await TryEvalOptionalAsync(session, expr).ConfigureAwait(false);
            else if (hadPrev) await TryEvalOptionalAsync(session, removeExpr).ConfigureAwait(false);
        }

        private static async Task<int> RunOnceAsync(int? overridePort, string outFile)
        {
            PluginManifest manifest = PluginManifest.Load(_baseDir);
            int? port = CdpHelper.ReadPort(overridePort);
            if (!port.HasValue)
            {
                WriteResult(outFile, false, InstallerI18n.Tr("Không tìm thấy tệp cổng gỡ lỗi; Antigravity có thể chưa chạy", "Debug port file not found; Antigravity may not be running"), null);
                return 1;
            }
            List<CdpPageInfo> pages = await CdpHelper.ListPagesAsync(port.Value).ConfigureAwait(false);
            if (pages.Count == 0)
            {
                WriteResult(outFile, false, InstallerI18n.Tr("Không tìm thấy trang cửa sổ Antigravity nào", "No Antigravity window pages found"), null);
                return 1;
            }
            JsonObj onceCfg = CdpHelper.ReadConfig(_baseDir, manifest);
            string expr = CdpHelper.BuildInjectExpression(_baseDir, manifest);
            string omniExpr = CdpHelper.BuildOmniClientExpression(_baseDir, onceCfg);
            string inlineDiffExpr = CdpHelper.BuildInlineDiffExpression(_baseDir, onceCfg);
            Dictionary<string, string> runtimeChannelExprs = RuntimeChannelFallback.LoadEnabledExpressions(_baseDir, onceCfg);
            List<string> injectedTitles = new List<string>();
            for (int i = 0; i < pages.Count; i++)
            {
                CdpPageInfo page = pages[i];
                using (CdpSession session = await CdpSession.ConnectAsync(page.WebSocketDebuggerUrl, 4000).ConfigureAwait(false))
                {
                    await session.EvaluateAsync(expr, false).ConfigureAwait(false);
                    await TryEvalOptionalAsync(session, omniExpr).ConfigureAwait(false);
                    await TryEvalOptionalAsync(session, inlineDiffExpr).ConfigureAwait(false);
                    await RuntimeChannelFallback.EvaluateOnceAsync(session, runtimeChannelExprs).ConfigureAwait(false);
                    injectedTitles.Add(CdpHelper.ShortTitle(page));
                }
            }
            WriteResult(outFile, true, "injected " + injectedTitles.Count + " page(s)", injectedTitles);
            return 0;
        }

        private static async Task<int> RunOnceArchiveAsync(string archiveDirArg, string customDir, string customPluginDir, string outFile, bool escaped)
        {
            if (!string.IsNullOrEmpty(archiveDirArg))
            {
                string fullArchive = Path.GetFullPath(archiveDirArg).TrimEnd('\\', '/');
                if (CdpHelper.IsUnsafeReparsePoint(fullArchive))
                {
                    WriteResult(outFile, false, "unsafe archive dir (reparse point)", null);
                    return 1;
                }
                _archiveDirOverride = fullArchive;
            }
            if (!escaped && NeedsJobEscape())
            {
                StringBuilder sb = new StringBuilder("--once-archive");
                if (!string.IsNullOrEmpty(_archiveDirOverride)) sb.Append(" --archive-dir ").Append(QuoteArgStrict(_archiveDirOverride));
                if (!string.IsNullOrEmpty(customDir)) sb.Append(" --dir ").Append(QuoteArgStrict(Path.GetFullPath(customDir)));
                if (!string.IsNullOrEmpty(customPluginDir)) sb.Append(" --plugin-dir ").Append(QuoteArgStrict(Path.GetFullPath(customPluginDir)));
                if (TryEscape(sb.ToString(), outFile, _baseDir)) return 0;
                WriteResult(outFile, false, "failed to escape KILL_ON_JOB_CLOSE Job Object", null);
                return 2;
            }
            if (!EnforceChildEscapedJobGuard(escaped, outFile)) return 2;

            using (ManualResetEventSlim exitEvent = new ManualResetEventSlim(false))
            using (Timer watchdog = StartHardWatchdog(exitEvent, OneShotWatchdogMs))
            {
                string ad = GetConversationsArchiveDir();
                if (string.IsNullOrEmpty(ad) || !Directory.Exists(ad) || CdpHelper.IsUnsafeReparsePoint(ad))
                {
                    WriteResult(outFile, false, "archive dir missing or unsafe", null);
                    return 1;
                }
                string claimedPath = null;
                DateTime claimDeadline = DateTime.UtcNow.AddMilliseconds(5000);
                while (DateTime.UtcNow < claimDeadline && !exitEvent.IsSet)
                {
                    string pp = Path.Combine(ad, ".archive-task-pending.json");
                    if (File.Exists(pp) && CdpHelper.IsUnsafeReparsePoint(pp))
                    {
                        WriteResult(outFile, false, "unsafe pending archive file (reparse point)", null);
                        return 1;
                    }
                    claimedPath = TryClaimPendingArchiveFile();
                    if (!string.IsNullOrEmpty(claimedPath)) break;
                    await Task.Delay(100).ConfigureAwait(false);
                }
                if (string.IsNullOrEmpty(claimedPath))
                {
                    WriteResult(outFile, false, "no pending archive task found", null);
                    return 1;
                }
                int ec; bool to; string err;
                bool started = RunClaimedArchiveTaskCore(claimedPath, exitEvent, 180000, out ec, out to, out err);
                if (!started) { WriteResult(outFile, false, err ?? "archive launch failed", null); return 1; }
                if (to) { WriteResult(outFile, false, "archive task timed out", null); return 1; }
                WriteResult(outFile, ec == 0, "archive exitCode=" + ec, null);
                return ec == 0 ? 0 : 1;
            }
        }

        private static async Task<int> RunRemoveAsync(int? overridePort, string outFile)
        {
            PluginManifest manifest = PluginManifest.Load(_baseDir);
            StopRunningWatcherInDir(_baseDir);
            int? port = CdpHelper.ReadPort(overridePort);
            List<string> cleaned = new List<string>();
            if (port.HasValue)
            {
                try
                {
                    List<CdpPageInfo> pages = await CdpHelper.ListPagesAsync(port.Value).ConfigureAwait(false);
                    for (int i = 0; i < pages.Count; i++)
                    {
                        try
                        {
                            using (CdpSession session = await CdpSession.ConnectAsync(pages[i].WebSocketDebuggerUrl, 3000).ConfigureAwait(false))
                            {
                                await session.EvaluateAsync(manifest.RemoveExpression, false).ConfigureAwait(false);
                                cleaned.Add(CdpHelper.ShortTitle(pages[i]));
                            }
                        }
                        catch { }
                    }
                }
                catch { }
            }
            WriteResult(outFile, true, "removed from " + cleaned.Count + " page(s)", cleaned);
            return 0;
        }

        private static void StopRunningWatcherInDir(string dir)
        {
            string hash = GetDirHash(dir);
            try { using (EventWaitHandle stopEvt = EventWaitHandle.OpenExisting("Local\\AgyPrismStudioStop_" + hash)) stopEvt.Set(); } catch { }
            string pidFile = Path.Combine(dir, ".watch.pid");
            int? pid = null;
            try { int p; if (File.Exists(pidFile) && int.TryParse(File.ReadAllText(pidFile, Encoding.UTF8).Trim(), out p) && p > 0) pid = p; }
            catch { }
            if (pid.HasValue && pid.Value != Process.GetCurrentProcess().Id)
            {
                try
                {
                    using (Process proc = Process.GetProcessById(pid.Value))
                    {
                        if (!proc.WaitForExit(1500) && CdpHelper.IsExpectedPrismDaemonProcess(proc)) { proc.Kill(); proc.WaitForExit(1500); }
                    }
                }
                catch { }
            }
            try { if (File.Exists(pidFile)) File.Delete(pidFile); } catch { }
        }

        private static bool IsWatchedHotReloadFile(string relativeName)
        {
            if (string.IsNullOrEmpty(relativeName)) return false;
            string norm = relativeName.Replace('\\', '/');
            if (norm.StartsWith(".", StringComparison.Ordinal) || norm.IndexOf("/.", StringComparison.Ordinal) >= 0) return false;
            if (norm.StartsWith("vendor/inline-diff/", StringComparison.OrdinalIgnoreCase) && norm.EndsWith(".js", StringComparison.OrdinalIgnoreCase)) return true;
            if (RuntimeChannelFallback.IsRuntimeChannelFile(norm)) return true;
            return norm.EndsWith(".css", StringComparison.OrdinalIgnoreCase) || norm.EndsWith(".js", StringComparison.OrdinalIgnoreCase) || norm.EndsWith(".json", StringComparison.OrdinalIgnoreCase);
        }

        private static async Task<int> RunWatchAsync(int? overridePort)
        {
            string dirHash = GetDirHash(_baseDir);
            bool createdNew;
            using (Mutex mutex = new Mutex(true, "Local\\AgyPrismStudioWatcher_" + dirHash, out createdNew))
            {
                if (!createdNew) return 0;

                int selfPid = Process.GetCurrentProcess().Id;
                for (int pidTry = 0; pidTry < 4; pidTry++)
                {
                    try
                    {
                        if (CdpHelper.IsUnsafeReparsePoint(_pidFile)) break;
                        CdpHelper.ClearReadOnlyAndHiddenAttributes(_pidFile);
                        File.WriteAllText(_pidFile, selfPid.ToString(), new UTF8Encoding(false));
                        break;
                    }
                    catch { if (pidTry < 3) Thread.Sleep(80 * (pidTry + 1)); }
                }
                CdpHelper.WriteWatcherStateFile(_pluginDir, _pidFile, _baseDir);
                try { if (!CdpHelper.IsUnsafeReparsePoint(_logFile)) { CdpHelper.ClearReadOnlyAndHiddenAttributes(_logFile); File.WriteAllText(_logFile, "", new UTF8Encoding(false)); } } catch { }

                PluginManifest manifest = PluginManifest.Load(_baseDir);
                Log(InstallerI18n.TrFormat(
                    "[*] Watcher AGY Prism Studio (agy-prism-studio) đã khởi chạy (PID {0}), kiểm tra cửa sổ mỗi 2 giây",
                    "[*] AGY Prism Studio (agy-prism-studio) watcher started (PID {0}), polling windows every 2s",
                    selfPid
                ));

                // Lazy-load fallback scripts only when native daemon is offline and watcher takes over.
                string currentExpr = "", currentOmniExpr = "", currentInlineDiffExpr = "";
                Dictionary<string, string> currentRuntimeChannels = new Dictionary<string, string>(StringComparer.Ordinal);
                bool fallbackScriptsLoaded = false;
                object exprLock = new object();
                Action ensureFallbackScriptsLoaded = () =>
                {
                    lock (exprLock)
                    {
                        if (fallbackScriptsLoaded) return;
                        manifest = PluginManifest.Load(_baseDir);
                        JsonObj cfg = CdpHelper.ReadConfig(_baseDir, manifest);
                        currentExpr = CdpHelper.BuildInjectExpression(_baseDir, manifest);
                        currentOmniExpr = CdpHelper.BuildOmniClientExpression(_baseDir, cfg);
                        currentInlineDiffExpr = CdpHelper.BuildInlineDiffExpression(_baseDir, cfg);
                        currentRuntimeChannels = RuntimeChannelFallback.LoadEnabledExpressions(_baseDir, cfg);
                        fallbackScriptsLoaded = true;
                    }
                };
                ConcurrentDictionary<string, AttachedEntry> attached = new ConcurrentDictionary<string, AttachedEntry>(StringComparer.Ordinal);
                ManualResetEventSlim exitEvent = new ManualResetEventSlim(false);
                EventWaitHandle stopSignal = new EventWaitHandle(false, EventResetMode.ManualReset, "Local\\AgyPrismStudioStop_" + dirHash);
                ThreadPool.RegisterWaitForSingleObject(stopSignal, (state, timedOut) => exitEvent.Set(), null, -1, true);
                AppDomain.CurrentDomain.ProcessExit += (s, e) => { exitEvent.Set(); ReleasePidFile(selfPid); };

                Func<AttachedEntry, bool, Task> syncBindingsAsync = async (entry, enable) =>
                {
                    if (entry == null || entry.Session == null || entry.Session.IsClosed) return;
                    string bName;
                    lock (exprLock) { bName = manifest.SettingBinding; }
                    if (enable)
                    {
                        if (Interlocked.CompareExchange(ref entry.BindingsAdded, 1, 0) != 0) return;
                        try
                        {
                            await entry.Session.SendAsync("Runtime.addBinding", new JsonObj(StringComparer.Ordinal) { { "name", bName } }, 5000).ConfigureAwait(false);
                            if (!string.Equals(bName, "__agClaudeStyleSetting", StringComparison.Ordinal))
                            {
                                try { await entry.Session.SendAsync("Runtime.addBinding", new JsonObj(StringComparer.Ordinal) { { "name", "__agClaudeStyleSetting" } }, 5000).ConfigureAwait(false); } catch { }
                            }
                        }
                        catch { Interlocked.Exchange(ref entry.BindingsAdded, 0); throw; }
                    }
                    else
                    {
                        Interlocked.Exchange(ref entry.BindingsAdded, 0);
                        string[] names = string.Equals(bName, "__agClaudeStyleSetting", StringComparison.Ordinal) ? new string[] { bName } : new string[] { bName, "__agClaudeStyleSetting" };
                        for (int bi = 0; bi < names.Length; bi++)
                        {
                            try { await entry.Session.SendAsync("Runtime.removeBinding", new JsonObj(StringComparer.Ordinal) { { "name", names[bi] } }, 3000).ConfigureAwait(false); } catch { }
                        }
                    }
                };

                Func<AttachedEntry, string, string, string, Dictionary<string, string>, Task<JsonObj>> applyAsync = async (entry, exprToUse, omniExprToUse, inlineDiffExprToUse, runtimeChannelsToUse) =>
                {
                    entry.ScriptId = await ReplaceNewDocAsync(entry.Session, entry.ScriptId, exprToUse).ConfigureAwait(false);
                    object evalVal = await entry.Session.EvaluateAsync(exprToUse, false).ConfigureAwait(false);
                    JsonObj evalDict = evalVal as JsonObj;
                    object statusVal;
                    if (evalDict != null && evalDict.TryGetValue("status", out statusVal) && string.Equals(statusVal as string, "skipped-non-host", StringComparison.Ordinal))
                    {
                        entry.HostVerified = false;
                        await syncBindingsAsync(entry, false).ConfigureAwait(false);
                        entry.ScriptId = await ReplaceNewDocAsync(entry.Session, entry.ScriptId, null).ConfigureAwait(false);
                        entry.OmniScriptId = await ReplaceNewDocAsync(entry.Session, entry.OmniScriptId, null).ConfigureAwait(false);
                        entry.InlineDiffScriptId = await ReplaceNewDocAsync(entry.Session, entry.InlineDiffScriptId, null).ConfigureAwait(false);
                        await RuntimeChannelFallback.RemoveAllScriptsAsync(entry.Session, entry.RuntimeChannelScriptIds).ConfigureAwait(false);
                        return evalDict;
                    }
                    entry.HostVerified = true;
                    await syncBindingsAsync(entry, true).ConfigureAwait(false);

                    bool hadOmni = !string.IsNullOrEmpty(entry.OmniScriptId);
                    entry.OmniScriptId = await ReplaceNewDocAsync(entry.Session, entry.OmniScriptId, omniExprToUse).ConfigureAwait(false);
                    await SyncChannelAsync(entry.Session, omniExprToUse, hadOmni, CdpHelper.OmniRemoveExpression).ConfigureAwait(false);

                    bool hadInlineDiff = !string.IsNullOrEmpty(entry.InlineDiffScriptId);
                    entry.InlineDiffScriptId = await ReplaceNewDocAsync(entry.Session, entry.InlineDiffScriptId, inlineDiffExprToUse).ConfigureAwait(false);
                    await SyncChannelAsync(entry.Session, inlineDiffExprToUse, hadInlineDiff, CdpHelper.InlineDiffRemoveExpression).ConfigureAwait(false);

                    HashSet<string> prevRuntimeIds = new HashSet<string>(StringComparer.Ordinal);
                    await RuntimeChannelFallback.SyncNewDocScriptsAsync(entry.Session, entry.RuntimeChannelScriptIds, runtimeChannelsToUse, prevRuntimeIds).ConfigureAwait(false);
                    await RuntimeChannelFallback.EvaluateSyncedAsync(entry.Session, _baseDir, runtimeChannelsToUse, prevRuntimeIds).ConfigureAwait(false);
                    return evalDict;
                };

                Func<CdpPageInfo, Task> attachAsync = async (page) =>
                {
                    if (!attached.TryAdd(page.Id, null)) return;
                    CdpSession session = null;
                    try
                    {
                        session = await CdpSession.ConnectAsync(page.WebSocketDebuggerUrl, 4000).ConfigureAwait(false);
                        AttachedEntry entry = new AttachedEntry { Session = session, Title = CdpHelper.ShortTitle(page) };
                        attached[page.Id] = entry;
                        session.OnClose = () =>
                        {
                            AttachedEntry ignored;
                            attached.TryRemove(page.Id, out ignored);
                            Log(InstallerI18n.TrFormat("[-] Cửa sổ đã đóng: {0}", "[-] Window closed: {0}", entry.Title));
                        };
                        session.On("Runtime.executionContextCreated", (cp) =>
                        {
                            object ctxObj;
                            if (cp == null || !cp.TryGetValue("context", out ctxObj) || !(ctxObj is JsonObj)) return;
                            JsonObj ctxDict = (JsonObj)ctxObj;
                            object idObj;
                            if (!ctxDict.TryGetValue("id", out idObj) || idObj == null) return;
                            long cid;
                            try { cid = Convert.ToInt64(idObj); } catch { return; }
                            FrameContextMeta meta = new FrameContextMeta { IsDefault = false, ContextType = "", FrameId = "" };
                            object auxObj;
                            if (ctxDict.TryGetValue("auxData", out auxObj) && auxObj is JsonObj)
                            {
                                JsonObj aux = (JsonObj)auxObj;
                                object fid, defObj, tObj;
                                if (aux.TryGetValue("frameId", out fid) && fid is string) meta.FrameId = (string)fid;
                                if (aux.TryGetValue("isDefault", out defObj) && defObj is bool) meta.IsDefault = (bool)defObj;
                                if (aux.TryGetValue("type", out tObj) && tObj is string) meta.ContextType = (string)tObj;
                                else if (meta.IsDefault) meta.ContextType = "default";
                            }
                            entry.ContextFrames[cid] = meta;
                        });
                        session.On("Runtime.executionContextDestroyed", (dp) =>
                        {
                            object idObj;
                            if (dp == null || !dp.TryGetValue("executionContextId", out idObj) || idObj == null) return;
                            try
                            {
                                FrameContextMeta removedMeta;
                                if (entry.ContextFrames.TryRemove(Convert.ToInt64(idObj), out removedMeta) &&
                                    removedMeta != null && removedMeta.IsDefault &&
                                    string.Equals(removedMeta.ContextType, "default", StringComparison.Ordinal) &&
                                    !string.IsNullOrEmpty(entry.MainFrameId) &&
                                    string.Equals(removedMeta.FrameId, entry.MainFrameId, StringComparison.Ordinal))
                                {
                                    entry.HostVerified = false;
                                }
                            }
                            catch { }
                        });
                        session.On("Runtime.executionContextsCleared", (cp) =>
                        {
                            entry.ContextFrames.Clear();
                            entry.HostVerified = false;
                            Task.Run(async () => { try { await syncBindingsAsync(entry, false).ConfigureAwait(false); } catch { } });
                        });
                        session.On("Page.frameNavigated", (fp) =>
                        {
                            object fObj;
                            if (fp == null || !fp.TryGetValue("frame", out fObj) || !(fObj is JsonObj)) return;
                            JsonObj fDict = (JsonObj)fObj;
                            object parentObj, fidObj;
                            bool hasParent = fDict.TryGetValue("parentId", out parentObj) && parentObj is string && !string.IsNullOrEmpty((string)parentObj);
                            if (!hasParent && fDict.TryGetValue("id", out fidObj) && fidObj is string && !string.IsNullOrEmpty((string)fidObj))
                            {
                                entry.MainFrameId = (string)fidObj;
                                entry.HasFrameTree = true;
                                entry.HostVerified = false;
                                Task.Run(async () => { try { await syncBindingsAsync(entry, false).ConfigureAwait(false); } catch { } });
                            }
                        });
                        session.On("Page.loadEventFired", (lp) =>
                        {
                            if (entry.HostVerified || entry.Session == null || entry.Session.IsClosed) return;
                            Task.Run(async () =>
                            {
                                try
                                {
                                    string eS, oS, iS;
                                    Dictionary<string, string> rS;
                                    lock (exprLock) { eS = currentExpr; oS = currentOmniExpr; iS = currentInlineDiffExpr; rS = currentRuntimeChannels; }
                                    if (!string.IsNullOrEmpty(eS)) await applyAsync(entry, eS, oS, iS, rS).ConfigureAwait(false);
                                }
                                catch { }
                            });
                        });

                        await session.SendAsync("Page.enable", null, 5000).ConfigureAwait(false);
                        try
                        {
                            JsonObj ftRes = await session.SendAsync("Page.getFrameTree", null, 3000).ConfigureAwait(false);
                            object ftObj, topObj, topIdObj;
                            if (ftRes != null && ftRes.TryGetValue("frameTree", out ftObj) && ftObj is JsonObj &&
                                ((JsonObj)ftObj).TryGetValue("frame", out topObj) && topObj is JsonObj &&
                                ((JsonObj)topObj).TryGetValue("id", out topIdObj) && topIdObj is string && !string.IsNullOrEmpty((string)topIdObj))
                            {
                                entry.MainFrameId = (string)topIdObj;
                                entry.HasFrameTree = true;
                            }
                        }
                        catch { }

                        session.On("Runtime.bindingCalled", (p) =>
                        {
                            if (!entry.IsTrustedMainFrameBinding(p)) return;
                            object bNameObj, payloadObj;
                            if (!p.TryGetValue("name", out bNameObj)) return;
                            string bName = bNameObj as string;
                            if (!string.Equals(bName, manifest.SettingBinding, StringComparison.Ordinal) &&
                                !string.Equals(bName, "__agClaudeStyleSetting", StringComparison.Ordinal)) return;
                            if (!p.TryGetValue("payload", out payloadObj) || !(payloadObj is string)) return;
                            string payloadStr = (string)payloadObj;
                            if (payloadStr.Length > 8192) return;
                            try
                            {
                                JsonObj kv = MiniJson.ParseObject(payloadStr);
                                object actObj, entriesObj;
                                if (kv.TryGetValue("action", out actObj) &&
                                    string.Equals(actObj as string, "patch-batch", StringComparison.Ordinal) &&
                                    kv.TryGetValue("entries", out entriesObj) && entriesObj is JsonObj)
                                {
                                    JsonObj entriesDict = (JsonObj)entriesObj;
                                    if (CdpHelper.UpdateConfigBatch(_baseDir, manifest, entriesDict))
                                    {
                                        if (!string.IsNullOrEmpty(_pluginDir) && Directory.Exists(_pluginDir))
                                        {
                                            try { CdpHelper.UpdateConfigBatch(_pluginDir, manifest, entriesDict); } catch { }
                                        }
                                        Log(InstallerI18n.TrFormat("[⚙] Đã lưu hàng loạt cài đặt ({0} mục)", "[⚙] Batch settings saved ({0} item(s))", entriesDict.Count));
                                    }
                                    return;
                                }
                                object kObj, vObj;
                                if (kv.TryGetValue("key", out kObj) && kObj is string && kv.TryGetValue("value", out vObj))
                                {
                                    string key = (string)kObj;
                                    if (CdpHelper.UpdateConfigSetting(_baseDir, manifest, key, vObj))
                                    {
                                        if (!string.IsNullOrEmpty(_pluginDir) && Directory.Exists(_pluginDir))
                                        {
                                            try { CdpHelper.UpdateConfigSetting(_pluginDir, manifest, key, vObj); } catch { }
                                        }
                                        Log(InstallerI18n.TrFormat("[⚙] Đã lưu cài đặt: {0} = {1}", "[⚙] Setting saved: {0} = {1}", key, MiniJson.Stringify(vObj, false)));
                                    }
                                }
                            }
                            catch { }
                        });

                        await session.SendAsync("Runtime.enable", null, 5000).ConfigureAwait(false);
                        ensureFallbackScriptsLoaded();
                        string exprSnap, omniSnap, diffSnap;
                        Dictionary<string, string> rtSnap;
                        lock (exprLock) { exprSnap = currentExpr; omniSnap = currentOmniExpr; diffSnap = currentInlineDiffExpr; rtSnap = currentRuntimeChannels; }
                        JsonObj res = await applyAsync(entry, exprSnap, omniSnap, diffSnap, rtSnap).ConfigureAwait(false);
                        string status = (res != null && res.ContainsKey("status")) ? Convert.ToString(res["status"]) : "ok";
                        Log(InstallerI18n.TrFormat("[✓] Đã nạp agy-prism-studio: {0} ({1})", "[✓] Injected agy-prism-studio: {0} ({1})", entry.Title, status));
                    }
                    catch (Exception ex)
                    {
                        AttachedEntry removed;
                        if (attached.TryRemove(page.Id, out removed) && removed != null && removed.Session != null) { try { removed.Session.Close(); } catch { } }
                        if (session != null) { try { session.Close(); } catch { } }
                        Log(InstallerI18n.TrFormat("[!] Nạp thất bại, sẽ thử lại: {0} — {1}", "[!] Injection failed, will retry: {0} — {1}", CdpHelper.ShortTitle(page), ex.Message));
                    }
                };

                Timer reloadTimer = null;
                string pendingFilename = null;
                object timerLock = new object();
                FileSystemWatcher fsw = null;
                try
                {
                    fsw = new FileSystemWatcher(_baseDir) { IncludeSubdirectories = true, NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.CreationTime };
                    FileSystemEventHandler onFsChange = (sender, e) =>
                    {
                        string name = e.Name;
                        if (!IsWatchedHotReloadFile(name)) return;
                        bool skipStandbyReload;
                        lock (exprLock) { skipStandbyReload = !fallbackScriptsLoaded && attached.IsEmpty; }
                        if (skipStandbyReload) return;
                        lock (timerLock)
                        {
                            pendingFilename = name;
                            if (reloadTimer == null)
                            {
                                reloadTimer = new Timer(async (_) =>
                                {
                                    string changedName;
                                    lock (timerLock) { changedName = pendingFilename; }
                                    try
                                    {
                                        manifest = PluginManifest.Load(_baseDir);
                                        JsonObj nextCfg = CdpHelper.ReadConfig(_baseDir, manifest);
                                        string nextExpr = CdpHelper.BuildInjectExpression(_baseDir, manifest);
                                        string nextOmniExpr = CdpHelper.BuildOmniClientExpression(_baseDir, nextCfg);
                                        string nextInlineDiffExpr = CdpHelper.BuildInlineDiffExpression(_baseDir, nextCfg);
                                        Dictionary<string, string> nextRuntimeChannels = RuntimeChannelFallback.LoadEnabledExpressions(_baseDir, nextCfg);
                                        string fastCfgExpr = string.Equals(Path.GetFileName(changedName ?? ""), "config.json", StringComparison.OrdinalIgnoreCase)
                                            ? CdpHelper.BuildConfigRefreshExpression(_baseDir, manifest)
                                            : null;
                                        string prevOmniExpr, prevInlineDiffExpr;
                                        Dictionary<string, string> prevRuntimeChannels;
                                        lock (exprLock)
                                        {
                                            prevOmniExpr = currentOmniExpr; prevInlineDiffExpr = currentInlineDiffExpr; prevRuntimeChannels = currentRuntimeChannels;
                                            currentExpr = nextExpr; currentOmniExpr = nextOmniExpr; currentInlineDiffExpr = nextInlineDiffExpr; currentRuntimeChannels = nextRuntimeChannels;
                                            fallbackScriptsLoaded = true;
                                        }
                                        int n = 0;
                                        foreach (KeyValuePair<string, AttachedEntry> kv in attached)
                                        {
                                            AttachedEntry entry = kv.Value;
                                            if (entry == null) continue;
                                            try
                                            {
                                                if (!string.IsNullOrEmpty(fastCfgExpr) && entry.HostVerified)
                                                {
                                                    entry.ScriptId = await ReplaceNewDocAsync(entry.Session, entry.ScriptId, nextExpr).ConfigureAwait(false);
                                                    bool hadOmni = !string.IsNullOrEmpty(entry.OmniScriptId) || !string.IsNullOrEmpty(prevOmniExpr);
                                                    entry.OmniScriptId = await ReplaceNewDocAsync(entry.Session, entry.OmniScriptId, nextOmniExpr).ConfigureAwait(false);
                                                    bool hadInlineDiff = !string.IsNullOrEmpty(entry.InlineDiffScriptId) || !string.IsNullOrEmpty(prevInlineDiffExpr);
                                                    entry.InlineDiffScriptId = await ReplaceNewDocAsync(entry.Session, entry.InlineDiffScriptId, nextInlineDiffExpr).ConfigureAwait(false);
                                                    HashSet<string> prevRuntimeIds = new HashSet<string>(StringComparer.Ordinal);
                                                    if (prevRuntimeChannels != null) { foreach (string pk in prevRuntimeChannels.Keys) prevRuntimeIds.Add(pk); }
                                                    await RuntimeChannelFallback.SyncNewDocScriptsAsync(entry.Session, entry.RuntimeChannelScriptIds, nextRuntimeChannels, prevRuntimeIds).ConfigureAwait(false);
                                                    JsonObj fastRes = await entry.Session.EvaluateAsync(fastCfgExpr, false).ConfigureAwait(false) as JsonObj;
                                                    object refVal;
                                                    if (!(fastRes != null && fastRes.TryGetValue("refreshed", out refVal) && refVal is bool && (bool)refVal))
                                                    {
                                                        await entry.Session.EvaluateAsync(nextExpr, false).ConfigureAwait(false);
                                                    }
                                                    await SyncChannelAsync(entry.Session, nextOmniExpr, hadOmni, CdpHelper.OmniRemoveExpression).ConfigureAwait(false);
                                                    await SyncChannelAsync(entry.Session, nextInlineDiffExpr, hadInlineDiff, CdpHelper.InlineDiffRemoveExpression).ConfigureAwait(false);
                                                    await RuntimeChannelFallback.EvaluateSyncedAsync(entry.Session, _baseDir, nextRuntimeChannels, prevRuntimeIds).ConfigureAwait(false);
                                                    n++;
                                                }
                                                else
                                                {
                                                    await applyAsync(entry, nextExpr, nextOmniExpr, nextInlineDiffExpr, nextRuntimeChannels).ConfigureAwait(false);
                                                    n++;
                                                }
                                            }
                                            catch { }
                                        }
                                        Log(InstallerI18n.TrFormat("[↻] {0} đã thay đổi; đã nạp nóng {1} cửa sổ", "[↻] {0} changed; hot-reloaded {1} window(s)", changedName, n));
                                    }
                                    catch (Exception ex) { Log(InstallerI18n.TrFormat("[!] Đọc tệp thất bại: {0}", "[!] Failed to read file: {0}", ex.Message)); }
                                }, null, 180, Timeout.Infinite);
                            }
                            else reloadTimer.Change(180, Timeout.Infinite);
                        }
                    };
                    fsw.Changed += onFsChange; fsw.Created += onFsChange; fsw.Renamed += (s, e) => onFsChange(s, e);
                    fsw.EnableRaisingEvents = true;
                }
                catch { }

                int? lastPort = null, lastLoggedStalePort = null, consecutiveProbePort = null;
                int consecutiveProbeFailures = 0, exitArchiveInFlight = 0;
                HashSet<string> promptedHostKeysInProcess = new HashSet<string>(StringComparer.Ordinal);
                bool yieldingToDaemon = false, hadLiveHost = false;
                Interlocked.Exchange(ref _manualArchiveInFlight, 0);
                long lastDaemonBootTick = 0L, lastShortcutCheckTick = 0L;
                string defaultWatcherDir = GetDefaultWatcherInstallDir();
                string shortcutStateDir = !string.IsNullOrEmpty(_pluginDir) ? _pluginDir : _baseDir;
                Action closeAllAttached = () =>
                {
                    foreach (KeyValuePair<string, AttachedEntry> kv in attached)
                    {
                        AttachedEntry oldEntry;
                        if (attached.TryRemove(kv.Key, out oldEntry) && oldEntry != null && oldEntry.Session != null) { try { oldEntry.Session.Close(); } catch { } }
                    }
                };
                try
                {
                    while (!exitEvent.IsSet)
                    {
                        try
                        {
                            long loopTick = Environment.TickCount & int.MaxValue;
                            if (lastShortcutCheckTick == 0L || Math.Abs(loopTick - lastShortcutCheckTick) >= 45000L)
                            {
                                lastShortcutCheckTick = loopTick;
                                CdpHelper.EnsureAntigravityShortcutsOptIn(_baseDir, defaultWatcherDir, shortcutStateDir, Log);
                            }
                            bool hasActiveAttached = false;
                            foreach (KeyValuePair<string, AttachedEntry> kv in attached)
                            {
                                if (kv.Value != null && kv.Value.Session != null && !kv.Value.Session.IsClosed) { hasActiveAttached = true; break; }
                            }
                            int? previewRawPort = CdpHelper.ReadPort(overridePort);
                            if (!previewRawPort.HasValue || (consecutiveProbePort.HasValue && consecutiveProbePort.Value != previewRawPort.Value))
                            {
                                consecutiveProbeFailures = 0; consecutiveProbePort = previewRawPort;
                            }

                            TryClaimAndStartPendingArchiveTask(exitEvent);

                            bool nativeAlive = !string.IsNullOrEmpty(_pluginDir) && CdpHelper.IsNativeDaemonAlive(_pluginDir);
                            ActivePortProbeResult portProbe = null;
                            if (!nativeAlive)
                            {
                                portProbe = await CdpHelper.ProbeActivePortAsync(overridePort, hasActiveAttached, consecutiveProbeFailures).ConfigureAwait(false);
                                if (!_noNativeDaemon && !string.IsNullOrEmpty(_pluginDir) && !ShouldSuppressNativeDaemonRespawn())
                                {
                                    long nowTick = Environment.TickCount & int.MaxValue;
                                    if ((lastDaemonBootTick == 0L || Math.Abs(nowTick - lastDaemonBootTick) >= 6000L) && portProbe.LivePort.HasValue)
                                    {
                                        lastDaemonBootTick = nowTick;
                                        if (CdpHelper.EnsureNativeDaemonRunning(_pluginDir, overridePort, null, Log))
                                        {
                                            // Wait up to 1.5s for daemon lock.
                                            for (int waitIdx = 0; waitIdx < 10 && !exitEvent.IsSet; waitIdx++)
                                            {
                                                if (CdpHelper.IsNativeDaemonAlive(_pluginDir)) break;
                                                exitEvent.Wait(150);
                                            }
                                            nativeAlive = true;
                                        }
                                    }
                                }
                            }
                            if (nativeAlive)
                            {
                                if (!hadLiveHost && previewRawPort.HasValue)
                                {
                                    try { if (await CdpHelper.IsPortAliveAsync(previewRawPort.Value, 600).ConfigureAwait(false)) hadLiveHost = true; } catch { }
                                }
                                try
                                {
                                    string pCfg = Path.Combine(_pluginDir, "config.json"), bCfg = Path.Combine(_baseDir, "config.json");
                                    if (File.Exists(pCfg) && !CdpHelper.IsUnsafeReparsePoint(pCfg) && !CdpHelper.IsUnsafeReparsePoint(bCfg) &&
                                        (!File.Exists(bCfg) || File.GetLastWriteTimeUtc(pCfg) > File.GetLastWriteTimeUtc(bCfg)))
                                    {
                                        CdpHelper.ClearReadOnlyAndHiddenAttributes(bCfg);
                                        File.Copy(pCfg, bCfg, true);
                                    }
                                }
                                catch { }
                                if (!yieldingToDaemon || attached.Count > 0)
                                {
                                    closeAllAttached(); lastPort = null; lastLoggedStalePort = null; consecutiveProbeFailures = 0; consecutiveProbePort = null;
                                    if (!yieldingToDaemon)
                                    {
                                        yieldingToDaemon = true;
                                        Log(InstallerI18n.Tr("[~] Đã phát hiện daemon nền cục bộ; Watcher chuyển sang chế độ dự phòng", "[~] Local background daemon detected; Watcher entering standby mode"));
                                    }
                                }
                                exitEvent.Wait(750);
                                continue;
                            }
                            if (yieldingToDaemon)
                            {
                                yieldingToDaemon = false;
                                Log(InstallerI18n.Tr("[+] Daemon nền cục bộ ngoại tuyến; Watcher tiếp quản nạp trực tiếp", "[+] Local background daemon offline; Watcher taking over live injection"));
                            }

                            if (portProbe == null) portProbe = await CdpHelper.ProbeActivePortAsync(overridePort, hasActiveAttached, consecutiveProbeFailures).ConfigureAwait(false);
                            if (portProbe.LivePort.HasValue) { consecutiveProbeFailures = 0; consecutiveProbePort = portProbe.LivePort; }
                            else if (portProbe.RawPort.HasValue) { consecutiveProbePort = portProbe.RawPort; consecutiveProbeFailures = portProbe.ConsecutiveFailures; }
                            else { consecutiveProbeFailures = 0; consecutiveProbePort = null; }

                            if (portProbe.IsStalePort && portProbe.RawPort.HasValue)
                            {
                                if (!lastLoggedStalePort.HasValue || lastLoggedStalePort.Value != portProbe.RawPort.Value)
                                {
                                    lastLoggedStalePort = portProbe.RawPort.Value;
                                    Log(InstallerI18n.TrFormat(
                                        "[!] Phát hiện cổng gỡ lỗi cũ {0} (kết nối bị từ chối/quá hạn); xem như không hoạt động và kiểm tra khôi phục khi chạy không cờ",
                                        "[!] Detected stale debug port {0} (connection refused/timed out); treating as inactive and checking bare-launch recovery",
                                        portProbe.RawPort.Value
                                    ));
                                }
                                if (lastPort.HasValue || attached.Count > 0)
                                {
                                    closeAllAttached(); lastPort = null;
                                    lastShortcutCheckTick = Environment.TickCount & int.MaxValue;
                                    CdpHelper.EnsureAntigravityShortcutsOptIn(_baseDir, defaultWatcherDir, shortcutStateDir, Log);
                                }
                            }
                            else lastLoggedStalePort = null;

                            int? livePort = portProbe.LivePort;
                            bool isTransientProbeGrace = !livePort.HasValue && !portProbe.IsStalePort && portProbe.RawPort.HasValue && hasActiveAttached;
                            if (!livePort.HasValue && !isTransientProbeGrace && hadLiveHost)
                            {
                                hadLiveHost = false;
                                if (!overridePort.HasValue && Volatile.Read(ref _manualArchiveInFlight) == 0 && !HasPendingArchiveTask() &&
                                    IsAutoArchiveOnExitAllowed() && IsAutoArchiveOnExitEnabled() && Interlocked.CompareExchange(ref exitArchiveInFlight, 1, 0) == 0)
                                {
                                    StartAutoArchiveOnExitFallback(overridePort, exitEvent, () => Interlocked.Exchange(ref exitArchiveInFlight, 0));
                                }
                            }
                            if (!livePort.HasValue && !overridePort.HasValue && !isTransientProbeGrace && Volatile.Read(ref _manualArchiveInFlight) == 0 && !HasPendingArchiveTask())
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
                                if (allowPrompt && IsAutoPromptCdpRelaunchDisabled(CdpHelper.ReadConfig(_baseDir, manifest))) allowPrompt = false;
                                if (allowPrompt)
                                {
                                    BareHostProcessInfo bare = CdpHelper.FindBareAntigravityMainProcess();
                                    if (bare != null)
                                    {
                                        lastShortcutCheckTick = Environment.TickCount & int.MaxValue;
                                        CdpHelper.EnsureAntigravityShortcutsOptIn(_baseDir, defaultWatcherDir, shortcutStateDir, Log);
                                        string bareHostKey = bare.Pid + ":" + bare.StartTimeMs;
                                        if (bare.UptimeMs >= 8000L && !promptedHostKeysInProcess.Contains(bareHostKey) && !HasPromptedOrCoolingDownForHost(bare.Pid, bare.StartTimeMs, bare.ExePath))
                                        {
                                            if (promptedHostKeysInProcess.Count >= 256) promptedHostKeysInProcess.Clear();
                                            promptedHostKeysInProcess.Add(bareHostKey);
                                            RecordPromptedWithCooldownForHost(bare.Pid, bare.StartTimeMs, "prompted", bare.ExePath);
                                            bool confirmed = PromptUserForOneShotCdpRelaunch();
                                            RecordPromptedWithCooldownForHost(bare.Pid, bare.StartTimeMs, confirmed ? "yes" : "no", bare.ExePath);
                                            if (confirmed)
                                            {
                                                Log(InstallerI18n.TrFormat("[*] Người dùng đã xác nhận mở lại Antigravity với --remote-debugging-port=0 (PID cũ {0})", "[*] User confirmed relaunching Antigravity with --remote-debugging-port=0 (old PID {0})", bare.Pid));
                                                CdpHelper.RelaunchAntigravityWithCdp(bare, 15000, Log);
                                            }
                                        }
                                    }
                                }
                            }
                            if (livePort.HasValue && portProbe.Pages != null)
                            {
                                ensureFallbackScriptsLoaded();
                                hadLiveHost = true;
                                List<CdpPageInfo> pages = portProbe.Pages;
                                if (!lastPort.HasValue || lastPort.Value != livePort.Value)
                                {
                                    closeAllAttached();
                                    Log(InstallerI18n.TrFormat("[+] Đã kết nối tới cổng gỡ lỗi {0}", "[+] Connected to debug port {0}", livePort.Value));
                                    lastPort = livePort.Value;
                                    lastShortcutCheckTick = Environment.TickCount & int.MaxValue;
                                    CdpHelper.EnsureAntigravityShortcutsOptIn(_baseDir, defaultWatcherDir, shortcutStateDir, Log);
                                }
                                List<Task> tasks = new List<Task>();
                                for (int i = 0; i < pages.Count; i++) { if (!attached.ContainsKey(pages[i].Id)) tasks.Add(attachAsync(pages[i])); }
                                if (tasks.Count > 0) await Task.WhenAll(tasks).ConfigureAwait(false);
                            }
                        }
                        catch { }
                        exitEvent.Wait(2000);
                    }
                }
                finally
                {
                    if (fsw != null) { try { fsw.Dispose(); } catch { } }
                    if (reloadTimer != null) { try { reloadTimer.Dispose(); } catch { } }
                    foreach (KeyValuePair<string, AttachedEntry> kv in attached) { if (kv.Value != null && kv.Value.Session != null) { try { kv.Value.Session.Close(); } catch { } } }
                    try { stopSignal.Dispose(); } catch { }
                    try { exitEvent.Dispose(); } catch { }
                    ReleasePidFile(selfPid);
                }
            }
            return 0;
        }

        private static bool WaitExitSafe(ManualResetEventSlim exitEvent, int milliseconds)
        {
            if (exitEvent == null) return true;
            try { return exitEvent.IsSet || exitEvent.Wait(milliseconds); } catch { return true; }
        }

        private static bool IsAutoArchiveOnExitAllowed()
        {
            return !string.Equals(Environment.GetEnvironmentVariable("NODE_ENV"), "test", StringComparison.OrdinalIgnoreCase) &&
                   string.IsNullOrEmpty(Environment.GetEnvironmentVariable("NODE_TEST_CONTEXT")) &&
                   !string.Equals(Environment.GetEnvironmentVariable("AG_PRISM_NO_AUTO_ARCHIVE_ON_EXIT"), "1", StringComparison.Ordinal) &&
                   !CdpHelper.IsTestSandboxEnvironment(_baseDir);
        }

        private static bool IsAutoArchiveOnExitEnabled()
        {
            List<string> dirs = new List<string>();
            if (!string.IsNullOrEmpty(_pluginDir)) dirs.Add(_pluginDir);
            if (!string.IsNullOrEmpty(_baseDir) && !string.Equals(_baseDir, _pluginDir, StringComparison.OrdinalIgnoreCase)) dirs.Add(_baseDir);
            for (int i = 0; i < dirs.Count; i++)
            {
                try
                {
                    string cfgPath = Path.Combine(dirs[i], "config.json");
                    if (!File.Exists(cfgPath) || CdpHelper.IsUnsafeReparsePoint(cfgPath)) continue;
                    string raw = File.ReadAllText(cfgPath, Encoding.UTF8).TrimStart('\uFEFF').Trim();
                    if (string.IsNullOrEmpty(raw)) continue;
                    JsonObj parsed = MiniJson.ParseObject(raw);
                    object val;
                    if (parsed != null && parsed.TryGetValue("autoArchiveOnExit", out val))
                    {
                        if (val is bool) return (bool)val;
                        string s = val as string;
                        return !string.IsNullOrEmpty(s) && (string.Equals(s.Trim(), "true", StringComparison.OrdinalIgnoreCase) || string.Equals(s.Trim(), "on", StringComparison.OrdinalIgnoreCase));
                    }
                }
                catch { }
            }
            return false;
        }

        private static string ResolveConversationArchiveScriptPath()
        {
            List<string> dirs = new List<string>();
            if (!string.IsNullOrEmpty(_pluginDir)) dirs.Add(_pluginDir);
            if (!string.IsNullOrEmpty(_baseDir) && !string.Equals(_baseDir, _pluginDir, StringComparison.OrdinalIgnoreCase)) dirs.Add(_baseDir);
            for (int i = 0; i < dirs.Count; i++)
            {
                try
                {
                    string scriptPath = Path.Combine(dirs[i], Path.Combine("sidecars", Path.Combine("daemon", "conversation-archive.mjs")));
                    if (File.Exists(scriptPath) && !CdpHelper.IsUnsafeReparsePoint(scriptPath)) return scriptPath;
                }
                catch { }
            }
            return null;
        }

        private static bool IsAntigravityOrLanguageServerRunning()
        {
            try
            {
                int selfPid = Process.GetCurrentProcess().Id;
                Process[] procs = Process.GetProcesses();
                bool found = false;
                for (int i = 0; i < procs.Length; i++)
                {
                    Process p = procs[i];
                    try
                    {
                        if (!found && p.Id != selfPid)
                        {
                            string n = (p.ProcessName ?? "").ToLowerInvariant();
                            if (n.StartsWith("language_server", StringComparison.Ordinal) || ((n == "antigravity" || n == "agy") && (p.MainWindowHandle != IntPtr.Zero || !string.IsNullOrEmpty(p.MainWindowTitle)))) found = true;
                        }
                    }
                    catch { }
                    finally { try { p.Dispose(); } catch { } }
                }
                if (found) return true;
                string lp = Path.Combine(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Antigravity"), "lockfile");
                if (File.Exists(lp)) { if (CdpHelper.IsUnsafeReparsePoint(lp)) return true; try { using (File.Open(lp, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite)) { } } catch { return true; } }
                return false;
            }
            catch { return true; }
        }

        private static void AppendWatcherArchiveTrace(string evt, string detailJson)
        {
            try
            {
                string ad = GetConversationsArchiveDir();
                if (string.IsNullOrEmpty(ad) || CdpHelper.IsUnsafeReparsePoint(ad)) return;
                if (!Directory.Exists(ad)) Directory.CreateDirectory(ad);
                string tp = Path.Combine(ad, "archive-trace.log");
                if (CdpHelper.IsUnsafeReparsePoint(tp)) return;
                File.AppendAllText(tp, "{\"ts\":\"" + DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", System.Globalization.CultureInfo.InvariantCulture) + "\",\"pid\":" + Process.GetCurrentProcess().Id + ",\"event\":\"" + evt + "\"" + (string.IsNullOrEmpty(detailJson) ? "" : "," + detailJson) + "}\n", new UTF8Encoding(false));
            }
            catch { }
        }

        private static bool IsExpectedArchiveWorkerProcessName(string processName)
        {
            if (string.IsNullOrEmpty(processName)) return false;
            string n = processName.Trim().ToLowerInvariant();
            if (n.EndsWith(".exe", StringComparison.Ordinal)) n = n.Substring(0, n.Length - 4);
            return n == "node" || n == "nodejs" || n == "antigravity" || n == "agy";
        }

        private static bool IsProcessIdAlive(int pid)
        {
            if (pid <= 0) return false;
            try { using (Process p = Process.GetProcessById(pid)) { return !p.HasExited && IsExpectedArchiveWorkerProcessName(p.ProcessName); } }
            catch { return false; }
        }

        private static void TryDeleteStaleLockFile(string path)
        {
            try { if (!string.IsNullOrEmpty(path) && File.Exists(path) && !CdpHelper.IsUnsafeReparsePoint(path)) File.Delete(path); } catch { }
        }

        private static bool TryParseIsoUtc(object rawObj, out DateTime utcTime)
        {
            utcTime = DateTime.MinValue;
            string s = rawObj as string;
            if (string.IsNullOrEmpty(s)) return false;
            DateTime parsed;
            if (!DateTime.TryParse(s, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.RoundtripKind, out parsed)) return false;
            utcTime = parsed.Kind == DateTimeKind.Utc ? parsed : parsed.ToUniversalTime();
            return true;
        }

        private static int ReadPositiveIntField(JsonObj obj, string key)
        {
            object raw;
            if (obj == null || !obj.TryGetValue(key, out raw) || raw == null) return 0;
            if (raw is int) return (int)raw > 0 ? (int)raw : 0;
            if (raw is long) { long lv = (long)raw; return lv > 0L && lv <= int.MaxValue ? (int)lv : 0; }
            if (raw is double) { double dv = (double)raw; return !double.IsNaN(dv) && !double.IsInfinity(dv) && dv > 0.0 && dv <= int.MaxValue ? (int)dv : 0; }
            return 0;
        }

        private static string GetConversationsArchiveDir()
        {
            if (!string.IsNullOrEmpty(_archiveDirOverride)) return _archiveDirOverride;
            string home = Environment.GetEnvironmentVariable("USERPROFILE");
            if (string.IsNullOrEmpty(home)) home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile) ?? "";
            if (string.IsNullOrEmpty(home)) return null;
            return Path.Combine(home, Path.Combine(".gemini", Path.Combine("antigravity", "conversations_archive")));
        }

        private static bool HasPendingArchiveTask()
        {
            try
            {
                string ad = GetConversationsArchiveDir();
                if (string.IsNullOrEmpty(ad) || !Directory.Exists(ad)) return false;
                if (CdpHelper.IsUnsafeReparsePoint(ad)) return true;
                string pp = Path.Combine(ad, ".archive-task-pending.json");
                if (!File.Exists(pp)) return false;
                if (CdpHelper.IsUnsafeReparsePoint(pp)) return true;
                DateTime tsUtc = File.GetLastWriteTimeUtc(pp);
                try
                {
                    JsonObj parsed = MiniJson.ParseObject(File.ReadAllText(pp, Encoding.UTF8).TrimStart('\uFEFF').Trim());
                    object reqObj; DateTime parsedTs;
                    if (parsed != null && parsed.TryGetValue("requestedAt", out reqObj) && TryParseIsoUtc(reqObj, out parsedTs)) tsUtc = parsedTs;
                }
                catch { }
                double ageSec = (DateTime.UtcNow - tsUtc).TotalSeconds;
                return ageSec >= -15.0 && ageSec < 120.0;
            }
            catch { return false; }
        }

        private static bool ShouldSuppressNativeDaemonRespawn()
        {
            bool hasSc = false;
            try { hasSc = !string.IsNullOrEmpty(_pluginDir) && File.Exists(Path.Combine(_pluginDir, "sidecars", "daemon", "sidecar.json")); } catch { }
            return hasSc || Volatile.Read(ref _manualArchiveInFlight) == 1 || HasPendingArchiveTask() || HasActiveArchiveLockOrRecentRestore();
        }

        private static bool TryRunConversationArchiveScript(string argSuffix, int timeoutMs, ManualResetEventSlim exitEvent, out int exitCode, out bool timedOut, out string errMsg)
        {
            exitCode = -1; timedOut = false; errMsg = null;
            string scriptPath = ResolveConversationArchiveScriptPath();
            if (string.IsNullOrEmpty(scriptPath)) { errMsg = "conversation-archive.mjs not found"; return false; }
            string runtimeExe = CdpHelper.FindFallbackNodeExecutable();
            bool useElectronAsNode = false;
            if (string.IsNullOrEmpty(runtimeExe)) { runtimeExe = CdpHelper.FindAntigravityExecutable(null); useElectronAsNode = !string.IsNullOrEmpty(runtimeExe); }
            if (string.IsNullOrEmpty(runtimeExe) || !File.Exists(runtimeExe)) { errMsg = "no usable Node/Electron runtime"; return false; }
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo { FileName = runtimeExe, Arguments = "\"" + scriptPath + "\" " + argSuffix, WorkingDirectory = Path.GetDirectoryName(scriptPath), UseShellExecute = false, CreateNoWindow = true };
                if (useElectronAsNode) psi.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
                else psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
                using (Process proc = Process.Start(psi))
                {
                    if (proc == null) { errMsg = "Process.Start returned null"; return false; }
                    DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
                    while (!proc.HasExited && DateTime.UtcNow < deadline) { if (exitEvent != null && exitEvent.IsSet) break; proc.WaitForExit(250); }
                    if (proc.HasExited) { exitCode = proc.ExitCode; return true; }
                    timedOut = true; return true;
                }
            }
            catch (Exception ex) { errMsg = ex.Message; return false; }
        }

        private static string TryClaimPendingArchiveFile()
        {
            try
            {
                string ad = GetConversationsArchiveDir();
                if (string.IsNullOrEmpty(ad) || !Directory.Exists(ad) || CdpHelper.IsUnsafeReparsePoint(ad)) return null;
                string pp = Path.Combine(ad, ".archive-task-pending.json");
                if (!File.Exists(pp)) return null;
                if (CdpHelper.IsUnsafeReparsePoint(pp)) { Log(InstallerI18n.Tr("[storage-guard] Từ chối đường dẫn bàn giao lưu trữ chờ xử lý không an toàn (reparse point)", "[storage-guard] Refusing unsafe pending archive handoff path (reparse point)")); return null; }
                if (!HasPendingArchiveTask()) { try { File.Delete(pp); } catch { } return null; }
                if (Interlocked.CompareExchange(ref _manualArchiveInFlight, 1, 0) != 0) return null;
                string cp = Path.Combine(ad, ".archive-task-claimed-" + Guid.NewGuid().ToString("N") + ".json");
                try { if (CdpHelper.IsUnsafeReparsePoint(cp)) { Interlocked.Exchange(ref _manualArchiveInFlight, 0); return null; } File.Move(pp, cp); return cp; }
                catch { Interlocked.Exchange(ref _manualArchiveInFlight, 0); return null; }
            }
            catch { return null; }
        }

        private static void TryClaimAndStartPendingArchiveTask(ManualResetEventSlim exitEvent)
        {
            string cp = TryClaimPendingArchiveFile();
            if (!string.IsNullOrEmpty(cp)) Task.Run(() => RunClaimedArchiveTask(cp, exitEvent));
        }

        private static bool RunClaimedArchiveTaskCore(string claimedPath, ManualResetEventSlim exitEvent, int timeoutMs, out int exitCode, out bool timedOut, out string errMsg)
        {
            exitCode = -1; timedOut = false; errMsg = null;
            try
            {
                Log(InstallerI18n.Tr("[storage-guard] Watcher đã tiếp nhận tác vụ lưu trữ/khôi phục ngoại tuyến (ngoài Job Object của Host)", "[storage-guard] Watcher claimed offline archive/restore task (outside host Job Object)"));
                bool ok = TryRunConversationArchiveScript("\"--run-task=" + claimedPath + "\"", timeoutMs, exitEvent, out exitCode, out timedOut, out errMsg);
                if (!ok) Log(InstallerI18n.TrFormat("[storage-guard] Tác vụ lưu trữ/khôi phục bàn giao cho Watcher thất bại: {0}", "[storage-guard] Watcher archive/restore handoff failed: {0}", errMsg ?? "unknown"));
                else if (timedOut) Log(InstallerI18n.TrFormat("[storage-guard] Chờ bàn giao tác vụ lưu trữ/khôi phục cho Watcher quá {0} giây; đã giải phóng khóa", "[storage-guard] Watcher archive/restore handoff wait exceeded {0}s; releasing lock", timeoutMs / 1000));
                else Log(InstallerI18n.TrFormat("[storage-guard] Watcher đã hoàn tất tác vụ lưu trữ/khôi phục được bàn giao (exitCode={0})", "[storage-guard] Watcher archive/restore handoff finished (exitCode={0})", exitCode));
                return ok;
            }
            finally
            {
                TryDeleteStaleLockFile(claimedPath);
                Interlocked.Exchange(ref _manualArchiveInFlight, 0);
            }
        }

        private static void RunClaimedArchiveTask(string claimedPath, ManualResetEventSlim exitEvent)
        {
            int ec; bool to; string err;
            RunClaimedArchiveTaskCore(claimedPath, exitEvent, 180000, out ec, out to, out err);
        }

        private static bool HasActiveArchiveLockOrRecentRestore()
        {
            try
            {
                string archiveDir = GetConversationsArchiveDir();
                if (string.IsNullOrEmpty(archiveDir) || !Directory.Exists(archiveDir)) return false;
                if (CdpHelper.IsUnsafeReparsePoint(archiveDir)) return true;

                string lockPath = Path.Combine(archiveDir, ".archive.lock");
                if (File.Exists(lockPath))
                {
                    if (CdpHelper.IsUnsafeReparsePoint(lockPath)) return true;
                    double lockAgeSec = (DateTime.UtcNow - File.GetLastWriteTimeUtc(lockPath)).TotalSeconds;
                    bool lockAlive = lockAgeSec >= -60.0 && lockAgeSec < 1200.0;
                    if (lockAlive)
                    {
                        try
                        {
                            JsonObj lockObj = MiniJson.ParseObject(File.ReadAllText(lockPath, Encoding.UTF8).TrimStart('\uFEFF').Trim());
                            if (lockObj != null)
                            {
                                int lockPid = ReadPositiveIntField(lockObj, "pid");
                                DateTime lockStartUtc; object lockStartObj;
                                if (lockObj.TryGetValue("startedAt", out lockStartObj) && TryParseIsoUtc(lockStartObj, out lockStartUtc))
                                {
                                    double parsedAge = (DateTime.UtcNow - lockStartUtc).TotalSeconds;
                                    if (parsedAge < -60.0 || parsedAge >= 1200.0) lockAlive = false;
                                }
                                if (lockAlive && lockPid > 0 && !IsProcessIdAlive(lockPid)) lockAlive = false;
                            }
                        }
                        catch { }
                    }
                    if (lockAlive) return true;
                    TryDeleteStaleLockFile(lockPath);
                }

                string activePath = Path.Combine(archiveDir, ".archive-task-active.json");
                if (File.Exists(activePath))
                {
                    if (CdpHelper.IsUnsafeReparsePoint(activePath)) return true;
                    bool activeAlive = false;
                    try
                    {
                        JsonObj activeObj = MiniJson.ParseObject(File.ReadAllText(activePath, Encoding.UTF8).TrimStart('\uFEFF').Trim());
                        if (activeObj != null)
                        {
                            DateTime startedUtc; object startObj;
                            if (!activeObj.TryGetValue("startedAt", out startObj) || !TryParseIsoUtc(startObj, out startedUtc)) startedUtc = File.GetLastWriteTimeUtc(activePath);
                            double ageSec = (DateTime.UtcNow - startedUtc).TotalSeconds;
                            if (ageSec >= -60.0 && ageSec < 1200.0)
                            {
                                int taskPid = ReadPositiveIntField(activeObj, "pid");
                                if (taskPid > 0 && IsProcessIdAlive(taskPid)) activeAlive = true;
                                else
                                {
                                    object activeActObj, handoffObj;
                                    string activeAct = activeObj.TryGetValue("action", out activeActObj) ? (activeActObj as string) : null;
                                    bool isHandoff = activeObj.TryGetValue("handoff", out handoffObj) && (handoffObj is bool) && (bool)handoffObj;
                                    if ((isHandoff || string.Equals(activeAct, "restore-and-restart", StringComparison.Ordinal) || string.Equals(activeAct, "restore", StringComparison.Ordinal)) && ageSec < 30.0) activeAlive = true;
                                }
                            }
                        }
                    }
                    catch { }
                    if (activeAlive) return true;
                    TryDeleteStaleLockFile(activePath);
                }

                string resPath = Path.Combine(archiveDir, ".last-archive-result.json");
                if (File.Exists(resPath))
                {
                    if (CdpHelper.IsUnsafeReparsePoint(resPath)) return true;
                    JsonObj parsed = MiniJson.ParseObject(File.ReadAllText(resPath, Encoding.UTF8).TrimStart('\uFEFF').Trim());
                    object actObj, tsObj;
                    if (parsed != null && parsed.TryGetValue("action", out actObj) &&
                        ((parsed.TryGetValue("recordedAt", out tsObj) && tsObj is string) || (parsed.TryGetValue("updatedAt", out tsObj) && tsObj is string)))
                    {
                        DateTime parsedTsUtc;
                        if (TryParseIsoUtc(tsObj, out parsedTsUtc) && Math.Abs((DateTime.UtcNow - parsedTsUtc).TotalSeconds) < 90.0)
                        {
                            string act = actObj as string;
                            if (string.Equals(act, "restore-and-restart", StringComparison.Ordinal) || string.Equals(act, "restore", StringComparison.Ordinal)) return true;
                            object okObj;
                            bool isOk = parsed.TryGetValue("ok", out okObj) && (okObj is bool) && (bool)okObj;
                            if (isOk && (string.Equals(act, "archive-and-restart", StringComparison.Ordinal) || string.Equals(act, "auto-exit-archive", StringComparison.Ordinal) || string.Equals(act, "archive", StringComparison.Ordinal))) return true;
                        }
                    }
                }
            }
            catch { }
            return false;
        }

        private static void StartAutoArchiveOnExitFallback(int? overridePort, ManualResetEventSlim exitEvent, Action onComplete)
        {
            Task.Run(async () =>
            {
                try { await RunAutoArchiveOnExitFallbackAsync(overridePort, exitEvent).ConfigureAwait(false); }
                catch { }
                finally { if (onComplete != null) { try { onComplete(); } catch { } } }
            });
        }

        private static async Task RunAutoArchiveOnExitFallbackAsync(int? overridePort, ManualResetEventSlim exitEvent)
        {
            for (int waitIdx = 0; waitIdx < 15; waitIdx++)
            {
                if (!IsAntigravityOrLanguageServerRunning()) break;
                if (WaitExitSafe(exitEvent, 1000)) return;
                if (!string.IsNullOrEmpty(_pluginDir) && CdpHelper.IsNativeDaemonAlive(_pluginDir)) return;
                int? pWait = CdpHelper.ReadPort(overridePort);
                if (pWait.HasValue && await CdpHelper.IsPortAliveAsync(pWait.Value, 500).ConfigureAwait(false)) return;
            }
            if (IsAntigravityOrLanguageServerRunning()) return;
            if (WaitExitSafe(exitEvent, 4000)) return;
            if (!IsAutoArchiveOnExitEnabled()) return;
            if (!string.IsNullOrEmpty(_pluginDir) && CdpHelper.IsNativeDaemonAlive(_pluginDir)) return;
            int? portRecheck = CdpHelper.ReadPort(overridePort);
            if (portRecheck.HasValue && await CdpHelper.IsPortAliveAsync(portRecheck.Value, 600).ConfigureAwait(false)) return;
            if (IsAntigravityOrLanguageServerRunning()) return;
            if (HasPendingArchiveTask() || HasActiveArchiveLockOrRecentRestore()) return;

            int exitCode; bool timedOut; string errMsg;
            AppendWatcherArchiveTrace("WATCHER_EXIT_FALLBACK_START", "\"mode\":\"subagents\",\"subagentMaxAgeHours\":2");
            if (TryRunConversationArchiveScript("--archive --subagent-hours=2", 60000, exitEvent, out exitCode, out timedOut, out errMsg))
            {
                AppendWatcherArchiveTrace("WATCHER_EXIT_FALLBACK_DONE", "\"exitCode\":" + exitCode + ",\"timedOut\":" + (timedOut ? "true" : "false"));
                if (!timedOut) Log(InstallerI18n.TrFormat("[storage-guard] Watcher hoàn tất tự động lưu trữ khi thoát (exitCode={0})", "[storage-guard] Watcher auto-archive on exit finished (exitCode={0})", exitCode));
            }
            else if (!string.IsNullOrEmpty(errMsg) && !string.Equals(errMsg, "conversation-archive.mjs not found", StringComparison.Ordinal) && !string.Equals(errMsg, "no usable Node/Electron runtime", StringComparison.Ordinal))
            {
                AppendWatcherArchiveTrace("WATCHER_EXIT_FALLBACK_ERROR", "\"error\":\"launch-failed\"");
                Log(InstallerI18n.TrFormat("[storage-guard] Lỗi tự động lưu trữ khi thoát của Watcher: {0}", "[storage-guard] Watcher auto-archive on exit error: {0}", errMsg));
            }
        }
    }
}
