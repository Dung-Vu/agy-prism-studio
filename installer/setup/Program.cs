using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace AgyClaudeStyle.Installer
{
    internal class InstallerOptions
    {
        public bool Uninstall;
        public bool Silent;
        public bool Popup;
        public bool StatusOnly;
        public bool ShowHelp;
        public bool NoAutostart;
        public bool NoKillLegacy;
        public bool NoNativeDaemon;
        public bool NoRelaunchPrompt;
        public bool PurgeData;
        public string InstallDir;
        public string PluginDir;
        public int? CdpPort;
        public string OutFile;
        public string Lang;
    }

    internal class AntigravityDetectResult
    {
        public string ExePath;
        public string Version;
        public bool IsRunning;
    }

    internal class InstallerStepException : Exception
    {
        public readonly string StepCode;
        public readonly string StepLabel;
        public readonly string TargetPath;
        public readonly string Hint;

        public InstallerStepException(string stepCode, string stepLabel, string targetPath, string hint, string message, Exception inner)
            : base(message, inner)
        {
            StepCode = stepCode ?? "unknown";
            StepLabel = stepLabel ?? InstallerI18n.Tr("Cài đặt", "Installation");
            TargetPath = targetPath ?? "";
            Hint = hint ?? "";
        }
    }

    internal class OperationResult
    {
        public bool Ok;
        public string Mode;
        public string Headline;
        public string Detail;
        public string InstallDir;
        public string PluginDir;
        public bool NativePluginDeployed;
        public bool NativeDaemonStarted;
        public string AntigravityExe;
        public string AntigravityVersion;
        public int? CdpPort;
        public List<string> InjectedPages = new List<string>();
        public bool PreservedExistingConfig;
        public bool SelfDeleteScheduled;
        public int PatchedShortcuts;
        public int SkippedShortcuts;
        public int RestoredShortcuts;
        public bool BareHostDetected;
        public string ConfigSummary;
        public List<string> Warnings = new List<string>();
    }

    internal static class InstallerCore
    {
        private const string UninstallRegSubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\AgyPrismStudio";
        private const string LegacyUninstallRegSubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\ObsidianPrism";
        private const string StartupLnkName = "AGY-Prism-Studio.lnk";
        private const string LegacyStartupLnkName = "Obsidian-Prism.lnk";
        private const string WatcherExeName = "agy-prism-studio-watcher.exe";
        private const string LegacyWatcherExeName = "obsidian-prism-watcher.exe";
        private const string SelfInstalledExeName = "agy-prism-studio-installer.exe";

        private static int _fileWriteSeq = 0;

        public static string GetDefaultInstallDir()
        {
            string localAppData = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            if (string.IsNullOrEmpty(localAppData) || string.IsNullOrEmpty(localAppData.Trim()))
            {
                localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            }
            return Path.Combine(localAppData.Trim(), "agy-prism-studio");
        }

        /// <summary>
        /// Normalize directory path while preserving drive root trailing slash (e.g. C:\ is not truncated to C:).
        /// </summary>
        public static string NormalizeDirPath(string path)
        {
            if (string.IsNullOrEmpty(path)) return path;
            string full = Path.GetFullPath(path);
            string root = Path.GetPathRoot(full);
            if (!string.IsNullOrEmpty(root) &&
                string.Equals(full.TrimEnd('\\', '/'), root.TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase))
            {
                return root;
            }
            return full.TrimEnd('\\', '/');
        }

        private static bool IsReparsePoint(string path)
        {
            return CdpHelper.IsUnsafeReparsePoint(path);
        }

        private static bool IsReparsePoint(string path, out uint reparseTag)
        {
            return CdpHelper.IsUnsafeReparsePoint(path, out reparseTag);
        }

        private static string ResolveInstallChainStopRoot(string dirPath)
        {
            if (string.IsNullOrEmpty(dirPath)) return dirPath;
            string norm = NormalizeDirPath(dirPath);
            string[] candidates = new string[]
            {
                Environment.GetEnvironmentVariable("LOCALAPPDATA"),
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                Environment.GetEnvironmentVariable("USERPROFILE"),
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                string cand = candidates[i];
                if (string.IsNullOrEmpty(cand) || string.IsNullOrEmpty(cand.Trim())) continue;
                try
                {
                    string candNorm = NormalizeDirPath(cand.Trim());
                    string candPrefix = candNorm.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
                    if (string.Equals(norm, candNorm, StringComparison.OrdinalIgnoreCase) ||
                        norm.StartsWith(candPrefix, StringComparison.OrdinalIgnoreCase))
                    {
                        return candNorm;
                    }
                }
                catch { }
            }
            try
            {
                string root = Path.GetPathRoot(norm);
                if (!string.IsNullOrEmpty(root)) return NormalizeDirPath(root);
            }
            catch { }
            return norm;
        }

        private static void AssertNoReparsePointChain(string dirPath, string stopAtRoot)
        {
            if (string.IsNullOrEmpty(dirPath)) return;
            string cur = NormalizeDirPath(dirPath);
            string rootNorm = !string.IsNullOrEmpty(stopAtRoot) ? NormalizeDirPath(stopAtRoot) : null;
            string rootPrefix = !string.IsNullOrEmpty(rootNorm)
                ? rootNorm.TrimEnd('\\', '/') + Path.DirectorySeparatorChar
                : null;
            bool reachedStop = string.IsNullOrEmpty(rootNorm);

            for (int depth = 0; depth < 64 && !string.IsNullOrEmpty(cur); depth++)
            {
                uint tag;
                if (IsReparsePoint(cur, out tag))
                {
                    throw new InvalidOperationException(InstallerI18n.TrFormat(
                        "Phát hiện thư mục liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối thao tác: {1}",
                        "Detected symbolic link or reparse point directory [{0}]; operation refused: {1}",
                        CdpHelper.DescribeReparseTag(tag),
                        cur
                    ));
                }
                if (!string.IsNullOrEmpty(rootNorm))
                {
                    if (string.Equals(cur, rootNorm, StringComparison.OrdinalIgnoreCase))
                    {
                        reachedStop = true;
                        break;
                    }
                    if (!string.IsNullOrEmpty(rootPrefix) &&
                        !cur.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidOperationException(InstallerI18n.TrFormat(
                            "Đường dẫn nằm ngoài thư mục gốc cho phép [{0}]; đã từ chối thao tác: {1}",
                            "Path is outside expected stop root [{0}]; operation refused: {1}",
                            rootNorm,
                            dirPath
                        ));
                    }
                }
                string parent = Path.GetDirectoryName(cur);
                if (string.IsNullOrEmpty(parent) || string.Equals(parent, cur, StringComparison.OrdinalIgnoreCase))
                {
                    break;
                }
                cur = NormalizeDirPath(parent);
            }
            if (!reachedStop)
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Không thể xác minh chuỗi thư mục tới gốc cho phép [{0}]; đã từ chối thao tác: {1}",
                    "Could not verify directory chain to stop root [{0}]; operation refused: {1}",
                    rootNorm ?? "",
                    dirPath
                ));
            }
        }

        private static string ResolveSafeZipEntryDestPath(string targetRoot, string relPath)
        {
            if (string.IsNullOrEmpty(targetRoot) || string.IsNullOrEmpty(relPath))
            {
                throw new InvalidOperationException(InstallerI18n.Tr(
                    "Đường dẫn đích giải nén ZIP không hợp lệ",
                    "Invalid ZIP extraction target path"));
            }
            string normalizedRel = relPath.Replace('/', '\\');
            if (normalizedRel.StartsWith("\\", StringComparison.Ordinal) || Path.IsPathRooted(normalizedRel))
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Phát hiện đường dẫn tuyệt đối không hợp lệ trong mục ZIP: {0}",
                    "Detected illegal absolute path in ZIP entry: {0}",
                    relPath
                ));
            }
            string rootFull = NormalizeDirPath(targetRoot);
            string rootPrefix = rootFull.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
            string destFull = Path.GetFullPath(Path.Combine(rootFull, normalizedRel));
            if (!destFull.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Phát hiện đường dẫn vượt cấp ZIP Slip: {0}",
                    "Detected ZIP Slip path traversal: {0}",
                    relPath
                ));
            }
            string parent = Path.GetDirectoryName(destFull);
            if (!string.IsNullOrEmpty(parent))
            {
                AssertNoReparsePointChain(parent, rootFull);
            }
            uint destTag;
            if (IsReparsePoint(destFull, out destTag))
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Tệp đích là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối ghi đè: {1}",
                    "Target file is a symbolic link or reparse point [{0}]; overwrite refused: {1}",
                    CdpHelper.DescribeReparseTag(destTag),
                    destFull
                ));
            }
            return destFull;
        }

        /// <summary>
        /// Check whether path is a dangerous root (drive root, user home, or critical system directory).
        /// </summary>
        public static bool IsDangerousRootPath(string dirPath)
        {
            if (string.IsNullOrEmpty(dirPath) || string.IsNullOrEmpty(dirPath.Trim())) return true;
            string norm;
            string root;
            try
            {
                norm = NormalizeDirPath(dirPath);
                root = Path.GetPathRoot(norm);
            }
            catch
            {
                return true;
            }
            if (string.IsNullOrEmpty(norm) || string.IsNullOrEmpty(root)) return true;
            if (string.Equals(norm.TrimEnd('\\', '/'), root.TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            string normSlash = norm.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
            List<string> protectedRoots = new List<string>();
            Action<string> addProtected = (p) =>
            {
                if (string.IsNullOrEmpty(p)) return;
                try { protectedRoots.Add(NormalizeDirPath(p)); } catch { }
            };

            addProtected(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile));
            addProtected(Environment.GetEnvironmentVariable("USERPROFILE"));
            string homeDrive = Environment.GetEnvironmentVariable("HOMEDRIVE");
            string homePath = Environment.GetEnvironmentVariable("HOMEPATH");
            if (!string.IsNullOrEmpty(homeDrive) && !string.IsNullOrEmpty(homePath))
            {
                addProtected(homeDrive + homePath);
            }
            addProtected(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
            addProtected(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData));
            addProtected(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData));
            addProtected(Environment.GetFolderPath(Environment.SpecialFolder.Windows));
            addProtected(Environment.GetFolderPath(Environment.SpecialFolder.System));
            addProtected(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles));
            addProtected(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86));
            addProtected(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
            addProtected(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments));
            addProtected(Path.GetTempPath());

            string userHome = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (string.IsNullOrEmpty(userHome)) userHome = Environment.GetEnvironmentVariable("USERPROFILE");
            List<string> redlineDirs = new List<string>();
            Action<string> addRedline = (p) =>
            {
                if (string.IsNullOrEmpty(p)) return;
                try { redlineDirs.Add(NormalizeDirPath(p)); } catch { }
            };
            if (!string.IsNullOrEmpty(userHome))
            {
                string geminiDir = Path.Combine(userHome, ".gemini");
                addProtected(geminiDir);
                addProtected(Path.Combine(geminiDir, "config"));
                addProtected(Path.Combine(geminiDir, "config", "plugins"));
                addProtected(Path.Combine(geminiDir, "antigravity"));
                addRedline(Path.Combine(geminiDir, "antigravity", "conversations_archive"));
                addRedline(Path.Combine(geminiDir, "antigravity", "prism-knowledge-space"));
                addRedline(Path.Combine(userHome, "Documents", "Antigravity-Spark"));
            }
            string myDocs = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            if (!string.IsNullOrEmpty(myDocs))
            {
                addRedline(Path.Combine(myDocs, "Antigravity-Spark"));
            }

            for (int i = 0; i < protectedRoots.Count; i++)
            {
                string p = protectedRoots[i];
                if (string.IsNullOrEmpty(p)) continue;
                if (string.Equals(norm, p, StringComparison.OrdinalIgnoreCase)) return true;
                if (p.StartsWith(normSlash, StringComparison.OrdinalIgnoreCase)) return true;
            }
            for (int i = 0; i < redlineDirs.Count; i++)
            {
                string p = redlineDirs[i];
                if (string.IsNullOrEmpty(p)) continue;
                string pSlash = p.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
                if (string.Equals(norm, p, StringComparison.OrdinalIgnoreCase)) return true;
                if (norm.StartsWith(pSlash, StringComparison.OrdinalIgnoreCase)) return true;
                if (p.StartsWith(normSlash, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static bool IsAllowedTelemetryOverrideDir(string candidate, string geminiRoot, out string matchedRoot)
        {
            matchedRoot = null;
            if (string.IsNullOrEmpty(candidate) || string.IsNullOrEmpty(candidate.Trim())) return false;
            string norm;
            try { norm = NormalizeDirPath(candidate.Trim()); }
            catch { return false; }
            if (IsDangerousRootPath(norm)) return false;

            string[] segs = norm.Split(new char[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries);
            bool owned = false;
            for (int i = 0; i < segs.Length; i++)
            {
                if (string.Equals(segs[i], "conversations_archive", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(segs[i], "prism-knowledge-space", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(segs[i], "antigravity-spark", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
                if (string.Equals(segs[i], "telemetry", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(segs[i], "agy-prism-studio", StringComparison.OrdinalIgnoreCase))
                {
                    owned = true;
                }
            }
            if (!owned) return false;

            List<string> allowedRoots = new List<string>();
            Action<string> addBase = (b) =>
            {
                if (string.IsNullOrEmpty(b)) return;
                try { allowedRoots.Add(NormalizeDirPath(b)); } catch { }
            };
            if (!string.IsNullOrEmpty(geminiRoot)) addBase(geminiRoot);
            string userHome = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (string.IsNullOrEmpty(userHome)) userHome = Environment.GetEnvironmentVariable("USERPROFILE");
            if (!string.IsNullOrEmpty(userHome)) addBase(Path.Combine(userHome, ".gemini"));
            addBase(Path.GetTempPath());

            for (int i = 0; i < allowedRoots.Count; i++)
            {
                string root = allowedRoots[i];
                string prefix = root.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
                if (norm.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    matchedRoot = root;
                    return true;
                }
            }
            return false;
        }

        private static bool IsAllowedAddonsOverrideDir(string candidate, string geminiRoot, out string matchedRoot)
        {
            matchedRoot = null;
            if (string.IsNullOrEmpty(candidate) || string.IsNullOrEmpty(candidate.Trim())) return false;
            string norm;
            try { norm = NormalizeDirPath(candidate.Trim()); }
            catch { return false; }
            if (IsDangerousRootPath(norm)) return false;

            string[] segs = norm.Split(new char[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries);
            bool owned = false;
            for (int i = 0; i < segs.Length; i++)
            {
                if (string.Equals(segs[i], "conversations_archive", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(segs[i], "prism-knowledge-space", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(segs[i], "antigravity-spark", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
                if (string.Equals(segs[i], "addons", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(segs[i], "agy-prism-studio", StringComparison.OrdinalIgnoreCase))
                {
                    owned = true;
                }
            }
            if (!owned) return false;

            List<string> allowedRoots = new List<string>();
            Action<string> addBase = (b) =>
            {
                if (string.IsNullOrEmpty(b)) return;
                try { allowedRoots.Add(NormalizeDirPath(b)); } catch { }
            };
            if (!string.IsNullOrEmpty(geminiRoot)) addBase(geminiRoot);
            string userHome = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (string.IsNullOrEmpty(userHome)) userHome = Environment.GetEnvironmentVariable("USERPROFILE");
            if (!string.IsNullOrEmpty(userHome)) addBase(Path.Combine(userHome, ".gemini"));
            addBase(Path.GetTempPath());

            for (int i = 0; i < allowedRoots.Count; i++)
            {
                string root = allowedRoots[i];
                string prefix = root.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
                if (norm.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    matchedRoot = root;
                    return true;
                }
            }
            return false;
        }

        private static bool IsAllowedUsageCacheOverrideFile(string candidate, string hostCfgDir, string geminiRoot, out string matchedRoot)
        {
            matchedRoot = null;
            if (string.IsNullOrEmpty(candidate) || string.IsNullOrEmpty(candidate.Trim())) return false;
            string normFile;
            string parentDir;
            try
            {
                normFile = Path.GetFullPath(candidate.Trim());
                parentDir = Path.GetDirectoryName(normFile);
            }
            catch { return false; }
            if (string.IsNullOrEmpty(parentDir)) return false;
            if (!string.Equals(Path.GetFileName(normFile), "agy-prism-studio-usage-rollup-cache.json", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            string normParent;
            try { normParent = NormalizeDirPath(parentDir); }
            catch { return false; }
            string[] segs = normParent.Split(new char[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < segs.Length; i++)
            {
                if (string.Equals(segs[i], "conversations_archive", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(segs[i], "prism-knowledge-space", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(segs[i], "Antigravity-Spark", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
            }

            List<string> allowedRoots = new List<string>();
            Action<string> addBase = (b) =>
            {
                if (string.IsNullOrEmpty(b)) return;
                try { allowedRoots.Add(NormalizeDirPath(b)); } catch { }
            };
            if (!string.IsNullOrEmpty(hostCfgDir)) addBase(hostCfgDir);
            if (!string.IsNullOrEmpty(geminiRoot)) addBase(geminiRoot);
            string userHome = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (string.IsNullOrEmpty(userHome)) userHome = Environment.GetEnvironmentVariable("USERPROFILE");
            if (!string.IsNullOrEmpty(userHome)) addBase(Path.Combine(userHome, ".gemini"));
            addBase(Path.GetTempPath());

            for (int i = 0; i < allowedRoots.Count; i++)
            {
                string root = allowedRoots[i];
                string rootSlash = root.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
                if (string.Equals(normParent, root, StringComparison.OrdinalIgnoreCase) ||
                    normParent.StartsWith(rootSlash, StringComparison.OrdinalIgnoreCase))
                {
                    matchedRoot = root;
                    return true;
                }
            }
            return false;
        }

        private static void ClearTreeReadOnlyAttributesNoSymlink(string dir, int depth)
        {
            if (depth > 16 || string.IsNullOrEmpty(dir) || !Directory.Exists(dir) || IsReparsePoint(dir)) return;
            CdpHelper.ClearReadOnlyAndHiddenAttributes(dir);
            try
            {
                string[] files = Directory.GetFiles(dir);
                for (int i = 0; i < files.Length; i++)
                {
                    if (!IsReparsePoint(files[i])) CdpHelper.ClearReadOnlyAndHiddenAttributes(files[i]);
                }
            }
            catch { }
            try
            {
                string[] subDirs = Directory.GetDirectories(dir);
                for (int i = 0; i < subDirs.Length; i++)
                {
                    if (!IsReparsePoint(subDirs[i])) ClearTreeReadOnlyAttributesNoSymlink(subDirs[i], depth + 1);
                }
            }
            catch { }
        }

        private static void SafeDeleteDirectory(string dir)
        {
            if (string.IsNullOrEmpty(dir)) return;
            if (IsDangerousRootPath(dir))
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Đã từ chối xóa thư mục gốc hệ thống hoặc người dùng được bảo vệ: {0}",
                    "Refused to delete protected system or user root directory: {0}",
                    dir
                ));
            }
            if (!Directory.Exists(dir)) return;
            if (IsReparsePoint(dir))
            {
                Directory.Delete(dir, false);
                return;
            }
            ClearTreeReadOnlyAttributesNoSymlink(dir, 0);
            int[] backoffs = new int[] { 80, 160, 300 };
            for (int attempt = 0; attempt <= backoffs.Length; attempt++)
            {
                try
                {
                    if (!Directory.Exists(dir)) return;
                    Directory.Delete(dir, true);
                    return;
                }
                catch (IOException)
                {
                    if (attempt >= backoffs.Length) throw;
                    ClearTreeReadOnlyAttributesNoSymlink(dir, 0);
                    Thread.Sleep(backoffs[attempt]);
                }
                catch (UnauthorizedAccessException)
                {
                    if (attempt >= backoffs.Length) throw;
                    ClearTreeReadOnlyAttributesNoSymlink(dir, 0);
                    Thread.Sleep(backoffs[attempt]);
                }
            }
        }

        private static void CleanInstallDirKeepingSelfExe(string dir, string selfExeFullPath)
        {
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir) || IsReparsePoint(dir)) return;
            try
            {
                string[] files = Directory.GetFiles(dir);
                for (int i = 0; i < files.Length; i++)
                {
                    string fp = files[i];
                    if (string.Equals(Path.GetFullPath(fp), selfExeFullPath, StringComparison.OrdinalIgnoreCase)) continue;
                    if (IsReparsePoint(fp)) continue;
                    try
                    {
                        CdpHelper.ClearReadOnlyAndHiddenAttributes(fp);
                        File.Delete(fp);
                    }
                    catch { }
                }
            }
            catch { }

            try
            {
                string[] subDirs = Directory.GetDirectories(dir);
                for (int i = 0; i < subDirs.Length; i++)
                {
                    string subDir = subDirs[i];
                    if (IsReparsePoint(subDir))
                    {
                        try { Directory.Delete(subDir, false); } catch { }
                        continue;
                    }
                    CleanInstallDirKeepingSelfExe(subDir, selfExeFullPath);
                    try
                    {
                        if (Directory.GetFileSystemEntries(subDir).Length == 0)
                        {
                            Directory.Delete(subDir, false);
                        }
                    }
                    catch { }
                }
            }
            catch { }
        }

        private static bool IsValidConfigJsonFile(string path)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path) || IsReparsePoint(path)) return false;
            try
            {
                string raw = File.ReadAllText(path, Encoding.UTF8).TrimStart('\uFEFF').Trim();
                if (raw.Length == 0) return false;
                return MiniJson.ParseObject(raw) != null;
            }
            catch
            {
                return false;
            }
        }

        private static void BackupUserConfigBeforeUninstall(string installDir, string pluginDir)
        {
            string hostCfgDir = CdpHelper.ResolveHostGeminiConfigDir(pluginDir);
            if (string.IsNullOrEmpty(hostCfgDir) || IsReparsePoint(hostCfgDir)) return;

            string installCfg = !string.IsNullOrEmpty(installDir) ? Path.Combine(installDir, "config.json") : null;
            string pluginCfg = !string.IsNullOrEmpty(pluginDir) ? Path.Combine(pluginDir, "config.json") : null;
            string chosen = null;
            bool installValid = IsValidConfigJsonFile(installCfg);
            bool pluginValid = IsValidConfigJsonFile(pluginCfg);
            if (installValid && pluginValid)
            {
                chosen = File.GetLastWriteTimeUtc(pluginCfg) > File.GetLastWriteTimeUtc(installCfg) ? pluginCfg : installCfg;
            }
            else if (pluginValid)
            {
                chosen = pluginCfg;
            }
            else if (installValid)
            {
                chosen = installCfg;
            }
            if (string.IsNullOrEmpty(chosen)) return;

            string tmpPath = null;
            try
            {
                Directory.CreateDirectory(hostCfgDir);
                if (IsReparsePoint(hostCfgDir)) return;
                string backupPath = Path.Combine(hostCfgDir, "agy-prism-studio-config.backup.json");
                if (IsReparsePoint(backupPath)) return;
                tmpPath = backupPath + ".tmp." + Process.GetCurrentProcess().Id + "." + Guid.NewGuid().ToString("N");
                if (IsReparsePoint(tmpPath)) return;
                byte[] bytes = File.ReadAllBytes(chosen);
                using (FileStream fs = new FileStream(tmpPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    fs.Write(bytes, 0, bytes.Length);
                    fs.Flush(true);
                }
                if (IsReparsePoint(backupPath)) return;
                CdpHelper.ClearReadOnlyAndHiddenAttributes(backupPath);
                CdpHelper.AtomicReplaceFile(tmpPath, backupPath);
                tmpPath = null;
            }
            catch { }
            finally
            {
                if (!string.IsNullOrEmpty(tmpPath))
                {
                    try { if (File.Exists(tmpPath) && !IsReparsePoint(tmpPath)) File.Delete(tmpPath); } catch { }
                }
            }
        }

        private static bool RestoreUserConfigBackupIfNeeded(string installDir, string pluginDir)
        {
            string installCfg = !string.IsNullOrEmpty(installDir) ? Path.Combine(installDir, "config.json") : null;
            string pluginCfg = !string.IsNullOrEmpty(pluginDir) ? Path.Combine(pluginDir, "config.json") : null;
            if ((!string.IsNullOrEmpty(installCfg) && File.Exists(installCfg)) ||
                (!string.IsNullOrEmpty(pluginCfg) && File.Exists(pluginCfg)))
            {
                return false;
            }
            string hostCfgDir = CdpHelper.ResolveHostGeminiConfigDir(pluginDir);
            if (string.IsNullOrEmpty(hostCfgDir) || IsReparsePoint(hostCfgDir)) return false;
            string backupPath = Path.Combine(hostCfgDir, "agy-prism-studio-config.backup.json");
            if (!IsValidConfigJsonFile(backupPath) || string.IsNullOrEmpty(installCfg)) return false;
            try
            {
                if (IsReparsePoint(installCfg)) return false;
                File.Copy(backupPath, installCfg, false);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void SafeDeleteFileNoReparsePoint(string filePath)
        {
            if (string.IsNullOrEmpty(filePath) || !File.Exists(filePath) || IsReparsePoint(filePath)) return;
            try { File.Delete(filePath); } catch { }
        }

        private static InstallManifestInfo LoadInstallManifestForUninstall(string pluginDir, string installDir)
        {
            string[] dirs = new string[] { pluginDir, installDir };
            for (int i = 0; i < dirs.Length; i++)
            {
                string d = dirs[i];
                if (string.IsNullOrEmpty(d) || !Directory.Exists(d) || IsReparsePoint(d)) continue;
                string mfPath = Path.Combine(d, "install-manifest.json");
                if (File.Exists(mfPath) && !IsReparsePoint(mfPath))
                {
                    return InstallManifestHelper.LoadFromDir(d, IsReparsePoint);
                }
            }
            try
            {
                using (Stream resStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("AGY_PAYLOAD.zip"))
                {
                    if (resStream != null)
                    {
                        using (ZipArchive archive = new ZipArchive(resStream, ZipArchiveMode.Read))
                        {
                            return InstallManifestHelper.LoadFromZip(archive, "install-manifest.json");
                        }
                    }
                }
            }
            catch { }
            return null;
        }

        private static void PurgeUserPluginData(string pluginDir, InstallManifestInfo manifest = null)
        {
            // Hard redline: never touch conversations_archive, Antigravity-Spark, or prism-knowledge-space.
            string hostCfgDir = CdpHelper.ResolveHostGeminiConfigDir(pluginDir);
            if (!string.IsNullOrEmpty(hostCfgDir) && Directory.Exists(hostCfgDir) && !IsReparsePoint(hostCfgDir))
            {
                string[] fallbackExactFiles = new string[]
                {
                    "agy-prism-studio-config.backup.json",
                    "agy-prism-studio-ai-profiles.json",
                    "agy-prism-studio-thought.json",
                    "agy-prism-studio-thought-cache.json",
                    "agy-prism-studio-usage-rollup-cache.json",
                    "agy-prism-studio-storage-guard-state.json",
                    "agy-prism-studio-sidebar.json",
                    "agy-prism-studio-sidebar.json.lock",
                    "agy-prism-studio-wallpaper.json",
                    "agy-prism-studio-suggester.json",
                };
                string[] exactFiles = InstallManifestHelper.ResolvePurgeDataFiles(manifest, fallbackExactFiles);
                for (int i = 0; i < exactFiles.Length; i++)
                {
                    SafeDeleteFileNoReparsePoint(Path.Combine(hostCfgDir, exactFiles[i]));
                }
                try
                {
                    string[] bakFiles = Directory.GetFiles(hostCfgDir, "agy-prism-studio-sidebar.json.v1*.bak");
                    for (int i = 0; i < bakFiles.Length; i++) SafeDeleteFileNoReparsePoint(bakFiles[i]);
                }
                catch { }

                string envTel = Environment.GetEnvironmentVariable("AG_PRISM_TELEMETRY_DIR");
                string geminiRoot = Path.GetDirectoryName(hostCfgDir);
                string telemetryDir = null;
                string telemetryStopRoot = geminiRoot;
                if (!string.IsNullOrEmpty(envTel) && !string.IsNullOrEmpty(envTel.Trim()))
                {
                    string matchedTelRoot;
                    if (IsAllowedTelemetryOverrideDir(envTel, geminiRoot, out matchedTelRoot))
                    {
                        telemetryDir = NormalizeDirPath(envTel.Trim());
                        telemetryStopRoot = matchedTelRoot;
                    }
                }
                else if (!string.IsNullOrEmpty(geminiRoot))
                {
                    telemetryDir = Path.Combine(geminiRoot, "antigravity", "sidecar_data", "agy-prism-studio", "telemetry");
                }
                if (!string.IsNullOrEmpty(telemetryDir) && Directory.Exists(telemetryDir) && !IsDangerousRootPath(telemetryDir))
                {
                    try
                    {
                        AssertNoReparsePointChain(telemetryDir, telemetryStopRoot);
                        SafeDeleteDirectory(telemetryDir);
                    }
                    catch { }
                }

                string envAddons = Environment.GetEnvironmentVariable("AG_PRISM_ADDONS_DIR");
                string addonsDir = null;
                string addonsStopRoot = geminiRoot;
                if (!string.IsNullOrEmpty(envAddons) && !string.IsNullOrEmpty(envAddons.Trim()))
                {
                    string matchedAddonsRoot;
                    if (IsAllowedAddonsOverrideDir(envAddons, geminiRoot, out matchedAddonsRoot))
                    {
                        addonsDir = NormalizeDirPath(envAddons.Trim());
                        addonsStopRoot = matchedAddonsRoot;
                    }
                }
                else if (!string.IsNullOrEmpty(geminiRoot))
                {
                    addonsDir = Path.Combine(geminiRoot, "antigravity", "sidecar_data", "agy-prism-studio", "addons");
                }
                if (!string.IsNullOrEmpty(addonsDir) && Directory.Exists(addonsDir) && !IsDangerousRootPath(addonsDir))
                {
                    try
                    {
                        AssertNoReparsePointChain(addonsDir, addonsStopRoot);
                        SafeDeleteDirectory(addonsDir);
                    }
                    catch { }
                }

                InstallManifestHelper.PurgeLegacyAndCompileCache(
                    hostCfgDir, geminiRoot, exactFiles, SafeDeleteFileNoReparsePoint,
                    IsDangerousRootPath, AssertNoReparsePointChain, SafeDeleteDirectory);
            }

            string envUsageCache = Environment.GetEnvironmentVariable("PRISM_USAGE_CACHE_PATH");
            string geminiRootForUsage = !string.IsNullOrEmpty(hostCfgDir) ? Path.GetDirectoryName(hostCfgDir) : null;
            string usageCacheStopRoot;
            if (IsAllowedUsageCacheOverrideFile(envUsageCache, hostCfgDir, geminiRootForUsage, out usageCacheStopRoot))
            {
                try
                {
                    string overrideFile = Path.GetFullPath(envUsageCache.Trim());
                    string overrideParent = Path.GetDirectoryName(overrideFile);
                    if (!string.IsNullOrEmpty(overrideParent) && Directory.Exists(overrideParent))
                    {
                        AssertNoReparsePointChain(overrideParent, usageCacheStopRoot);
                        SafeDeleteFileNoReparsePoint(overrideFile);
                    }
                }
                catch { }
            }
        }

        public static string ResolveNativePluginDir(InstallerOptions opts, string resolvedInstallDir)
        {
            if (opts != null && !string.IsNullOrEmpty(opts.PluginDir))
            {
                return NormalizeDirPath(opts.PluginDir);
            }
            if (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable("AG_PRISM_PLUGIN_DIR")))
            {
                return NormalizeDirPath(CdpHelper.GetDefaultNativePluginDir());
            }
            if (opts == null || string.IsNullOrEmpty(opts.InstallDir))
            {
                return NormalizeDirPath(CdpHelper.GetDefaultNativePluginDir());
            }
            string normInstall = NormalizeDirPath(resolvedInstallDir);
            string parentDir = Path.GetDirectoryName(normInstall);
            string baseName = Path.GetFileName(normInstall);
            return Path.Combine(string.IsNullOrEmpty(parentDir) ? normInstall : parentDir, (string.IsNullOrEmpty(baseName) ? "agy-prism-studio" : baseName) + "-native-plugin");
        }

        public static bool MatchesExactCommandPath(string normalizedCmd, string exactPath)
        {
            if (string.IsNullOrEmpty(normalizedCmd) || string.IsNullOrEmpty(exactPath)) return false;
            int idx = 0;
            while (idx <= normalizedCmd.Length - exactPath.Length)
            {
                int found = normalizedCmd.IndexOf(exactPath, idx, StringComparison.Ordinal);
                if (found < 0) return false;
                bool leftOk = (found == 0);
                if (!leftOk)
                {
                    char prev = normalizedCmd[found - 1];
                    leftOk = char.IsWhiteSpace(prev) || prev == '"' || prev == '\'' || prev == '=';
                }
                int afterIdx = found + exactPath.Length;
                bool rightOk = (afterIdx == normalizedCmd.Length);
                if (!rightOk)
                {
                    char next = normalizedCmd[afterIdx];
                    rightOk = char.IsWhiteSpace(next) || next == '"' || next == '\'' || next == ',' || next == ';';
                }
                if (leftOk && rightOk) return true;
                idx = found + 1;
            }
            return false;
        }

        public static bool IsExactOrphanDaemonCommand(string rawCmd, string pluginDir, bool isAntigravityMainBinary, bool hasMainWindow)
        {
            if (string.IsNullOrEmpty(rawCmd) || string.IsNullOrEmpty(pluginDir)) return false;
            string normPlugin = NormalizeDirPath(pluginDir).Replace('\\', '/').TrimEnd('/').ToLowerInvariant();
            if (string.IsNullOrEmpty(normPlugin)) return false;
            string cmd = rawCmd.Replace('\\', '/').ToLowerInvariant();
            if (cmd.Contains("--type=")) return false;

            bool matchesExactEntry =
                MatchesExactCommandPath(cmd, normPlugin + "/sidecars/daemon/main.mjs") ||
                MatchesExactCommandPath(cmd, normPlugin + "/daemon/main.mjs") ||
                MatchesExactCommandPath(cmd, normPlugin + "/watch.js");
            if (!matchesExactEntry) return false;

            if (isAntigravityMainBinary)
            {
                if (hasMainWindow) return false;
                bool hasDaemonFeature =
                    cmd.Contains("--root ") ||
                    cmd.Contains("sidecar_sdk") ||
                    cmd.Contains("--import=");
                if (!hasDaemonFeature) return false;
            }
            return true;
        }

        public static void StopNativeDaemonInDir(string pluginDir, Action<string> log)
        {
            if (string.IsNullOrEmpty(pluginDir) || !Directory.Exists(pluginDir)) return;
            int selfPid = Process.GetCurrentProcess().Id;
            HashSet<int> stoppedPids = new HashSet<int>();
            int? pid = CdpHelper.ReadNativeDaemonPid(pluginDir);
            if (pid.HasValue && pid.Value > 0 && pid.Value != selfPid)
            {
                try
                {
                    using (Process p = Process.GetProcessById(pid.Value))
                    {
                        if (!p.HasExited && CdpHelper.IsExpectedPrismDaemonProcess(p, pluginDir))
                        {
                            p.Kill();
                            p.WaitForExit(2000);
                            stoppedPids.Add(pid.Value);
                            if (log != null)
                            {
                                log(InstallerI18n.TrFormat(
                                    "Đã dừng daemon nền cục bộ (PID {0})",
                                    "Stopped local background daemon (PID {0})",
                                    pid.Value
                                ));
                            }
                        }
                    }
                }
                catch { }
            }

            // Also stop orphan daemons whose command line targets this pluginDir entry script (exact path + host gate).
            try
            {
                string normPlugin = NormalizeDirPath(pluginDir).Replace('\\', '/').TrimEnd('/').ToLowerInvariant();
                if (!string.IsNullOrEmpty(normPlugin))
                {
                    string[] procNames = new string[] { "node", "Antigravity" };
                    for (int n = 0; n < procNames.Length; n++)
                    {
                        bool isAgMain = string.Equals(procNames[n], "Antigravity", StringComparison.OrdinalIgnoreCase);
                        Process[] procs = null;
                        try { procs = Process.GetProcessesByName(procNames[n]); } catch { procs = null; }
                        if (procs == null) continue;
                        for (int i = 0; i < procs.Length; i++)
                        {
                            try
                            {
                                int candPid = procs[i].Id;
                                if (candPid == selfPid || stoppedPids.Contains(candPid)) continue;
                                if (procs[i].HasExited) continue;
                                bool hasMainWindow = false;
                                if (isAgMain)
                                {
                                    hasMainWindow = procs[i].MainWindowHandle != IntPtr.Zero;
                                    if (hasMainWindow) continue;
                                }
                                bool denied;
                                string cmd = CdpHelper.QueryProcessCommandLineFast(candPid, out denied) ?? "";
                                if (IsExactOrphanDaemonCommand(cmd, pluginDir, isAgMain, hasMainWindow))
                                {
                                    procs[i].Kill();
                                    procs[i].WaitForExit(2000);
                                    stoppedPids.Add(candPid);
                                    if (log != null)
                                    {
                                        log(InstallerI18n.TrFormat(
                                            "Đã dọn dẹp daemon nền sót lại (PID {0})",
                                            "Cleaned up orphaned background daemon (PID {0})",
                                            candPid
                                        ));
                                    }
                                }
                            }
                            catch { }
                            finally
                            {
                                try { procs[i].Dispose(); } catch { }
                            }
                        }
                    }
                }
            }
            catch { }

            string pidFile = Path.Combine(pluginDir, ".daemon.pid");
            try
            {
                if (File.Exists(pidFile) && !IsReparsePoint(pidFile))
                {
                    CdpHelper.ClearReadOnlyAndHiddenAttributes(pidFile);
                    File.Delete(pidFile);
                }
            }
            catch { }
        }

        public static string GetDirHash(string dir)
        {
            return CdpHelper.ComputeHash(NormalizeDirPath(dir).ToLowerInvariant());
        }

        public static string GetStartupShortcutPath()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), StartupLnkName);
        }

        public static AntigravityDetectResult DetectAntigravityDesktop()
        {
            AntigravityDetectResult res = new AntigravityDetectResult();
            try
            {
                Process[] procs = Process.GetProcessesByName("Antigravity");
                if (procs != null && procs.Length > 0)
                {
                    res.IsRunning = true;
                    for (int i = 0; i < procs.Length; i++)
                    {
                        try
                        {
                            if (string.IsNullOrEmpty(res.ExePath))
                            {
                                string p = procs[i].MainModule.FileName;
                                if (!string.IsNullOrEmpty(p) && File.Exists(p))
                                {
                                    res.ExePath = p;
                                }
                            }
                        }
                        catch { }
                        finally
                        {
                            try { procs[i].Dispose(); } catch { }
                        }
                    }
                }
            }
            catch { }

            if (string.IsNullOrEmpty(res.ExePath))
            {
                res.ExePath = CdpHelper.FindAntigravityExecutable(null);
            }

            if (string.IsNullOrEmpty(res.ExePath))
            {
                res.ExePath = FindAntigravityFromUninstallRegistry();
            }

            if (!string.IsNullOrEmpty(res.ExePath))
            {
                try
                {
                    FileVersionInfo fvi = FileVersionInfo.GetVersionInfo(res.ExePath);
                    res.Version = !string.IsNullOrEmpty(fvi.FileVersion) ? fvi.FileVersion : fvi.ProductVersion;
                }
                catch { }
                if (string.IsNullOrEmpty(res.Version))
                {
                    string dir = Path.GetDirectoryName(res.ExePath);
                    string versionFile = Path.Combine(dir, "version");
                    if (File.Exists(versionFile))
                    {
                        try { res.Version = File.ReadAllText(versionFile, Encoding.UTF8).Trim(); } catch { }
                    }
                }
            }

            return res;
        }

        private static string FindAntigravityFromUninstallRegistry()
        {
            RegistryKey[] roots = new RegistryKey[] { Registry.CurrentUser, Registry.LocalMachine };
            string[] subPaths = new string[]
            {
                @"Software\Microsoft\Windows\CurrentVersion\Uninstall",
                @"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
            };
            for (int r = 0; r < roots.Length; r++)
            {
                for (int sp = 0; sp < subPaths.Length; sp++)
                {
                    try
                    {
                        using (RegistryKey parent = roots[r].OpenSubKey(subPaths[sp]))
                        {
                            if (parent == null) continue;
                            string[] names = parent.GetSubKeyNames();
                            for (int i = 0; i < names.Length; i++)
                            {
                                try
                                {
                                    using (RegistryKey item = parent.OpenSubKey(names[i]))
                                    {
                                        if (item == null) continue;
                                        string disp = item.GetValue("DisplayName") as string;
                                        if (string.IsNullOrEmpty(disp)) continue;
                                        if (!disp.StartsWith("Antigravity", StringComparison.OrdinalIgnoreCase) &&
                                            !disp.StartsWith("Google Antigravity", StringComparison.OrdinalIgnoreCase)) continue;
                                        if (disp.IndexOf("IDE", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                                        if (disp.IndexOf("Tools", StringComparison.OrdinalIgnoreCase) >= 0) continue;

                                        string loc = item.GetValue("InstallLocation") as string;
                                        string exe = TryProbeAntigravityDir(loc);
                                        if (exe != null) return exe;

                                        string uninst = item.GetValue("UninstallString") as string;
                                        exe = TryProbeAntigravityFromCmd(uninst);
                                        if (exe != null) return exe;

                                        string icon = item.GetValue("DisplayIcon") as string;
                                        exe = TryProbeAntigravityFromCmd(icon);
                                        if (exe != null) return exe;
                                    }
                                }
                                catch { }
                            }
                        }
                    }
                    catch { }
                }
            }
            return null;
        }

        private static string TryProbeAntigravityDir(string dir)
        {
            if (string.IsNullOrEmpty(dir)) return null;
            string cleaned = dir.Trim().Trim('"');
            if (string.IsNullOrEmpty(cleaned)) return null;
            string exe = Path.Combine(cleaned, "Antigravity.exe");
            return File.Exists(exe) ? exe : null;
        }

        private static string TryProbeAntigravityFromCmd(string cmd)
        {
            if (string.IsNullOrEmpty(cmd)) return null;
            string s = cmd.Trim();
            string pathPart = null;
            if (s.StartsWith("\"", StringComparison.Ordinal))
            {
                int end = s.IndexOf('"', 1);
                if (end > 1) pathPart = s.Substring(1, end - 1);
            }
            else
            {
                int exeIdx = s.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
                if (exeIdx > 0) pathPart = s.Substring(0, exeIdx + 4);
            }
            if (string.IsNullOrEmpty(pathPart)) return null;
            int comma = pathPart.IndexOf(',');
            if (comma > 0) pathPart = pathPart.Substring(0, comma);
            try
            {
                return TryProbeAntigravityDir(Path.GetDirectoryName(pathPart));
            }
            catch
            {
                return null;
            }
        }

        public static void StopWatcherInDir(string dir, Action<string> log)
        {
            if (!Directory.Exists(dir)) return;
            string hash = GetDirHash(dir);
            string[] stopEventNames = new string[] { "Local\\AgyPrismStudioStop_" + hash, "Local\\ObsidianPrismStop_" + hash };
            for (int e = 0; e < stopEventNames.Length; e++)
            {
                try
                {
                    using (EventWaitHandle stopEvt = EventWaitHandle.OpenExisting(stopEventNames[e]))
                    {
                        stopEvt.Set();
                    }
                }
                catch { }
            }

            string pidFile = Path.Combine(dir, ".watch.pid");
            if (File.Exists(pidFile))
            {
                try
                {
                    int pid;
                    if (int.TryParse(File.ReadAllText(pidFile, Encoding.UTF8).Trim(), out pid) &&
                        pid > 0 &&
                        pid != Process.GetCurrentProcess().Id)
                    {
                        try
                        {
                            using (Process p = Process.GetProcessById(pid))
                            {
                                if (!p.HasExited && CdpHelper.IsExpectedPrismDaemonProcess(p, dir))
                                {
                                    if (!p.WaitForExit(2000))
                                    {
                                        p.Kill();
                                        p.WaitForExit(2000);
                                    }
                                    if (log != null)
                                    {
                                        log(InstallerI18n.TrFormat(
                                            "Đã dừng tiến trình Watcher đang chạy (PID {0})",
                                            "Stopped running watcher process (PID {0})",
                                            pid
                                        ));
                                    }
                                }
                            }
                        }
                        catch { }
                    }
                }
                catch { }
                try
                {
                    if (File.Exists(pidFile) && !IsReparsePoint(pidFile))
                    {
                        CdpHelper.ClearReadOnlyAndHiddenAttributes(pidFile);
                        File.Delete(pidFile);
                    }
                }
                catch { }
            }

            int selfPid = Process.GetCurrentProcess().Id;
            string normalizedDir = NormalizeDirPath(dir).TrimEnd('\\', '/').ToLowerInvariant();
            string normalizedDirPrefix = normalizedDir + "\\";
            string normalizedDirSlash = normalizedDir.Replace('\\', '/');
            string[] watcherNames = new string[] { WatcherExeName, LegacyWatcherExeName };
            for (int w = 0; w < watcherNames.Length; w++)
            {
                string expectedWatcherExeSlash = (normalizedDirSlash + "/" + watcherNames[w]).ToLowerInvariant();
                try
                {
                    Process[] procs = Process.GetProcessesByName(Path.GetFileNameWithoutExtension(watcherNames[w]));
                    for (int i = 0; i < procs.Length; i++)
                    {
                        try
                        {
                            int candPid = procs[i].Id;
                            if (candPid == selfPid) continue;
                            bool belongsToDir = false;
                            try
                            {
                                string path = procs[i].MainModule.FileName;
                                if (!string.IsNullOrEmpty(path) &&
                                    Path.GetFullPath(path).ToLowerInvariant().StartsWith(normalizedDirPrefix, StringComparison.Ordinal))
                                {
                                    belongsToDir = true;
                                }
                            }
                            catch
                            {
                                bool denied;
                                string cmd = (CdpHelper.QueryProcessCommandLineFast(candPid, out denied) ?? "").Replace('\\', '/').ToLowerInvariant();
                                if (!string.IsNullOrEmpty(cmd) &&
                                    (MatchesExactCommandPath(cmd, expectedWatcherExeSlash) ||
                                     (cmd.Contains("--dir ") && MatchesExactCommandPath(cmd, normalizedDirSlash))))
                                {
                                    belongsToDir = true;
                                }
                            }
                            if (belongsToDir)
                            {
                                if (!procs[i].WaitForExit(1500))
                                {
                                    procs[i].Kill();
                                    procs[i].WaitForExit(1500);
                                }
                            }
                        }
                        catch { }
                        finally
                        {
                            try { procs[i].Dispose(); } catch { }
                        }
                    }
                }
                catch { }
            }
        }

        public static void StopLegacyNodeWatchers(Action<string> log)
        {
            try
            {
                string lnkPath = GetStartupShortcutPath();
                if (File.Exists(lnkPath))
                {
                    string workDir = ReadShortcutWorkingDir(lnkPath);
                    if (!string.IsNullOrEmpty(workDir) && Directory.Exists(workDir))
                    {
                        string legacyPidFile = Path.Combine(workDir, ".watch.pid");
                        if (File.Exists(legacyPidFile))
                        {
                            int pid;
                            if (int.TryParse(File.ReadAllText(legacyPidFile, Encoding.UTF8).Trim(), out pid) &&
                                pid > 0 &&
                                pid != Process.GetCurrentProcess().Id)
                            {
                                try
                                {
                                    using (Process p = Process.GetProcessById(pid))
                                    {
                                        if (!p.HasExited && string.Equals(p.ProcessName, "node", StringComparison.OrdinalIgnoreCase))
                                        {
                                            p.Kill();
                                            p.WaitForExit(1500);
                                            if (log != null)
                                            {
                                                log(InstallerI18n.TrFormat(
                                                    "Đã dừng Watcher script cũ (PID {0})",
                                                    "Stopped legacy script watcher (PID {0})",
                                                    pid
                                                ));
                                            }
                                        }
                                    }
                                }
                                catch { }
                            }
                            try { File.Delete(legacyPidFile); } catch { }
                        }
                    }
                }
            }
            catch { }

            try
            {
                int selfPid = Process.GetCurrentProcess().Id;
                Process[] nodeProcs = Process.GetProcessesByName("node");
                for (int i = 0; i < nodeProcs.Length; i++)
                {
                    Process p = nodeProcs[i];
                    try
                    {
                        int pid = p.Id;
                        if (pid <= 0 || pid == selfPid) continue;
                        bool exited = false;
                        try { exited = p.HasExited; } catch { continue; }
                        if (exited) continue;

                        bool accessDenied;
                        string cmd = CdpHelper.QueryProcessCommandLineFast(pid, out accessDenied);
                        if (accessDenied || string.IsNullOrEmpty(cmd)) continue;
                        if ((cmd.IndexOf("agy-prism-studio", StringComparison.OrdinalIgnoreCase) >= 0 ||
                             cmd.IndexOf("obsidian-prism", StringComparison.OrdinalIgnoreCase) >= 0 ||
                             cmd.IndexOf("agy-claude-style", StringComparison.OrdinalIgnoreCase) >= 0) &&
                            cmd.IndexOf("inject.js", StringComparison.OrdinalIgnoreCase) >= 0 &&
                            cmd.IndexOf("--watch", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            if (!p.HasExited && string.Equals(p.ProcessName, "node", StringComparison.OrdinalIgnoreCase))
                            {
                                p.Kill();
                                p.WaitForExit(1500);
                                if (log != null)
                                {
                                    log(InstallerI18n.TrFormat(
                                        "Đã thay thế Watcher Node cũ (PID {0})",
                                        "Replaced legacy Node watcher (PID {0})",
                                        pid
                                    ));
                                }
                            }
                        }
                    }
                    catch { }
                    finally
                    {
                        try { p.Dispose(); } catch { }
                    }
                }
            }
            catch { }
        }

        private static string ReadShortcutWorkingDir(string lnkPath)
        {
            try
            {
                WindowsLnkInfo info = WindowsLnkCodec.ReadFile(lnkPath);
                return info != null ? info.WorkingDir : null;
            }
            catch
            {
                return null;
            }
        }

        public static string QuotePathArgumentStrict(string value, string paramName)
        {
            if (string.IsNullOrEmpty(value)) return "\"\"";
            if (value.IndexOf('"') >= 0 || value.IndexOf('\r') >= 0 || value.IndexOf('\n') >= 0 || value.IndexOf('\0') >= 0)
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Tham số đường dẫn {0} chứa dấu ngoặc kép hoặc ký tự điều khiển không hợp lệ; đã từ chối thao tác",
                    "Path argument {0} contains illegal quotes or control characters; operation refused",
                    paramName
                ));
            }
            int trailingBackslashes = 0;
            for (int i = value.Length - 1; i >= 0 && value[i] == '\\'; i--)
            {
                trailingBackslashes++;
            }
            if (trailingBackslashes > 0)
            {
                return "\"" + value + new string('\\', trailingBackslashes) + "\"";
            }
            return "\"" + value + "\"";
        }

        public static void CreateStartupShortcut(string installDir, string pluginDir)
        {
            string lnkPath = GetStartupShortcutPath();
            string startupDir = Path.GetDirectoryName(lnkPath);
            if (!string.IsNullOrEmpty(startupDir) && !Directory.Exists(startupDir))
            {
                Directory.CreateDirectory(startupDir);
            }
            if (File.Exists(lnkPath) && !IsReparsePoint(lnkPath))
            {
                CdpHelper.ClearReadOnlyAndHiddenAttributes(lnkPath);
            }
            string targetExe = Path.Combine(installDir, WatcherExeName);
            string shortcutArgs = "--watch";
            if (!string.IsNullOrEmpty(pluginDir))
            {
                shortcutArgs += " --plugin-dir " + QuotePathArgumentStrict(pluginDir, "--plugin-dir");
            }
            string explicitLang = InstallerI18n.ExplicitLang;
            if (!string.IsNullOrEmpty(explicitLang))
            {
                shortcutArgs += " --lang " + explicitLang;
            }
            WindowsLnkCodec.SaveNewShortcut(
                lnkPath,
                targetExe,
                shortcutArgs,
                NormalizeDirPath(installDir),
                "AGY Prism Studio (agy-prism-studio) watcher"
            );
        }

        public static void RegisterUninstallEntry(string installDir, string version)
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(UninstallRegSubKey))
            {
                if (key == null) return;
                string exePath = Path.Combine(installDir, SelfInstalledExeName);
                key.SetValue(
                    "DisplayName",
                    InstallerI18n.Tr(
                        "AGY Prism Studio (Bộ giao diện quang học & chuyển động cho Antigravity)",
                        "AGY Prism Studio (Optical UI & Motion Suite for Antigravity)"),
                    RegistryValueKind.String
                );
                key.SetValue("DisplayVersion", version ?? "1.0.9-beta.2", RegistryValueKind.String);
                key.SetValue("Publisher", "Dung-Vu", RegistryValueKind.String);
                key.SetValue("InstallLocation", installDir, RegistryValueKind.String);
                key.SetValue("DisplayIcon", exePath + ",0", RegistryValueKind.String);
                key.SetValue("UninstallString", QuotePathArgumentStrict(exePath, "UninstallString") + " --uninstall", RegistryValueKind.String);
                key.SetValue("QuietUninstallString", QuotePathArgumentStrict(exePath, "QuietUninstallString") + " --uninstall --silent", RegistryValueKind.String);
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }

        private static bool IsExecutableLikeFile(string path)
        {
            if (string.IsNullOrEmpty(path)) return false;
            string ext = Path.GetExtension(path);
            return string.Equals(ext, ".exe", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(ext, ".dll", StringComparison.OrdinalIgnoreCase);
        }

        private static void CleanupStaleOldFiles(string dir, int depth = 0)
        {
            if (depth > 8 || string.IsNullOrEmpty(dir) || !Directory.Exists(dir) || IsReparsePoint(dir)) return;
            try
            {
                string[] oldFiles = Directory.GetFiles(dir, "*.old.*", SearchOption.TopDirectoryOnly);
                for (int i = 0; i < oldFiles.Length; i++)
                {
                    try
                    {
                        if (!IsReparsePoint(oldFiles[i]))
                        {
                            CdpHelper.ClearReadOnlyAndHiddenAttributes(oldFiles[i]);
                            File.Delete(oldFiles[i]);
                        }
                    }
                    catch { }
                }
            }
            catch { }
            if (depth >= 8) return;
            try
            {
                string[] subDirs = Directory.GetDirectories(dir);
                for (int i = 0; i < subDirs.Length; i++)
                {
                    if (!IsReparsePoint(subDirs[i]))
                    {
                        CleanupStaleOldFiles(subDirs[i], depth + 1);
                    }
                }
            }
            catch { }
        }

        private static void WriteZipEntryWithRetry(ZipArchiveEntry entry, string destPath)
        {
            uint preTag;
            if (IsReparsePoint(destPath, out preTag))
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Tệp đích là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối ghi đè: {1}",
                    "Target file is a symbolic link or reparse point [{0}]; overwrite refused: {1}",
                    CdpHelper.DescribeReparseTag(preTag),
                    destPath
                ));
            }

            byte[] payloadBytes;
            using (Stream inStream = entry.Open())
            using (MemoryStream ms = new MemoryStream())
            {
                inStream.CopyTo(ms);
                payloadBytes = ms.ToArray();
            }

            int pid = Process.GetCurrentProcess().Id;
            int seq = Interlocked.Increment(ref _fileWriteSeq);
            string tmpPath = destPath + ".tmp." + pid + "." + seq;
            bool isExe = IsExecutableLikeFile(destPath);
            int[] backoffs = new int[] { 60, 120, 220, 350, 500 };
            Exception lastErr = null;

            try
            {
                for (int attempt = 0; attempt <= backoffs.Length; attempt++)
                {
                    try
                    {
                        uint curTag;
                        if (IsReparsePoint(destPath, out curTag))
                        {
                            throw new InvalidOperationException(InstallerI18n.TrFormat(
                                "Tệp đích là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối ghi đè: {1}",
                                "Target file is a symbolic link or reparse point [{0}]; overwrite refused: {1}",
                                CdpHelper.DescribeReparseTag(curTag),
                                destPath
                            ));
                        }
                        if (!File.Exists(destPath))
                        {
                            // Write brand-new files atomically via CreateNew to avoid double AV scan and lock retries.
                            using (FileStream directStream = new FileStream(destPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                            {
                                directStream.Write(payloadBytes, 0, payloadBytes.Length);
                            }
                            return;
                        }

                        if (IsReparsePoint(tmpPath))
                        {
                            throw new InvalidOperationException(InstallerI18n.TrFormat(
                                "Đích tạm là liên kết tượng trưng hoặc reparse point; đã từ chối ghi: {0}",
                                "Temporary target is a symbolic link or reparse point; write refused: {0}",
                                tmpPath
                            ));
                        }

                        using (FileStream tmpStream = new FileStream(tmpPath, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            tmpStream.Write(payloadBytes, 0, payloadBytes.Length);
                        }

                        if (!File.Exists(destPath))
                        {
                            File.Move(tmpPath, destPath);
                            return;
                        }

                        CdpHelper.ClearReadOnlyAndHiddenAttributes(destPath);
                        try
                        {
                            CdpHelper.AtomicReplaceFile(tmpPath, destPath);
                            return;
                        }
                        catch (Exception replaceEx)
                        {
                            if (!(replaceEx is IOException) && !(replaceEx is UnauthorizedAccessException))
                            {
                                throw;
                            }
                            if (isExe)
                            {
                                // Windows allows renaming a running/AV-scanned PE image to .old before moving the new exe in; rollback on failure.
                                string staleOld = destPath + ".old." + pid + "." + seq + "." + attempt;
                                bool movedToOld = false;
                                try
                                {
                                    uint preMoveTag;
                                    if (IsReparsePoint(destPath, out preMoveTag))
                                    {
                                        throw new InvalidOperationException(InstallerI18n.TrFormat(
                                            "Tệp đích là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối ghi đè: {1}",
                                            "Target file is a symbolic link or reparse point [{0}]; overwrite refused: {1}",
                                            CdpHelper.DescribeReparseTag(preMoveTag),
                                            destPath
                                        ));
                                    }
                                    CdpHelper.ClearReadOnlyAndHiddenAttributes(destPath);
                                    File.Move(destPath, staleOld);
                                    movedToOld = true;
                                    File.Move(tmpPath, destPath);
                                    try { File.Delete(staleOld); } catch { }
                                    return;
                                }
                                catch (Exception moveEx)
                                {
                                    if (movedToOld && File.Exists(staleOld) && !File.Exists(destPath))
                                    {
                                        try { File.Move(staleOld, destPath); } catch { }
                                    }
                                    if (moveEx is InvalidOperationException) throw;
                                    throw replaceEx;
                                }
                            }
                            else
                            {
                                // For non-PE files shared read-only by Sidecar, re-check reparse point before overwriting via FileShare.ReadWrite.
                                uint fallbackTag;
                                if (IsReparsePoint(destPath, out fallbackTag))
                                {
                                    throw new InvalidOperationException(InstallerI18n.TrFormat(
                                        "Tệp đích là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối ghi đè: {1}",
                                        "Target file is a symbolic link or reparse point [{0}]; overwrite refused: {1}",
                                        CdpHelper.DescribeReparseTag(fallbackTag),
                                        destPath
                                    ));
                                }
                                CdpHelper.ClearReadOnlyAndHiddenAttributes(destPath);
                                using (FileStream outStream = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.ReadWrite))
                                {
                                    outStream.Write(payloadBytes, 0, payloadBytes.Length);
                                }
                                try { if (File.Exists(tmpPath)) File.Delete(tmpPath); } catch { }
                                return;
                            }
                        }
                    }
                    catch (IOException ioEx)
                    {
                        lastErr = ioEx;
                        try { if (File.Exists(tmpPath)) File.Delete(tmpPath); } catch { }
                        if (attempt < backoffs.Length) Thread.Sleep(backoffs[attempt]);
                    }
                    catch (UnauthorizedAccessException uaEx)
                    {
                        lastErr = uaEx;
                        try { if (File.Exists(tmpPath)) File.Delete(tmpPath); } catch { }
                        if (attempt < backoffs.Length) Thread.Sleep(backoffs[attempt]);
                    }
                }
            }
            finally
            {
                try { if (File.Exists(tmpPath)) File.Delete(tmpPath); } catch { }
            }

            if (lastErr != null)
            {
                throw lastErr;
            }
        }

        private static void CopyFileWithRetry(string srcPath, string destPath, bool overwrite)
        {
            if (string.IsNullOrEmpty(srcPath) || string.IsNullOrEmpty(destPath)) return;
            uint srcTag;
            if (IsReparsePoint(srcPath, out srcTag))
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Tệp nguồn là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối sao chép: {1}",
                    "Source file is a symbolic link or reparse point [{0}]; copy refused: {1}",
                    CdpHelper.DescribeReparseTag(srcTag),
                    srcPath
                ));
            }
            uint dstTag;
            if (IsReparsePoint(destPath, out dstTag))
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Tệp đích là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối ghi đè: {1}",
                    "Target file is a symbolic link or reparse point [{0}]; overwrite refused: {1}",
                    CdpHelper.DescribeReparseTag(dstTag),
                    destPath
                ));
            }
            if (!overwrite && File.Exists(destPath)) return;
            int pid = Process.GetCurrentProcess().Id;
            int seq = Interlocked.Increment(ref _fileWriteSeq);
            bool isExe = IsExecutableLikeFile(destPath);
            int[] backoffs = new int[] { 60, 120, 220, 350 };
            Exception lastErr = null;
            for (int attempt = 0; attempt <= backoffs.Length; attempt++)
            {
                try
                {
                    uint curDstTag;
                    if (IsReparsePoint(destPath, out curDstTag))
                    {
                        throw new InvalidOperationException(InstallerI18n.TrFormat(
                            "Tệp đích là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối ghi đè: {1}",
                            "Target file is a symbolic link or reparse point [{0}]; overwrite refused: {1}",
                            CdpHelper.DescribeReparseTag(curDstTag),
                            destPath
                        ));
                    }
                    if (File.Exists(destPath))
                    {
                        CdpHelper.ClearReadOnlyAndHiddenAttributes(destPath);
                    }
                    File.Copy(srcPath, destPath, overwrite);
                    return;
                }
                catch (Exception copyEx)
                {
                    if (!(copyEx is IOException) && !(copyEx is UnauthorizedAccessException))
                    {
                        throw;
                    }
                    lastErr = copyEx;
                    if (isExe && overwrite && File.Exists(destPath))
                    {
                        uint preMoveTag;
                        if (IsReparsePoint(destPath, out preMoveTag))
                        {
                            throw new InvalidOperationException(InstallerI18n.TrFormat(
                                "Tệp đích là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối ghi đè: {1}",
                                "Target file is a symbolic link or reparse point [{0}]; overwrite refused: {1}",
                                CdpHelper.DescribeReparseTag(preMoveTag),
                                destPath
                            ));
                        }
                        string staleOld = destPath + ".old." + pid + "." + seq + "." + attempt;
                        bool movedToOld = false;
                        try
                        {
                            CdpHelper.ClearReadOnlyAndHiddenAttributes(destPath);
                            File.Move(destPath, staleOld);
                            movedToOld = true;
                            File.Copy(srcPath, destPath, true);
                            try { File.Delete(staleOld); } catch { }
                            return;
                        }
                        catch
                        {
                            if (movedToOld && File.Exists(staleOld) && !File.Exists(destPath))
                            {
                                try { File.Move(staleOld, destPath); } catch { }
                            }
                        }
                    }
                    if (attempt < backoffs.Length) Thread.Sleep(backoffs[attempt]);
                }
            }
            if (lastErr != null) throw lastErr;
        }

        private static void TryCleanupLegacyObsidianInstall(string installDir, bool cleanAutostart, bool migrateConfig, Action<string> log)
        {
            InstallManifestHelper.CleanupLegacyObsidianInstall(
                installDir, GetDefaultInstallDir(), cleanAutostart, migrateConfig,
                Path.GetDirectoryName(GetStartupShortcutPath()), LegacyStartupLnkName,
                (d) => StopWatcherInDir(d, log), IsDangerousRootPath, IsReparsePoint, IsValidConfigJsonFile,
                (s, d) => CopyFileWithRetry(s, d, false), SafeDeleteFileNoReparsePoint, SafeDeleteDirectory,
                () => Registry.CurrentUser.DeleteSubKeyTree(LegacyUninstallRegSubKey, false));
        }

        private static void TryCleanupLegacySiblingPluginDir(string pluginDir, Action<string> log)
        {
            InstallManifestHelper.CleanupLegacySiblingPluginDirs(
                pluginDir, (d) => StopNativeDaemonInDir(d, log), IsDangerousRootPath, IsReparsePoint,
                IsValidConfigJsonFile, (s, d) => CopyFileWithRetry(s, d, false), SafeDeleteDirectory,
                (legacyDir) =>
                {
                    if (log != null) log(InstallerI18n.TrFormat("Đã dọn dẹp thư mục plugin cũ: {0}", "Cleaned up legacy plugin directory: {0}", legacyDir));
                });
        }

        public static string ReadInstalledVersion(string pluginDir, string installDir)
        {
            string[] candidates = new string[]
            {
                !string.IsNullOrEmpty(pluginDir) ? Path.Combine(pluginDir, "install-manifest.json") : null,
                !string.IsNullOrEmpty(installDir) ? Path.Combine(installDir, "install-manifest.json") : null,
                !string.IsNullOrEmpty(installDir) ? Path.Combine(installDir, "manifest.json") : null,
                !string.IsNullOrEmpty(pluginDir) ? Path.Combine(pluginDir, "plugin.json") : null,
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                string fp = candidates[i];
                if (string.IsNullOrEmpty(fp) || !File.Exists(fp) || IsReparsePoint(fp)) continue;
                try
                {
                    Dictionary<string, object> obj = MiniJson.ParseObject(File.ReadAllText(fp, Encoding.UTF8));
                    object vObj;
                    if (obj != null && obj.TryGetValue("version", out vObj))
                    {
                        string ver = (vObj as string ?? "").Trim();
                        if (!string.IsNullOrEmpty(ver)) return ver;
                    }
                }
                catch { }
            }
            return null;
        }

        public static bool IsWatcherAliveInDir(string installDir)
        {
            if (string.IsNullOrEmpty(installDir)) return false;
            string pidPath = Path.Combine(installDir, ".watch.pid");
            if (!File.Exists(pidPath) || IsReparsePoint(pidPath)) return false;
            try
            {
                string raw = File.ReadAllText(pidPath, Encoding.UTF8).Trim();
                int pid;
                if (!int.TryParse(raw, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out pid) || pid <= 0) return false;
                using (Process p = Process.GetProcessById(pid))
                {
                    if (p.HasExited) return false;
                    string name = (p.ProcessName ?? "").ToLowerInvariant();
                    return name == "agy-prism-studio-watcher" || name == "obsidian-prism-watcher";
                }
            }
            catch { return false; }
        }

        public static string BuildHelpText()
        {
            return InstallerStrings.SetupHelpText();
        }

        public static string BuildFailureHint(Exception ex, string stepCode)
        {
            Exception root = ex is InstallerStepException && ex.InnerException != null ? ex.InnerException : ex;
            return InstallerStrings.BuildSetupFailureHint(root, stepCode);
        }

        public static string FormatFailureLogBlock(Exception ex)
        {
            InstallerStepException stepEx = ex as InstallerStepException;
            Exception root = (stepEx != null && stepEx.InnerException != null) ? stepEx.InnerException : ex;
            string stepLabel = stepEx != null ? (stepEx.StepLabel + " [" + stepEx.StepCode + "]") : InstallerI18n.Tr("Cài đặt", "Installation");
            string targetPath = stepEx != null ? stepEx.TargetPath : "";
            string hint = stepEx != null && !string.IsNullOrEmpty(stepEx.Hint)
                ? stepEx.Hint
                : BuildFailureHint(ex, stepEx != null ? stepEx.StepCode : "");
            string exType = root != null ? root.GetType().FullName : "UnknownException";
            string rawMsg = root != null ? root.Message : (ex != null ? ex.Message : InstallerI18n.Tr("Lỗi không xác định", "Unknown error"));

            StringBuilder sb = new StringBuilder();
            sb.Append(InstallerI18n.Tr("Bước lỗi: ", "Failed step: ")).Append(stepLabel);
            sb.Append(InstallerI18n.Tr("\r\nLoại ngoại lệ: ", "\r\nException type: ")).Append(exType);
            if (!string.IsNullOrEmpty(targetPath))
            {
                sb.Append(InstallerI18n.Tr("\r\nĐường dẫn đích: ", "\r\nTarget path: ")).Append(targetPath);
            }
            sb.Append(InstallerI18n.Tr("\r\nChi tiết lỗi: ", "\r\nError detail: ")).Append(rawMsg);
            if (!string.IsNullOrEmpty(hint))
            {
                sb.Append(InstallerI18n.Tr("\r\nGợi ý khắc phục: ", "\r\nSuggested fix: ")).Append(hint);
            }
            return sb.ToString();
        }

        public static OperationResult RunInstall(InstallerOptions opts, Action<int, string> progress)
        {
            string currentStep = "validate-paths";
            string currentStepLabel = InstallerI18n.Tr("Kiểm tra đường dẫn cài đặt", "Validate install paths");
            string currentTargetPath = "";
            try
            {
                OperationResult result = new OperationResult();
                result.Mode = "install";
                string installDir = NormalizeDirPath(string.IsNullOrEmpty(opts.InstallDir) ? GetDefaultInstallDir() : opts.InstallDir);
                string pluginDir = ResolveNativePluginDir(opts, installDir);
                currentTargetPath = installDir;
                if (IsDangerousRootPath(installDir))
                {
                    throw new InvalidOperationException(InstallerI18n.TrFormat(
                        "Đã từ chối dùng thư mục gốc hệ thống hoặc người dùng được bảo vệ làm thư mục cài đặt: {0}",
                        "Refused to use protected system or user root directory as install directory: {0}",
                        installDir
                    ));
                }
                if (!string.IsNullOrEmpty(pluginDir) && IsDangerousRootPath(pluginDir))
                {
                    currentTargetPath = pluginDir;
                    throw new InvalidOperationException(InstallerI18n.TrFormat(
                        "Đã từ chối dùng thư mục gốc hệ thống hoặc người dùng được bảo vệ làm thư mục plugin: {0}",
                        "Refused to use protected system or user root directory as plugin directory: {0}",
                        pluginDir
                    ));
                }
                result.InstallDir = installDir;
                result.PluginDir = pluginDir;

                Action<int, string> report = (pct, msg) =>
                {
                    if (progress != null) progress(pct, msg);
                };

                currentStep = "detect-host";
                currentStepLabel = InstallerI18n.Tr("Kiểm tra môi trường Antigravity", "Detect Antigravity environment");
                currentTargetPath = "";
                report(10, InstallerI18n.Tr("Đang dò tìm môi trường Antigravity Desktop cục bộ...", "Detecting local Antigravity Desktop environment..."));
                AntigravityDetectResult ag = DetectAntigravityDesktop();
                result.AntigravityExe = ag.ExePath;
                result.AntigravityVersion = ag.Version;
                if (!string.IsNullOrEmpty(ag.ExePath))
                {
                    report(18, InstallerI18n.TrFormat(
                        "Đã tìm thấy Antigravity Desktop{0}: {1}",
                        "Found Antigravity Desktop{0}: {1}",
                        string.IsNullOrEmpty(ag.Version) ? "" : " (" + ag.Version + ")",
                        ag.ExePath
                    ));
                }
                else
                {
                    report(18, InstallerI18n.Tr(
                        "Không tìm thấy Antigravity.exe ở vị trí mặc định; tiếp tục cài đặt kèm Watcher CDP tự động",
                        "Antigravity.exe not found in default locations; continuing install with automatic CDP watcher"));
                }

                currentStep = "stop-legacy";
                currentStepLabel = InstallerI18n.Tr("Dừng Watcher & daemon cũ", "Stop legacy watcher & daemon");
                currentTargetPath = installDir;
                report(28, InstallerI18n.Tr("Đang dừng các tiến trình Watcher hiện có (nếu có)...", "Stopping existing watcher processes (if any)..."));
                StopWatcherInDir(installDir, (m) => report(32, m));
                StopNativeDaemonInDir(pluginDir, (m) => report(34, m));
                if (!opts.NoKillLegacy)
                {
                    StopLegacyNodeWatchers((m) => report(35, m));
                }

                currentStep = "prepare-dirs";
                currentStepLabel = InstallerI18n.Tr("Kiểm tra & chuẩn bị thư mục cài đặt", "Validate & prepare install directories");
                report(45, InstallerI18n.Tr("Đang triển khai plugin cục bộ & tài nguyên Watcher độc lập...", "Deploying local plugin & standalone watcher resources..."));
                currentTargetPath = installDir;
                AssertNoReparsePointChain(installDir, ResolveInstallChainStopRoot(installDir));
                Directory.CreateDirectory(installDir);
                TryCleanupLegacyObsidianInstall(installDir, !opts.NoAutostart, true, (m) => report(46, m));
                if (!string.IsNullOrEmpty(pluginDir))
                {
                    currentTargetPath = pluginDir;
                    AssertNoReparsePointChain(pluginDir, ResolveInstallChainStopRoot(pluginDir));
                    Directory.CreateDirectory(pluginDir);
                    TryCleanupLegacySiblingPluginDir(pluginDir, (m) => report(46, m));
                }

                RestoreUserConfigBackupIfNeeded(installDir, pluginDir);

                string installCfgPath = Path.Combine(installDir, "config.json");
                string pluginCfgPath = !string.IsNullOrEmpty(pluginDir) ? Path.Combine(pluginDir, "config.json") : null;
                bool hadInstallCfg = File.Exists(installCfgPath);
                bool hadPluginCfg = !string.IsNullOrEmpty(pluginCfgPath) && File.Exists(pluginCfgPath);
                if (!hadInstallCfg && hadPluginCfg)
                {
                    try { CopyFileWithRetry(pluginCfgPath, installCfgPath, false); hadInstallCfg = File.Exists(installCfgPath); } catch { }
                }
                else if (hadInstallCfg && hadPluginCfg)
                {
                    try
                    {
                        if (File.GetLastWriteTimeUtc(pluginCfgPath) > File.GetLastWriteTimeUtc(installCfgPath))
                        {
                            CopyFileWithRetry(pluginCfgPath, installCfgPath, true);
                        }
                    }
                    catch { }
                }

                currentStep = "extract-payload";
                currentStepLabel = InstallerI18n.Tr("Giải nén tệp plugin & Watcher", "Extract plugin & watcher files");
                bool preservedConfig = false;
                const string nativePrefix = "native-plugin/";
                InstallManifestInfo installM = null, pluginM = null;
                bool hasNativeManifestInZip = false;
                using (Stream resStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("AGY_PAYLOAD.zip"))
                {
                    if (resStream == null) throw new InvalidOperationException(InstallerI18n.Tr("Thiếu tài nguyên nhúng AGY_PAYLOAD.zip trong trình cài đặt", "Embedded installer resource AGY_PAYLOAD.zip is missing"));
                    using (ZipArchive archive = new ZipArchive(resStream, ZipArchiveMode.Read))
                    {
                        InstallManifestHelper.LoadArchiveManifests(archive, out installM, out pluginM);
                        hasNativeManifestInZip = archive.GetEntry("native-plugin/install-manifest.json") != null;
                        if (!hasNativeManifestInZip && installM != null) pluginM = installM;
                        HashSet<string> verifiedParentDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                        foreach (ZipArchiveEntry entry in archive.Entries)
                        {
                            if (string.IsNullOrEmpty(entry.Name)) continue;
                            string normFull = entry.FullName.Replace('\\', '/');
                            bool isNative = normFull.StartsWith(nativePrefix, StringComparison.OrdinalIgnoreCase);
                            string relPath = isNative ? normFull.Substring(nativePrefix.Length) : normFull;
                            string targetRoot = isNative ? pluginDir : installDir;
                            if (string.IsNullOrEmpty(relPath) || string.IsNullOrEmpty(targetRoot)) continue;

                            string destPath = ResolveSafeZipEntryDestPath(targetRoot, relPath);
                            currentTargetPath = destPath;
                            string parent = Path.GetDirectoryName(destPath);
                            if (!string.IsNullOrEmpty(parent) && verifiedParentDirs.Add(parent + "\0" + targetRoot))
                            {
                                Directory.CreateDirectory(parent);
                                AssertNoReparsePointChain(parent, targetRoot);
                            }
                            uint destTag;
                            if (IsReparsePoint(destPath, out destTag))
                                throw new InvalidOperationException(InstallerI18n.TrFormat("Tệp đích là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối ghi đè: {1}", "Target file is a symbolic link or reparse point [{0}]; overwrite refused: {1}", CdpHelper.DescribeReparseTag(destTag), destPath));
                            if (InstallManifestHelper.ShouldSkipProtectedExtract(relPath, isNative, destPath, installM, pluginM, ref preservedConfig)) continue;
                            WriteZipEntryWithRetry(entry, destPath);
                        }
                    }
                }
                if (!hasNativeManifestInZip && !string.IsNullOrEmpty(pluginDir))
                {
                    string rootManifestSrc = Path.Combine(installDir, "install-manifest.json");
                    string pluginManifestDest = ResolveSafeZipEntryDestPath(pluginDir, "install-manifest.json");
                    if (File.Exists(rootManifestSrc) && !IsReparsePoint(rootManifestSrc) && Directory.Exists(pluginDir))
                    {
                        AssertNoReparsePointChain(pluginDir, pluginDir);
                        uint mfDestTag;
                        if (IsReparsePoint(pluginManifestDest, out mfDestTag))
                            throw new InvalidOperationException(InstallerI18n.TrFormat("Tệp đích là liên kết tượng trưng hoặc reparse point [{0}]; đã từ chối ghi đè: {1}", "Target file is a symbolic link or reparse point [{0}]; overwrite refused: {1}", CdpHelper.DescribeReparseTag(mfDestTag), pluginManifestDest));
                        CopyFileWithRetry(rootManifestSrc, pluginManifestDest, true);
                    }
                }
                InstallManifestHelper.CleanupBothDirs(installDir, pluginDir, installM, pluginM, IsReparsePoint, AssertNoReparsePointChain);
                CleanupStaleOldFiles(installDir);
                CleanupStaleOldFiles(pluginDir);
                CleanupStaleRemovedSelfTempFiles();

                if (hadInstallCfg && !string.IsNullOrEmpty(pluginCfgPath) && File.Exists(installCfgPath))
                {
                    try { CopyFileWithRetry(installCfgPath, pluginCfgPath, true); } catch { }
                }
                result.PreservedExistingConfig = preservedConfig;
                result.NativePluginDeployed = !string.IsNullOrEmpty(pluginDir) && File.Exists(Path.Combine(pluginDir, "plugin.json"));

                currentStep = "sync-registry";
                currentStepLabel = InstallerI18n.Tr("Đăng ký cấu hình plugin Antigravity", "Register Antigravity plugin config");
                currentTargetPath = pluginDir ?? "";
                if (!string.IsNullOrEmpty(pluginDir))
                {
                    string regReason;
                    bool regOk = CdpHelper.SyncHostPluginRegistry(pluginDir, true, out regReason);
                    if (!regOk && !string.IsNullOrEmpty(regReason))
                    {
                        string warn = InstallerI18n.TrFormat(
                            "[!] Không thể tự động cập nhật sổ đăng ký plugin Host (không nghiêm trọng): {0}",
                            "[!] Could not update host plugin registry automatically (non-fatal): {0}",
                            regReason
                        );
                        result.Warnings.Add(warn);
                        report(60, warn);
                    }
                }
                report(62, preservedConfig
                    ? InstallerI18n.Tr("Đã giữ nguyên config.json hiện có và triển khai plugin cục bộ", "Preserved existing config.json and deployed local plugin")
                    : InstallerI18n.Tr("Đã triển khai plugin cục bộ và ghi config.json mặc định", "Deployed local plugin and wrote default config.json"));

                try
                {
                    string selfSrc = Assembly.GetExecutingAssembly().Location;
                    string selfDest = Path.Combine(installDir, SelfInstalledExeName);
                    if (!string.IsNullOrEmpty(selfSrc) && File.Exists(selfSrc) &&
                        !string.Equals(Path.GetFullPath(selfSrc), Path.GetFullPath(selfDest), StringComparison.OrdinalIgnoreCase))
                    {
                        CopyFileWithRetry(selfSrc, selfDest, true);
                    }
                }
                catch { }

                currentStep = "load-manifest";
                currentStepLabel = InstallerI18n.Tr("Tải manifest & cấu hình plugin", "Load plugin manifest & config");
                currentTargetPath = Path.Combine(installDir, "manifest.json");
                PluginManifest manifest = PluginManifest.Load(installDir);
                Dictionary<string, object> activeCfg = CdpHelper.ReadConfig(installDir, manifest);
                result.ConfigSummary = InstallerI18n.TrFormat(
                    "Ngôn ngữ={0} | Bảng màu={1} | Chuyển động={2} | Omni={3}",
                    "Lang={0} | Palette={1} | Motion={2} | Omni={3}",
                    activeCfg.ContainsKey("language") ? activeCfg["language"] : "vi",
                    activeCfg.ContainsKey("palette") ? activeCfg["palette"] : "obsidian",
                    activeCfg.ContainsKey("motionLevel") ? activeCfg["motionLevel"] : "ultra",
                    activeCfg.ContainsKey("omniModule") ? activeCfg["omniModule"] : "on"
                );

                currentStep = "patch-shortcuts";
                currentStepLabel = InstallerI18n.Tr("Cập nhật tham số lối tắt Antigravity", "Update Antigravity shortcut arguments");
                currentTargetPath = "";
                string shortcutStateDir = !string.IsNullOrEmpty(pluginDir) ? pluginDir : installDir;
                int skippedShortcuts = 0;
                int alreadySetShortcuts = 0;
                List<string> skippedShortcutPaths = new List<string>();
                try
                {
                    result.PatchedShortcuts = CdpHelper.EnsureAntigravityShortcutsOptIn(
                        installDir,
                        GetDefaultInstallDir(),
                        shortcutStateDir,
                        out skippedShortcuts,
                        out alreadySetShortcuts,
                        skippedShortcutPaths,
                        (m) => report(68, m)
                    );
                    result.SkippedShortcuts = skippedShortcuts;
                    if (skippedShortcuts > 0)
                    {
                        result.Warnings.Add(InstallerI18n.TrFormat(
                            "Đã bỏ qua {0} lối tắt hệ thống cần quyền Quản trị",
                            "Skipped {0} system shortcut(s) requiring Administrator privileges",
                            skippedShortcuts
                        ));
                    }
                }
                catch (Exception scEx)
                {
                    string warn = InstallerI18n.TrFormat(
                        "[!] Cảnh báo cấu hình lối tắt (không nghiêm trọng, plugin lõi đã cài): {0}",
                        "[!] Shortcut configuration warning (non-fatal, core plugin installed): {0}",
                        scEx.Message
                    );
                    result.Warnings.Add(warn);
                    report(68, warn);
                }

                currentStep = "register-autostart";
                currentStepLabel = InstallerI18n.Tr("Cấu hình tự khởi động & mục gỡ cài đặt", "Configure autostart & uninstall entry");
                currentTargetPath = GetStartupShortcutPath();
                if (!opts.NoAutostart)
                {
                    report(72, InstallerI18n.Tr("Đang cấu hình lối tắt khởi động Windows & mục gỡ cài đặt...", "Configuring Windows startup shortcut & uninstall entry..."));
                    try
                    {
                        CreateStartupShortcut(installDir, pluginDir);
                    }
                    catch (Exception startupEx)
                    {
                        string warn = InstallerI18n.TrFormat(
                            "[!] Tạo lối tắt khởi động bị chặn (không nghiêm trọng, plugin đã triển khai): {0}",
                            "[!] Startup shortcut creation blocked (non-fatal, plugin deployed): {0}",
                            startupEx.Message
                        );
                        result.Warnings.Add(warn);
                        report(73, warn);
                    }
                    try
                    {
                        RegisterUninstallEntry(installDir, manifest.Version);
                    }
                    catch (Exception regEx)
                    {
                        string warn = InstallerI18n.TrFormat(
                            "[!] Ghi mục registry Gỡ cài đặt Windows bị chặn (không nghiêm trọng): {0}",
                            "[!] Writing Windows Uninstall registry entry blocked (non-fatal): {0}",
                            regEx.Message
                        );
                        result.Warnings.Add(warn);
                        report(74, warn);
                    }
                }
                else
                {
                    report(72, InstallerI18n.Tr("Đã bỏ qua đăng ký tự khởi động theo tùy chọn CLI", "Skipped autostart registration per CLI option"));
                }

                currentStep = "start-native-daemon";
                currentStepLabel = InstallerI18n.Tr("Khởi chạy daemon nền cục bộ", "Start local background daemon");
                currentTargetPath = pluginDir ?? "";
                if (!opts.NoNativeDaemon && result.NativePluginDeployed)
                {
                    report(78, InstallerI18n.Tr("Đang khởi chạy plugin cục bộ & daemon nền...", "Starting local plugin & background daemon..."));
                    result.NativeDaemonStarted = CdpHelper.EnsureNativeDaemonRunning(pluginDir, opts.CdpPort, ag.ExePath, (m) => report(80, m));
                }

                currentStep = "start-watcher";
                currentStepLabel = InstallerI18n.Tr("Khởi chạy Watcher nền", "Start background watcher");
                report(82, InstallerI18n.Tr("Đang khởi chạy Watcher nền chạy ẩn...", "Starting silent background watcher..."));
                string watcherExe = Path.Combine(installDir, WatcherExeName);
                currentTargetPath = watcherExe;
                string watcherArgs = "--watch --dir " + QuotePathArgumentStrict(installDir, "--dir");
                if (!string.IsNullOrEmpty(pluginDir))
                {
                    watcherArgs += " --plugin-dir " + QuotePathArgumentStrict(pluginDir, "--plugin-dir");
                }
                if (opts.NoNativeDaemon)
                {
                    watcherArgs += " --no-native-daemon";
                }
                if (opts.NoRelaunchPrompt)
                {
                    watcherArgs += " --no-relaunch-prompt";
                }
                if (opts.CdpPort.HasValue && opts.CdpPort.Value > 0)
                {
                    watcherArgs += " --cdp-port " + opts.CdpPort.Value;
                }
                string explicitWatcherLang = InstallerI18n.ExplicitLang;
                if (!string.IsNullOrEmpty(explicitWatcherLang))
                {
                    watcherArgs += " --lang " + explicitWatcherLang;
                }
                string watcherPidFile = Path.Combine(installDir, ".watch.pid");
                CdpHelper.WriteWatcherStateFile(pluginDir, watcherPidFile, installDir);

                Exception watcherStartErr = null;
                int[] startBackoffs = new int[] { 150, 300, 500 };
                bool watcherStarted = false;
                for (int wTry = 0; wTry <= startBackoffs.Length; wTry++)
                {
                    try
                    {
                        int watcherPid;
                        int win32Err;
                        if (DetachedProcessLauncher.Start(watcherExe, watcherArgs, installDir, null, out watcherPid, out win32Err))
                        {
                            watcherStarted = true;
                            break;
                        }
                        watcherStartErr = new System.ComponentModel.Win32Exception(win32Err);
                    }
                    catch (Exception wEx)
                    {
                        watcherStartErr = wEx;
                    }
                    if (wTry < startBackoffs.Length) Thread.Sleep(startBackoffs[wTry]);
                }
                if (watcherStarted)
                {
                    for (int pidWait = 0; pidWait < 20; pidWait++)
                    {
                        try
                        {
                            if (File.Exists(watcherPidFile) && !CdpHelper.IsUnsafeReparsePoint(watcherPidFile))
                            {
                                int parsedPid;
                                if (int.TryParse(File.ReadAllText(watcherPidFile, Encoding.UTF8).Trim(), out parsedPid) && parsedPid > 0)
                                {
                                    using (Process wp = Process.GetProcessById(parsedPid))
                                    {
                                        if (!wp.HasExited) break;
                                    }
                                }
                            }
                        }
                        catch { }
                        Thread.Sleep(100);
                    }
                    CdpHelper.WriteWatcherStateFile(pluginDir, watcherPidFile, installDir);
                }
                if (!watcherStarted)
                {
                    if (result.NativeDaemonStarted)
                    {
                        string warn = InstallerI18n.TrFormat(
                            "[!] Watcher độc lập agy-prism-studio-watcher.exe không thể khởi chạy (có thể bị phần mềm diệt virus chặn, nhưng daemon nền cục bộ đang chạy): {0}",
                            "[!] Standalone watcher agy-prism-studio-watcher.exe failed to start (possibly blocked by antivirus, but local background daemon is running): {0}",
                            watcherStartErr != null ? watcherStartErr.Message : InstallerI18n.Tr("Không rõ nguyên nhân", "Unknown reason")
                        );
                        result.Warnings.Add(warn);
                        report(84, warn);
                    }
                    else if (watcherStartErr != null)
                    {
                        throw new InstallerStepException(
                            "start-watcher",
                            InstallerI18n.Tr("Khởi chạy Watcher nền", "Start background watcher"),
                            watcherExe,
                            BuildFailureHint(watcherStartErr, "start-watcher"),
                            InstallerI18n.TrFormat(
                                "Không thể khởi chạy Watcher nền agy-prism-studio-watcher.exe: {0}",
                                "Failed to start background watcher agy-prism-studio-watcher.exe: {0}",
                                watcherStartErr.Message
                            ),
                            watcherStartErr
                        );
                    }
                }

                currentStep = "verify-cdp";
                currentStepLabel = InstallerI18n.Tr("Kiểm tra trạng thái nạp trực tiếp Antigravity", "Verify live Antigravity injection");
                currentTargetPath = "";
                report(90, InstallerI18n.Tr("Đang kiểm tra trạng thái nạp trực tiếp Antigravity Desktop...", "Checking live Antigravity Desktop injection status..."));
                int? port = CdpHelper.ReadPort(opts.CdpPort);
                bool cdpReachable = false;
                string watchLogPath = Path.Combine(installDir, "watch.log");
                if (port.HasValue)
                {
                    List<CdpPageInfo> pages = null;
                    for (int attempt = 0; attempt < 15; attempt++)
                    {
                        try
                        {
                            pages = CdpHelper.ListPagesAsync(port.Value).GetAwaiter().GetResult();
                            cdpReachable = true;
                            string logContent = "";
                            if (File.Exists(watchLogPath))
                            {
                                using (FileStream fs = new FileStream(watchLogPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                                using (StreamReader sr = new StreamReader(fs, Encoding.UTF8))
                                {
                                    logContent = sr.ReadToEnd();
                                }
                            }
                            bool watcherInjected = logContent.IndexOf("[✓] Đã nạp agy-prism-studio:", StringComparison.Ordinal) >= 0 ||
                                                   logContent.IndexOf("[✓] Injected agy-prism-studio:", StringComparison.Ordinal) >= 0 ||
                                                   (!string.IsNullOrEmpty(pluginDir) && CdpHelper.IsNativeDaemonAlive(pluginDir));
                            if (pages != null && pages.Count > 0 && watcherInjected)
                            {
                                bool allReady = true;
                                List<string> titles = new List<string>();
                                for (int p = 0; p < pages.Count; p++)
                                {
                                    titles.Add(RedactSensitiveUrl(CdpHelper.ShortTitle(pages[p])));
                                    using (CdpSession s = CdpSession.ConnectAsync(pages[p].WebSocketDebuggerUrl, 2000).GetAwaiter().GetResult())
                                    {
                                        object okVal = s.EvaluateAsync("Boolean(window.__agPrism || window.__agClaudeStyle)", false).GetAwaiter().GetResult();
                                        if (!(okVal is bool) || !((bool)okVal))
                                        {
                                            allReady = false;
                                        }
                                    }
                                }
                                if (allReady)
                                {
                                    result.InjectedPages = titles;
                                    break;
                                }
                            }
                        }
                        catch
                        {
                            pages = null;
                            if (!opts.CdpPort.HasValue && attempt >= 1)
                            {
                                if (!ag.IsRunning || CdpHelper.FindBareAntigravityMainProcess() != null)
                                {
                                    break;
                                }
                            }
                        }
                        Thread.Sleep(350);
                    }
                }
                result.CdpPort = cdpReachable ? port : null;

                result.Ok = true;
                if (result.InjectedPages.Count > 0)
                {
                    result.Headline = InstallerI18n.TrFormat(
                        "Đã cài đặt! Đã kích hoạt {0} cửa sổ Antigravity",
                        "Installed! Activated {0} Antigravity window(s)",
                        result.InjectedPages.Count
                    );
                    result.Detail = InstallerI18n.Tr(
                        "Plugin cục bộ, Watcher dự phòng & tự khởi động đã được cấu hình. Cửa sổ mới và bản cập nhật Antigravity sau này sẽ tự áp dụng.",
                        "Local plugin, standby watcher & autostart are configured. New windows and future Antigravity updates will auto-apply.");
                    for (int i = 0; i < result.InjectedPages.Count; i++)
                    {
                        report(98, InstallerI18n.TrFormat(
                            "Đã nạp cửa sổ: {0}",
                            "Injected window: {0}",
                            result.InjectedPages[i]
                        ));
                    }
                }
                else if (cdpReachable && port.HasValue)
                {
                    result.Headline = InstallerI18n.Tr(
                        "Đã cài & bật Watcher! Đang chờ cửa sổ",
                        "Installed & watcher started! Waiting for window");
                    result.Detail = InstallerI18n.TrFormat(
                        "Plugin cục bộ & Watcher đang chạy. Đã phát hiện cổng gỡ lỗi {0}; quá trình kích hoạt sẽ tự hoàn tất khi có cửa sổ sẵn sàng.",
                        "Local plugin & watcher are running. Detected debug port {0}; activation will complete automatically once a window is ready.",
                        port.Value
                    );
                }
                else
                {
                    BareHostProcessInfo bareHost = !opts.CdpPort.HasValue ? CdpHelper.FindBareAntigravityMainProcess() : null;
                    if (bareHost != null)
                    {
                        result.BareHostDetected = true;
                        result.Headline = InstallerI18n.Tr(
                            "Đã cài đặt! Mở lại Antigravity một lần để kích hoạt",
                            "Installed! Reopen Antigravity once to activate");
                        if (result.PatchedShortcuts == 0 && alreadySetShortcuts == 0 && skippedShortcuts > 0)
                        {
                            result.Detail = InstallerI18n.Tr(
                                "Lối tắt Antigravity nằm trong thư mục được bảo vệ. Plugin lõi đã cài; chạy với quyền Quản trị hoặc thêm --remote-debugging-port=0 rồi mở lại Antigravity.",
                                "Antigravity shortcuts are in a protected folder. Core plugin is installed; run as Administrator or append --remote-debugging-port=0, then reopen Antigravity.");
                        }
                        else
                        {
                            result.Detail = InstallerI18n.Tr(
                                "Antigravity (v2.33.0+) đang chạy chưa bật cầu nối CDP cục bộ. Lối tắt đã cập nhật --remote-debugging-port=0; mở lại Antigravity để kích hoạt.",
                                "Running Antigravity (v2.33.0+) lacks the local CDP bridge. Shortcuts were updated with --remote-debugging-port=0; reopen Antigravity to activate.");
                        }
                    }
                    else
                    {
                        result.Headline = InstallerI18n.Tr(
                            "Đã cài đặt! Plugin cục bộ & Watcher đã sẵn sàng",
                            "Installed! Local plugin & watcher are ready");
                        if (result.PatchedShortcuts == 0 && alreadySetShortcuts == 0 && skippedShortcuts > 0)
                        {
                            result.Detail = InstallerI18n.TrFormat(
                                "Plugin lõi & Watcher sẵn sàng, nhưng {0} lối tắt hệ thống cần quyền Quản trị cho --remote-debugging-port=0. Chạy với quyền Quản trị hoặc tự thêm cờ.",
                                "Core plugin & watcher are ready, but {0} system shortcut(s) need Administrator rights for --remote-debugging-port=0. Run as Administrator or add the flag manually.",
                                skippedShortcuts
                            );
                        }
                        else
                        {
                            result.Detail = InstallerI18n.Tr(
                                "Antigravity Desktop hiện chưa chạy. Lối tắt và Watcher nền đã sẵn sàng, sẽ tự áp dụng ngay khi mở ứng dụng.",
                                "Antigravity Desktop is not currently running. Shortcuts and background watcher are ready and will take effect as soon as you launch it.");
                        }
                    }
                }
                report(100, result.Headline);
                return result;
            }
            catch (InstallerStepException)
            {
                throw;
            }
            catch (Exception ex)
            {
                throw new InstallerStepException(
                    currentStep,
                    currentStepLabel,
                    currentTargetPath,
                    BuildFailureHint(ex, currentStep),
                    ex.Message,
                    ex
                );
            }
        }

        private static readonly System.Text.RegularExpressions.Regex SensitiveUrlQueryRegex =
            new System.Text.RegularExpressions.Regex(
                @"([?&](?:token|auth|signature|key|secret)=)[^&\s#""']+",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.Compiled
            );

        private static string RedactSensitiveUrl(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            return SensitiveUrlQueryRegex.Replace(raw, "$1<REDACTED>");
        }

        public static OperationResult RunUninstall(InstallerOptions opts, Action<int, string> progress)
        {
            OperationResult result = new OperationResult();
            result.Mode = "uninstall";
            string installDir = NormalizeDirPath(string.IsNullOrEmpty(opts.InstallDir) ? GetDefaultInstallDir() : opts.InstallDir);
            string pluginDir = ResolveNativePluginDir(opts, installDir);
            if (IsDangerousRootPath(installDir))
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Đã từ chối gỡ cài đặt khỏi thư mục gốc hệ thống hoặc người dùng được bảo vệ: {0}",
                    "Refused to uninstall from protected system or user root directory: {0}",
                    installDir
                ));
            }
            if (!string.IsNullOrEmpty(pluginDir) && IsDangerousRootPath(pluginDir))
            {
                throw new InvalidOperationException(InstallerI18n.TrFormat(
                    "Đã từ chối gỡ plugin khỏi thư mục gốc hệ thống hoặc người dùng được bảo vệ: {0}",
                    "Refused to uninstall plugin from protected system or user root directory: {0}",
                    pluginDir
                ));
            }
            result.InstallDir = installDir;
            result.PluginDir = pluginDir;

            Action<int, string> report = (pct, msg) =>
            {
                if (progress != null) progress(pct, msg);
            };

            report(15, InstallerI18n.Tr("Đang dừng các tiến trình Watcher nền...", "Stopping background watcher processes..."));
            StopWatcherInDir(installDir, (m) => report(25, m));
            StopNativeDaemonInDir(pluginDir, (m) => report(30, m));

            report(40, InstallerI18n.Tr("Đang dọn dẹp giao diện đã nạp trên các cửa sổ Antigravity đang chạy qua CDP...", "Cleaning up injected UI in running Antigravity windows via CDP..."));
            int? port = CdpHelper.ReadPort(opts.CdpPort);
            result.CdpPort = port;
            string removeExpr = null;
            string manifestPath = Path.Combine(installDir, "manifest.json");
            if (File.Exists(manifestPath))
            {
                try { removeExpr = PluginManifest.Load(installDir).RemoveExpression; } catch { }
            }
            if (string.IsNullOrEmpty(removeExpr))
            {
                try
                {
                    using (Stream resStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("AGY_PAYLOAD.zip"))
                    using (ZipArchive archive = new ZipArchive(resStream, ZipArchiveMode.Read))
                    {
                        ZipArchiveEntry entry = archive.GetEntry("manifest.json");
                        if (entry != null)
                        {
                            using (StreamReader sr = new StreamReader(entry.Open(), Encoding.UTF8))
                            {
                                Dictionary<string, object> raw = MiniJson.ParseObject(sr.ReadToEnd());
                                if (raw.ContainsKey("removeExpression"))
                                {
                                    removeExpr = raw["removeExpression"] as string;
                                }
                            }
                        }
                    }
                }
                catch { }
            }

            if (port.HasValue && !string.IsNullOrEmpty(removeExpr))
            {
                try
                {
                    List<CdpPageInfo> pages = CdpHelper.ListPagesAsync(port.Value).GetAwaiter().GetResult();
                    for (int i = 0; i < pages.Count; i++)
                    {
                        try
                        {
                            using (CdpSession s = CdpSession.ConnectAsync(pages[i].WebSocketDebuggerUrl, 3000).GetAwaiter().GetResult())
                            {
                                s.EvaluateAsync(removeExpr, false).GetAwaiter().GetResult();
                                string title = RedactSensitiveUrl(CdpHelper.ShortTitle(pages[i]));
                                result.InjectedPages.Add(title);
                                report(55, InstallerI18n.TrFormat("Đã khôi phục giao diện gốc: {0}", "Restored native UI: {0}", title));
                            }
                        }
                        catch { }
                    }
                }
                catch { }
            }

            report(70, InstallerI18n.Tr("Đang khôi phục lối tắt và gỡ mục tự khởi động & registry gỡ cài đặt...", "Restoring shortcuts and removing autostart & uninstall registry entries..."));
            result.RestoredShortcuts = CdpHelper.RestoreAntigravityShortcutsOptIn(
                installDir,
                GetDefaultInstallDir(),
                !string.IsNullOrEmpty(pluginDir) ? pluginDir : installDir,
                (m) => report(72, m)
            );
            bool isDefaultInstall = string.Equals(
                NormalizeDirPath(installDir),
                NormalizeDirPath(GetDefaultInstallDir()),
                StringComparison.OrdinalIgnoreCase
            );
            try
            {
                string lnk = GetStartupShortcutPath();
                if (File.Exists(lnk))
                {
                    string lnkWork = ReadShortcutWorkingDir(lnk);
                    if (isDefaultInstall || (!string.IsNullOrEmpty(lnkWork) &&
                        string.Equals(NormalizeDirPath(lnkWork), NormalizeDirPath(installDir), StringComparison.OrdinalIgnoreCase)))
                    {
                        File.Delete(lnk);
                    }
                }
            }
            catch { }
            try
            {
                using (RegistryKey regKey = Registry.CurrentUser.OpenSubKey(UninstallRegSubKey))
                {
                    if (regKey != null)
                    {
                        string regLoc = regKey.GetValue("InstallLocation") as string;
                        if (isDefaultInstall || (!string.IsNullOrEmpty(regLoc) &&
                            string.Equals(NormalizeDirPath(regLoc), NormalizeDirPath(installDir), StringComparison.OrdinalIgnoreCase)))
                        {
                            regKey.Close();
                            Registry.CurrentUser.DeleteSubKeyTree(UninstallRegSubKey, false);
                        }
                    }
                }
            }
            catch { }

            if (isDefaultInstall)
            {
                TryCleanupLegacyObsidianInstall(installDir, true, false, (m) => report(74, m));
            }
            if (!opts.PurgeData)
            {
                BackupUserConfigBeforeUninstall(installDir, pluginDir);
            }

            InstallManifestInfo purgeManifest = opts.PurgeData ? LoadInstallManifestForUninstall(pluginDir, installDir) : null;

            if (!string.IsNullOrEmpty(pluginDir))
            {
                CdpHelper.SyncHostPluginRegistry(pluginDir, false);
            }

            if (!string.IsNullOrEmpty(pluginDir) && Directory.Exists(pluginDir))
            {
                report(80, InstallerI18n.TrFormat("Đang xóa thư mục plugin cục bộ: {0}", "Removing local plugin directory: {0}", pluginDir));
                try { InstallManifestHelper.UninstallDirPreservingUserAssets(pluginDir, opts.PurgeData, IsReparsePoint, SafeDeleteDirectory); } catch { }
            }

            report(85, InstallerI18n.TrFormat("Đang xóa thư mục cài đặt: {0}", "Removing install directory: {0}", installDir));
            string selfExe = Assembly.GetExecutingAssembly().Location;
            string installDirPrefix = NormalizeDirPath(installDir).TrimEnd('\\', '/').ToLowerInvariant() + "\\";
            bool runningInsideInstallDir = !string.IsNullOrEmpty(selfExe) &&
                Path.GetFullPath(selfExe).ToLowerInvariant().StartsWith(installDirPrefix, StringComparison.Ordinal);

            if (Directory.Exists(installDir))
            {
                if (!runningInsideInstallDir)
                {
                    try { SafeDeleteDirectory(installDir); } catch { }
                }
                else
                {
                    if (IsDangerousRootPath(installDir))
                    {
                        throw new InvalidOperationException(InstallerI18n.TrFormat(
                            "Đã từ chối dọn dẹp thư mục gốc hệ thống hoặc người dùng được bảo vệ: {0}",
                            "Refused to clean protected system or user root directory: {0}",
                            installDir
                        ));
                    }
                    CleanInstallDirKeepingSelfExe(installDir, Path.GetFullPath(selfExe));
                    result.SelfDeleteScheduled = true;
                }
            }

            if (opts.PurgeData)
            {
                report(92, InstallerI18n.Tr("Đang xóa sạch cấu hình plugin và cache telemetry...", "Purging plugin configuration and telemetry cache..."));
                PurgeUserPluginData(pluginDir, purgeManifest);
            }

            result.Ok = true;
            result.Headline = InstallerI18n.Tr(
                "Đã gỡ & khôi phục giao diện gốc Antigravity",
                "Uninstalled & restored native Antigravity UI");
            result.Detail = result.InjectedPages.Count > 0
                ? InstallerI18n.TrFormat(
                    "Đã dừng Watcher, gỡ tự khởi động và khôi phục ngay {0} cửa sổ đang mở.",
                    "Stopped watcher, removed autostart, and immediately restored {0} open window(s).",
                    result.InjectedPages.Count
                )
                : InstallerI18n.Tr(
                    "Đã dừng Watcher, gỡ tự khởi động và dọn sạch tệp cài đặt.",
                    "Stopped watcher, removed autostart, and cleaned up installation files.");
            report(100, result.Headline);
            return result;
        }

        private const uint MOVEFILE_DELAY_UNTIL_REBOOT = 0x00000004;
        private const string RemovedSelfTempPrefix = "agy-prism-studio-removed-";
        private const string HiddenRemovedSelfTempPrefix = ".agy-prism-studio-removed-";
        private const string PendingCleanupManifestName = "agy-prism-studio-pending-cleanup.txt";

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool MoveFileExW(string lpExistingFileName, string lpNewFileName, uint dwFlags);

        private static bool IsSafeRemovedSelfTempFilePath(string filePath)
        {
            if (string.IsNullOrEmpty(filePath)) return false;
            try
            {
                string name = Path.GetFileName(filePath);
                if (string.IsNullOrEmpty(name) || name.Length > 128) return false;
                if (!name.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase)) return false;
                bool hasPrefix = name.StartsWith(RemovedSelfTempPrefix, StringComparison.OrdinalIgnoreCase) ||
                                 name.StartsWith(HiddenRemovedSelfTempPrefix, StringComparison.OrdinalIgnoreCase);
                if (!hasPrefix) return false;
                return !IsReparsePoint(filePath);
            }
            catch
            {
                return false;
            }
        }

        public static string ResolveSameVolumeMoveTarget(string selfExeFullPath, string safeInstallDir, string tempDir)
        {
            if (string.IsNullOrEmpty(selfExeFullPath) || string.IsNullOrEmpty(safeInstallDir)) return null;
            string selfRoot = Path.GetPathRoot(selfExeFullPath);
            if (string.IsNullOrEmpty(selfRoot)) return null;

            string token = Process.GetCurrentProcess().Id + "-" + Guid.NewGuid().ToString("N") + ".tmp";
            if (!string.IsNullOrEmpty(tempDir) && Directory.Exists(tempDir) && !IsReparsePoint(tempDir))
            {
                string tempRoot = Path.GetPathRoot(Path.GetFullPath(tempDir));
                if (!string.IsNullOrEmpty(tempRoot) &&
                    string.Equals(selfRoot, tempRoot, StringComparison.OrdinalIgnoreCase))
                {
                    return Path.Combine(tempDir, RemovedSelfTempPrefix + token);
                }
            }

            // Cross-volume fallback: move to a hidden temp file in the same-volume parent dir so standard users can delete installDir immediately.
            string parentDir = Path.GetDirectoryName(safeInstallDir.TrimEnd('\\', '/'));
            if (!string.IsNullOrEmpty(parentDir) && Directory.Exists(parentDir) && !IsReparsePoint(parentDir))
            {
                string parentRoot = Path.GetPathRoot(Path.GetFullPath(parentDir));
                if (!string.IsNullOrEmpty(parentRoot) &&
                    string.Equals(selfRoot, parentRoot, StringComparison.OrdinalIgnoreCase))
                {
                    return Path.Combine(parentDir, HiddenRemovedSelfTempPrefix + token);
                }
            }
            return null;
        }

        private static void RecordPendingRemovedSelfTempFile(string tempDir, string movedPath)
        {
            if (string.IsNullOrEmpty(tempDir) || string.IsNullOrEmpty(movedPath)) return;
            try
            {
                if (!Directory.Exists(tempDir) || IsReparsePoint(tempDir)) return;
                string manifestPath = Path.Combine(tempDir, PendingCleanupManifestName);
                if (IsReparsePoint(manifestPath)) return;
                File.AppendAllText(manifestPath, movedPath + "\n", new UTF8Encoding(false));
            }
            catch { }
        }

        private static void CleanupStaleRemovedSelfTempFiles()
        {
            try
            {
                string tempDir = Path.GetTempPath();
                if (string.IsNullOrEmpty(tempDir) || !Directory.Exists(tempDir) || IsReparsePoint(tempDir)) return;
                string[] staleFiles = Directory.GetFiles(tempDir, RemovedSelfTempPrefix + "*.tmp", SearchOption.TopDirectoryOnly);
                for (int i = 0; i < staleFiles.Length; i++)
                {
                    string fp = staleFiles[i];
                    if (!IsSafeRemovedSelfTempFilePath(fp)) continue;
                    try
                    {
                        CdpHelper.ClearReadOnlyAndHiddenAttributes(fp);
                        File.Delete(fp);
                    }
                    catch { }
                }

                string manifestPath = Path.Combine(tempDir, PendingCleanupManifestName);
                if (File.Exists(manifestPath) && !IsReparsePoint(manifestPath))
                {
                    string[] lines = File.ReadAllLines(manifestPath, Encoding.UTF8);
                    List<string> remaining = new List<string>();
                    for (int i = 0; i < lines.Length; i++)
                    {
                        string fp = (lines[i] ?? "").Trim();
                        if (fp.Length == 0 || !IsSafeRemovedSelfTempFilePath(fp)) continue;
                        if (!File.Exists(fp)) continue;
                        try
                        {
                            CdpHelper.ClearReadOnlyAndHiddenAttributes(fp);
                            File.Delete(fp);
                        }
                        catch
                        {
                            if (File.Exists(fp)) remaining.Add(fp);
                        }
                    }
                    if (remaining.Count == 0)
                    {
                        try { File.Delete(manifestPath); } catch { }
                    }
                    else
                    {
                        try { File.WriteAllLines(manifestPath, remaining.ToArray(), new UTF8Encoding(false)); } catch { }
                    }
                }
            }
            catch { }
        }

        public static void ScheduleSelfDeleteIfNeeded(string installDir)
        {
            string selfExe = Assembly.GetExecutingAssembly().Location;
            if (string.IsNullOrEmpty(selfExe) || !File.Exists(selfExe) || IsReparsePoint(selfExe)) return;
            string safeInstallDir = (!string.IsNullOrEmpty(installDir) && !IsDangerousRootPath(installDir))
                ? NormalizeDirPath(installDir)
                : string.Empty;
            if (string.IsNullOrEmpty(safeInstallDir) || IsReparsePoint(safeInstallDir)) return;

            string selfFull = Path.GetFullPath(selfExe);
            string installPrefix = safeInstallDir.TrimEnd('\\', '/') + "\\";
            if (!selfFull.StartsWith(installPrefix, StringComparison.OrdinalIgnoreCase)) return;

            // Native child-process-free cleanup: leave installDir, move running self on same volume, then synchronously delete installDir.
            string tempDir = Path.GetTempPath();
            try
            {
                if (!string.IsNullOrEmpty(tempDir) && Directory.Exists(tempDir))
                {
                    Environment.CurrentDirectory = tempDir;
                }
            }
            catch { }

            CleanupStaleRemovedSelfTempFiles();

            bool movedOut = false;
            bool movedOutsideTemp = false;
            string movedTemp = null;
            try
            {
                movedTemp = ResolveSameVolumeMoveTarget(selfFull, safeInstallDir, tempDir);
                if (!string.IsNullOrEmpty(movedTemp) && !File.Exists(movedTemp) && !IsReparsePoint(movedTemp))
                {
                    CdpHelper.ClearReadOnlyAndHiddenAttributes(selfFull);
                    File.Move(selfFull, movedTemp);
                    movedOut = true;
                    string movedDir = Path.GetDirectoryName(movedTemp) ?? "";
                    movedOutsideTemp = string.IsNullOrEmpty(tempDir) ||
                        !string.Equals(
                            NormalizeDirPath(movedDir),
                            NormalizeDirPath(tempDir),
                            StringComparison.OrdinalIgnoreCase
                        );
                    if (movedOutsideTemp)
                    {
                        try
                        {
                            File.SetAttributes(movedTemp, FileAttributes.Hidden | FileAttributes.Temporary);
                        }
                        catch { }
                        RecordPendingRemovedSelfTempFile(tempDir, movedTemp);
                    }
                }
            }
            catch { }

            if (movedOut)
            {
                try
                {
                    SafeDeleteDirectory(safeInstallDir);
                }
                catch { }
                try
                {
                    if (!string.IsNullOrEmpty(movedTemp) && File.Exists(movedTemp))
                    {
                        MoveFileExW(movedTemp, null, MOVEFILE_DELAY_UNTIL_REBOOT);
                    }
                }
                catch { }
                return;
            }

            // Extreme read-only cross-volume fallback: mark for deletion on reboot without spawning any script host.
            try
            {
                MoveFileExW(selfFull, null, MOVEFILE_DELAY_UNTIL_REBOOT);
                MoveFileExW(safeInstallDir, null, MOVEFILE_DELAY_UNTIL_REBOOT);
            }
            catch { }
        }
    }

    internal class InstallerForm : Form
    {
        private readonly InstallerOptions _opts;
        private readonly Label _titleLabel;
        private readonly Label _subtitleLabel;
        private readonly Label _statusHeadline;
        private readonly Label _statusDetail;
        private readonly Label _metaLabel;
        private readonly ProgressBar _progressBar;
        private readonly TextBox _logBox;
        private readonly Button _uninstallBtn;
        private readonly Button _openDirBtn;
        private readonly Button _installBtn;
        private readonly Button _launchAgBtn;
        private readonly Button _closeBtn;

        private string _activeInstallDir;
        private string _activePluginDir;
        private string _antigravityExe;
        private bool _selfDeleteOnClose;
        private bool _busy;

        public InstallerForm(InstallerOptions opts)
        {
            _opts = opts;
            _activeInstallDir = InstallerCore.NormalizeDirPath(string.IsNullOrEmpty(opts.InstallDir) ? InstallerCore.GetDefaultInstallDir() : opts.InstallDir);
            _activePluginDir = InstallerCore.ResolveNativePluginDir(opts, _activeInstallDir);
            string uiFontFamily = "Segoe UI";

            SuspendLayout();

            Text = InstallerI18n.Tr("Trình cài đặt AGY Prism Studio", "AGY Prism Studio Installer");
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            Font = new Font(uiFontFamily, 9.5f, FontStyle.Regular);
            ClientSize = new Size(588, 464);
            BackColor = Color.FromArgb(244, 247, 251);
            try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { }

            Panel header = new Panel();
            header.Dock = DockStyle.Top;
            header.Height = 80;
            header.BackColor = Color.FromArgb(14, 17, 25);
            header.Padding = new Padding(20, 14, 20, 12);

            _titleLabel = new Label();
            _titleLabel.UseMnemonic = false;
            _titleLabel.Text = InstallerI18n.Tr("Trình cài đặt AGY Prism Studio", "AGY Prism Studio Installer");
            _titleLabel.ForeColor = Color.FromArgb(248, 250, 252);
            _titleLabel.Font = new Font(uiFontFamily, 13.5f, FontStyle.Bold);
            _titleLabel.AutoSize = true;
            _titleLabel.Location = new Point(20, 14);

            _subtitleLabel = new Label();
            _subtitleLabel.UseMnemonic = false;
            _subtitleLabel.Text = InstallerI18n.Tr(
                "Bộ giao diện, chuyển động, thanh trượt Effort & telemetry context cho Antigravity",
                "Theme, motion, effort slider & context telemetry suite for Antigravity");
            _subtitleLabel.ForeColor = Color.FromArgb(96, 165, 250);
            _subtitleLabel.Font = new Font(uiFontFamily, 9f, FontStyle.Regular);
            _subtitleLabel.AutoSize = true;
            _subtitleLabel.Location = new Point(21, 46);

            header.Controls.Add(_titleLabel);
            header.Controls.Add(_subtitleLabel);
            Controls.Add(header);

            Panel card = new Panel();
            card.Location = new Point(20, 96);
            card.Size = new Size(548, 118);
            card.BackColor = Color.White;
            card.BorderStyle = BorderStyle.FixedSingle;

            _statusHeadline = new Label();
            _statusHeadline.UseMnemonic = false;
            _statusHeadline.Text = opts.Uninstall
                ? InstallerI18n.Tr("Đang chuẩn bị gỡ cài đặt & khôi phục giao diện gốc...", "Preparing to uninstall & restore native UI...")
                : InstallerI18n.Tr("Đang dò tìm môi trường Antigravity cục bộ...", "Detecting local Antigravity environment...");
            _statusHeadline.ForeColor = Color.FromArgb(28, 25, 23);
            _statusHeadline.Font = new Font(uiFontFamily, 11f, FontStyle.Bold);
            _statusHeadline.Location = new Point(14, 12);
            _statusHeadline.Size = new Size(520, 26);

            _statusDetail = new Label();
            _statusDetail.UseMnemonic = false;
            _statusDetail.Text = opts.Uninstall
                ? InstallerI18n.Tr(
                    "Xác nhận gỡ AGY Prism Studio, dừng các Watcher nền và khôi phục giao diện gốc.",
                    "Confirm to uninstall AGY Prism Studio, stop background watchers, and restore the native UI.")
                : InstallerI18n.Tr(
                    "Đang kiểm tra chỉ đọc Antigravity Desktop và trạng thái cài đặt. Chờ xác nhận...",
                    "Running read-only check on Antigravity Desktop and install state. Waiting for your confirmation...");
            _statusDetail.ForeColor = Color.FromArgb(87, 83, 78);
            _statusDetail.Location = new Point(14, 42);
            _statusDetail.Size = new Size(520, 44);

            _metaLabel = new Label();
            _metaLabel.UseMnemonic = false;
            _metaLabel.Text = InstallerI18n.Tr("Thư mục plugin: ", "Plugin dir: ") + _activePluginDir;
            _metaLabel.ForeColor = Color.FromArgb(120, 113, 108);
            _metaLabel.Font = new Font(uiFontFamily, 8.2f, FontStyle.Regular);
            _metaLabel.Location = new Point(14, 90);
            _metaLabel.Size = new Size(520, 20);
            _metaLabel.AutoEllipsis = true;

            card.Controls.Add(_statusHeadline);
            card.Controls.Add(_statusDetail);
            card.Controls.Add(_metaLabel);
            Controls.Add(card);

            _progressBar = new ProgressBar();
            _progressBar.Location = new Point(20, 224);
            _progressBar.Size = new Size(548, 14);
            _progressBar.Minimum = 0;
            _progressBar.Maximum = 100;
            _progressBar.Value = 0;
            Controls.Add(_progressBar);

            _logBox = new TextBox();
            _logBox.Location = new Point(20, 248);
            _logBox.Size = new Size(548, 148);
            _logBox.Multiline = true;
            _logBox.ReadOnly = true;
            _logBox.ScrollBars = ScrollBars.Vertical;
            _logBox.BackColor = Color.FromArgb(252, 251, 249);
            _logBox.ForeColor = Color.FromArgb(41, 37, 36);
            _logBox.Font = new Font("Consolas", 8.8f, FontStyle.Regular);
            Controls.Add(_logBox);

            _uninstallBtn = new Button();
            _uninstallBtn.UseMnemonic = false;
            _uninstallBtn.Text = InstallerI18n.Tr("Gỡ & Đặt lại", "Uninstall & Reset");
            _uninstallBtn.Location = new Point(20, 412);
            _uninstallBtn.Size = new Size(136, 34);
            _uninstallBtn.Enabled = false;
            _uninstallBtn.FlatStyle = FlatStyle.System;
            _uninstallBtn.Click += async (s, e) => await HandleUninstallClickAsync();

            _openDirBtn = new Button();
            _openDirBtn.UseMnemonic = false;
            _openDirBtn.Text = InstallerI18n.Tr("Mở thư mục config", "Open Config Dir");
            _openDirBtn.Location = new Point(164, 412);
            _openDirBtn.Size = new Size(122, 34);
            _openDirBtn.Enabled = false;
            _openDirBtn.FlatStyle = FlatStyle.System;
            _openDirBtn.Click += (s, e) =>
            {
                try
                {
                    string targetDir = (!string.IsNullOrEmpty(_activePluginDir) && Directory.Exists(_activePluginDir))
                        ? _activePluginDir
                        : _activeInstallDir;
                    if (!string.IsNullOrEmpty(targetDir) && Directory.Exists(targetDir)) Process.Start("explorer.exe", "\"" + targetDir.Replace("\"", "") + "\"");
                }
                catch { }
            };

            _installBtn = new Button();
            _installBtn.UseMnemonic = false;
            _installBtn.Text = InstallerI18n.Tr("Cài đặt ngay", "Install Now");
            _installBtn.Location = new Point(306, 412);
            _installBtn.Size = new Size(144, 34);
            _installBtn.Visible = !opts.Uninstall;
            _installBtn.Enabled = false;
            _installBtn.FlatStyle = FlatStyle.Flat;
            _installBtn.FlatAppearance.BorderSize = 0;
            _installBtn.Font = new Font(uiFontFamily, 9.5f, FontStyle.Bold);
            _installBtn.Cursor = Cursors.Hand;
            _installBtn.Click += async (s, e) => await ExecuteInstallAsync();

            _launchAgBtn = new Button();
            _launchAgBtn.UseMnemonic = false;
            _launchAgBtn.Text = InstallerI18n.Tr("Mở Antigravity", "Launch Antigravity");
            _launchAgBtn.Location = new Point(306, 412);
            _launchAgBtn.Size = new Size(144, 34);
            _launchAgBtn.Visible = false;
            _launchAgBtn.FlatStyle = FlatStyle.System;
            _launchAgBtn.Click += (s, e) =>
            {
                try
                {
                    if (!string.IsNullOrEmpty(_antigravityExe) && File.Exists(_antigravityExe))
                    {
                        int agPid;
                        CdpHelper.StartDetachedProcessNoInherit(_antigravityExe, CdpHelper.CdpOptInFlag, Path.GetDirectoryName(_antigravityExe), null, out agPid);
                    }
                }
                catch { }
            };

            _closeBtn = new Button();
            _closeBtn.UseMnemonic = false;
            _closeBtn.Text = InstallerI18n.Tr("Hủy", "Cancel");
            _closeBtn.Location = new Point(458, 412);
            _closeBtn.Size = new Size(110, 34);
            _closeBtn.Enabled = true;
            _closeBtn.FlatStyle = FlatStyle.System;
            _closeBtn.Click += (s, e) => Close();

            Controls.Add(_uninstallBtn);
            Controls.Add(_openDirBtn);
            Controls.Add(_installBtn);
            Controls.Add(_launchAgBtn);
            Controls.Add(_closeBtn);
            CancelButton = _closeBtn;
            UpdateInstallButtonStyle();

            // Coordinates above are designed at 96 DPI; set AutoScaleDimensions + Dpi mode
            // so PerMonitorV2 scales the form and child controls proportionally on high-DPI displays.
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            ResumeLayout(false);
            PerformLayout();

            Shown += async (s, e) => await StartInitialActionAsync();
            FormClosing += (s, e) =>
            {
                if (_busy)
                {
                    e.Cancel = true;
                    return;
                }
                if (_selfDeleteOnClose)
                {
                    InstallerCore.ScheduleSelfDeleteIfNeeded(_activeInstallDir);
                }
            };
        }

        private void UpdateInstallButtonStyle()
        {
            if (_installBtn.Enabled)
            {
                _installBtn.BackColor = Color.FromArgb(37, 99, 235);
                _installBtn.ForeColor = Color.White;
            }
            else
            {
                _installBtn.BackColor = Color.FromArgb(203, 213, 225);
                _installBtn.ForeColor = Color.FromArgb(100, 116, 139);
            }
        }

        private void AppendLog(string msg)
        {
            if (IsDisposed || Disposing) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action<string>(AppendLog), msg); } catch { }
                return;
            }
            _logBox.AppendText(string.Format("[{0}] {1}\r\n", DateTime.Now.ToString("HH:mm:ss"), msg));
        }

        private void UpdateProgress(int pct, string msg)
        {
            if (IsDisposed || Disposing) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action<int, string>(UpdateProgress), pct, msg); } catch { }
                return;
            }
            _progressBar.Value = Math.Max(0, Math.Min(100, pct));
            AppendLog(msg);
        }

        private async Task StartInitialActionAsync()
        {
            if (_opts.Uninstall)
            {
                DialogResult dr = MessageBox.Show(
                    this,
                    InstallerI18n.Tr(
                        "Xác nhận gỡ cài đặt AGY Prism Studio và khôi phục giao diện gốc Antigravity Desktop?",
                        "Are you sure you want to uninstall AGY Prism Studio and restore the native Antigravity Desktop UI?"),
                    InstallerI18n.Tr("Xác nhận gỡ cài đặt", "Confirm Uninstall"),
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question
                );
                if (dr != DialogResult.Yes)
                {
                    Close();
                    return;
                }
                await ExecuteUninstallAsync();
            }
            else
            {
                await PrepareInstallChoiceAsync();
            }
        }

        private async Task PrepareInstallChoiceAsync()
        {
            SetButtonsEnabled(false);
            _closeBtn.Enabled = true;
            try
            {
                string installDir = _activeInstallDir;
                string pluginDir = _activePluginDir;
                AntigravityDetectResult ag = null;
                bool alreadyInstalled = false;
                bool hasDir = false;
                int? port = null;

                await Task.Run(() =>
                {
                    ag = InstallerCore.DetectAntigravityDesktop();
                    bool hasNative = !string.IsNullOrEmpty(pluginDir) && File.Exists(Path.Combine(pluginDir, "plugin.json"));
                    bool hasWatcher = Directory.Exists(installDir) && File.Exists(Path.Combine(installDir, "agy-prism-studio-watcher.exe"));
                    alreadyInstalled = hasNative || hasWatcher;
                    hasDir = (!string.IsNullOrEmpty(pluginDir) && Directory.Exists(pluginDir)) || Directory.Exists(installDir);
                    port = CdpHelper.ReadPort(_opts.CdpPort);
                });

                if (IsDisposed || Disposing) return;

                _antigravityExe = ag != null ? ag.ExePath : null;
                if (alreadyInstalled)
                {
                    _statusHeadline.Text = InstallerI18n.Tr(
                        "Đã phát hiện AGY Prism Studio · Chọn thao tác",
                        "AGY Prism Studio Detected · Choose an Action");
                    _statusHeadline.ForeColor = Color.FromArgb(28, 25, 23);
                    _statusDetail.Text = InstallerI18n.Tr(
                        "Nhấp 'Cài lại / Cập nhật' để cập nhật mà vẫn giữ cài đặt, hoặc 'Gỡ & Đặt lại' để khôi phục giao diện gốc.",
                        "Click 'Reinstall / Update' to update while preserving settings, or 'Uninstall & Reset' to restore the native UI.");
                    _installBtn.Text = InstallerI18n.Tr("Cài lại / Cập nhật", "Reinstall / Update");
                }
                else
                {
                    _statusHeadline.Text = InstallerI18n.Tr(
                        "Cài đặt AGY Prism Studio?",
                        "Install AGY Prism Studio?");
                    _statusHeadline.ForeColor = Color.FromArgb(28, 25, 23);
                    _statusDetail.Text = InstallerI18n.Tr(
                        "Triển khai plugin cục bộ, Watcher dự phòng & tự khởi động mà không sửa tệp Antigravity. Nhấp 'Cài đặt ngay' để tiếp tục.",
                        "Deploys the local plugin, standby watcher & autostart without modifying Antigravity binaries. Click 'Install Now' to proceed.");
                    _installBtn.Text = InstallerI18n.Tr("Cài đặt ngay", "Install Now");
                }

                string agSummary;
                if (ag != null && !string.IsNullOrEmpty(ag.ExePath))
                {
                    string ver = !string.IsNullOrEmpty(ag.Version)
                        ? "v" + ag.Version
                        : InstallerI18n.Tr("Đã phát hiện", "Detected");
                    string runState = ag.IsRunning
                        ? (port.HasValue
                            ? InstallerI18n.TrFormat("Đang chạy · Cổng {0}", "Running · Port {0}", port.Value)
                            : InstallerI18n.Tr("Đang chạy", "Running"))
                        : InstallerI18n.Tr("Không chạy", "Not running");
                    agSummary = "Antigravity: " + ver + " (" + runState + ")";
                }
                else
                {
                    agSummary = InstallerI18n.Tr(
                        "Chưa phát hiện Antigravity (hỗ trợ cài đặt trước)",
                        "Antigravity not detected (pre-install supported)");
                }
                _metaLabel.Text = agSummary + " | " + pluginDir;

                AppendLog(InstallerI18n.Tr(
                    "Hoàn tất kiểm tra môi trường chỉ đọc. Chưa thay đổi hệ thống; đang chờ xác nhận.",
                    "Read-only environment check complete. No changes made yet; waiting for confirmation."));
                AppendLog(InstallerI18n.Tr("Thư mục plugin gốc: ", "Native plugin dir: ") + pluginDir);
                AppendLog(InstallerI18n.Tr("Thư mục Watcher: ", "Watcher dir: ") + installDir);
                if (ag != null && !string.IsNullOrEmpty(ag.ExePath))
                {
                    AppendLog(InstallerI18n.Tr("Đã phát hiện Antigravity Desktop: ", "Detected Antigravity Desktop: ") + ag.ExePath);
                }

                _progressBar.Value = 0;
                _launchAgBtn.Visible = false;
                _installBtn.Visible = true;
                _installBtn.Enabled = true;
                _uninstallBtn.Enabled = alreadyInstalled;
                _openDirBtn.Enabled = hasDir;
                _closeBtn.Text = InstallerI18n.Tr("Hủy", "Cancel");
                _closeBtn.Enabled = true;
                AcceptButton = _installBtn;
                UpdateInstallButtonStyle();
            }
            catch (Exception ex)
            {
                if (IsDisposed || Disposing) return;
                _statusHeadline.Text = InstallerI18n.Tr("Sẵn sàng cài đặt AGY Prism Studio", "Ready to Install AGY Prism Studio");
                _statusDetail.Text = InstallerI18n.TrFormat(
                    "Lưu ý kiểm tra: {0}. Vẫn có thể nhấp 'Cài đặt ngay' để tiếp tục hoặc 'Hủy' để thoát.",
                    "Pre-check notice: {0}. You can still click 'Install Now' to continue or 'Cancel' to exit.",
                    ex.Message
                );
                AppendLog(InstallerI18n.Tr("[!] Lưu ý kiểm tra: ", "[!] Pre-check notice: ") + ex.Message);
                _installBtn.Visible = true;
                _installBtn.Text = InstallerI18n.Tr("Cài đặt ngay", "Install Now");
                _installBtn.Enabled = true;
                _closeBtn.Text = InstallerI18n.Tr("Hủy", "Cancel");
                _closeBtn.Enabled = true;
                AcceptButton = _installBtn;
                UpdateInstallButtonStyle();
            }
        }

        private async Task ExecuteInstallAsync()
        {
            if (_busy) return;
            _busy = true;
            _statusHeadline.Text = InstallerI18n.Tr(
                "Đang cài đặt & cấu hình Antigravity Desktop...",
                "Installing & configuring Antigravity Desktop...");
            _statusHeadline.ForeColor = Color.FromArgb(28, 25, 23);
            _statusDetail.Text = InstallerI18n.Tr(
                "Đang triển khai plugin cục bộ và Watcher nền dự phòng, vui lòng chờ...",
                "Deploying local plugin and standby background watcher, please wait...");
            _progressBar.Value = 5;
            SetButtonsEnabled(false);
            try
            {
                OperationResult res = await Task.Run(() => InstallerCore.RunInstall(_opts, UpdateProgress));
                _activeInstallDir = res.InstallDir;
                if (!string.IsNullOrEmpty(res.PluginDir)) _activePluginDir = res.PluginDir;
                _antigravityExe = res.AntigravityExe;
                _statusHeadline.Text = res.Headline;
                _statusHeadline.ForeColor = Color.FromArgb(21, 128, 61);
                _statusDetail.Text = res.Detail;
                _metaLabel.Text = InstallerI18n.Tr("Cấu hình: ", "Config: ") + res.ConfigSummary;
                _openDirBtn.Enabled = (!string.IsNullOrEmpty(_activePluginDir) && Directory.Exists(_activePluginDir)) || Directory.Exists(_activeInstallDir);
                _uninstallBtn.Enabled = true;
                bool showLaunch = (!string.IsNullOrEmpty(_antigravityExe) && res.InjectedPages.Count == 0 && !res.BareHostDetected);
                _launchAgBtn.Visible = showLaunch;
                _launchAgBtn.Enabled = showLaunch;
                _installBtn.Visible = !showLaunch;
                if (!showLaunch)
                {
                    _installBtn.Text = InstallerI18n.Tr("Cài đặt lại", "Reinstall");
                    _installBtn.Enabled = true;
                }
                _closeBtn.Text = InstallerI18n.Tr("Xong & Đóng", "Done & Close");
                AcceptButton = _closeBtn;

                if (res.BareHostDetected &&
                    !_opts.Silent &&
                    !_opts.NoRelaunchPrompt &&
                    Environment.GetEnvironmentVariable("PRISM_NO_RELAUNCH_PROMPT") != "1" &&
                    Environment.GetEnvironmentVariable("AG_PRISM_NO_RELAUNCH_PROMPT") != "1")
                {
                    BareHostProcessInfo bareHost = CdpHelper.FindBareAntigravityMainProcess();
                    if (bareHost != null)
                    {
                        DialogResult relaunchDr = MessageBox.Show(
                            this,
                            InstallerI18n.Tr(
                                "Antigravity đang chạy chưa bật cầu nối CDP cục bộ (mặc định tắt từ v2.33.0+).\r\nCác lối tắt Desktop và Start Menu đã được cập nhật --remote-debugging-port=0.\r\n\r\nMở lại Antigravity ngay để kích hoạt AGY Prism Studio tức thì?",
                                "Running Antigravity does not have the local optical bridge enabled (disabled by default in v2.33.0+).\r\n" +
                                "Desktop and Start Menu shortcuts have been updated with --remote-debugging-port=0.\r\n\r\n" +
                                "Reopen Antigravity now to activate AGY Prism Studio immediately?"),
                            InstallerI18n.Tr("Kích hoạt AGY Prism Studio ngay", "Activate AGY Prism Studio Now"),
                            MessageBoxButtons.YesNo,
                            MessageBoxIcon.Question
                        );
                        CdpHelper.RecordPromptedForHost(
                            bareHost.Pid,
                            bareHost.StartTimeMs,
                            relaunchDr == DialogResult.Yes ? "yes" : "no",
                            res.InstallDir,
                            res.PluginDir
                        );
                        if (relaunchDr == DialogResult.Yes)
                        {
                            _statusHeadline.Text = InstallerI18n.Tr(
                                "Đang mở lại Antigravity kèm CDP...",
                                "Relaunching Antigravity with CDP enabled...");
                            AppendLog(InstallerI18n.Tr(
                                "Đang chờ phiên bản cũ giải phóng khóa và mở lại Antigravity với --remote-debugging-port=0...",
                                "Waiting for previous instance to release lock and relaunching Antigravity with --remote-debugging-port=0..."));
                            bool relaunched = await Task.Run(() =>
                            {
                                bool ok = CdpHelper.RelaunchAntigravityWithCdp(bareHost, 15000, AppendLog);
                                if (!ok) return false;
                                for (int w = 0; w < 24; w++)
                                {
                                    int? newPort = CdpHelper.ReadPort(_opts.CdpPort);
                                    if (newPort.HasValue)
                                    {
                                        if (!_opts.NoNativeDaemon && res.NativePluginDeployed)
                                        {
                                            // Pass only explicit CLI override port (null normally), never ephemeral newPort.
                                            CdpHelper.EnsureNativeDaemonRunning(res.PluginDir, _opts.CdpPort, res.AntigravityExe, AppendLog);
                                        }
                                        return true;
                                    }
                                    Thread.Sleep(350);
                                }
                                return true;
                            });
                            if (relaunched)
                            {
                                _statusHeadline.Text = InstallerI18n.Tr(
                                    "Đã cài đặt! Đã mở lại & kích hoạt Antigravity",
                                    "Installed! Antigravity relaunched & activated");
                                _statusDetail.Text = InstallerI18n.Tr(
                                    "Các lối tắt đã cập nhật --remote-debugging-port=0; plugin cục bộ & daemon nền đã sẵn sàng cho các lần mở sau.",
                                    "Shortcuts were updated with --remote-debugging-port=0 and the local plugin & background daemon are active for future launches.");
                            }
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                InstallerStepException stepEx = ex as InstallerStepException;
                string stepTitle = stepEx != null
                    ? InstallerI18n.TrFormat("Cài đặt thất bại · {0}", "Installation failed · {0}", stepEx.StepLabel)
                    : InstallerI18n.Tr("Cài đặt thất bại", "Installation failed");
                string hint = stepEx != null && !string.IsNullOrEmpty(stepEx.Hint)
                    ? stepEx.Hint
                    : InstallerCore.BuildFailureHint(ex, stepEx != null ? stepEx.StepCode : "");
                _statusHeadline.Text = stepTitle;
                _statusHeadline.ForeColor = Color.FromArgb(185, 28, 28);
                _statusDetail.Text = string.IsNullOrEmpty(hint) ? ex.Message : (ex.Message + " — " + hint);
                AppendLog(InstallerI18n.Tr("[✗] Chẩn đoán lỗi:\r\n", "[✗] Failure diagnostics:\r\n") + InstallerCore.FormatFailureLogBlock(ex));
                _launchAgBtn.Visible = false;
                _installBtn.Visible = true;
                _installBtn.Text = InstallerI18n.Tr("Thử cài lại", "Retry Install");
                _installBtn.Enabled = true;
                _closeBtn.Text = InstallerI18n.Tr("Đóng", "Close");
                AcceptButton = _installBtn;
            }
            finally
            {
                _busy = false;
                _closeBtn.Enabled = true;
                UpdateInstallButtonStyle();
            }
        }

        private async Task HandleUninstallClickAsync()
        {
            DialogResult dr = MessageBox.Show(
                this,
                InstallerI18n.Tr(
                    "Xác nhận gỡ AGY Prism Studio, dừng các Watcher nền và khôi phục giao diện gốc Antigravity?",
                    "Confirm uninstalling AGY Prism Studio, stopping background watchers, and restoring the native Antigravity UI?"),
                InstallerI18n.Tr("Gỡ & Đặt lại", "Uninstall & Reset"),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question
            );
            if (dr != DialogResult.Yes) return;
            await ExecuteUninstallAsync();
        }

        private async Task ExecuteUninstallAsync()
        {
            if (_busy) return;
            _busy = true;
            _statusHeadline.Text = InstallerI18n.Tr(
                "Đang gỡ AGY Prism Studio & khôi phục giao diện...",
                "Uninstalling AGY Prism Studio & restoring UI...");
            _statusHeadline.ForeColor = Color.FromArgb(28, 25, 23);
            _statusDetail.Text = InstallerI18n.Tr(
                "Đang dừng các Watcher nền, khôi phục lối tắt và xóa tệp plugin, vui lòng chờ...",
                "Stopping background watchers, restoring shortcuts, and removing plugin files, please wait...");
            _progressBar.Value = 5;
            SetButtonsEnabled(false);
            try
            {
                OperationResult res = await Task.Run(() => InstallerCore.RunUninstall(_opts, UpdateProgress));
                _selfDeleteOnClose = res.SelfDeleteScheduled;
                _statusHeadline.Text = res.Headline;
                _statusHeadline.ForeColor = Color.FromArgb(3, 105, 161);
                _statusDetail.Text = res.Detail;
                _metaLabel.Text = InstallerI18n.Tr("Thư mục đã dọn: ", "Cleaned dir: ") + res.InstallDir;
                _openDirBtn.Enabled = false;
                _uninstallBtn.Enabled = false;
                _launchAgBtn.Visible = false;
                if (!_selfDeleteOnClose)
                {
                    _installBtn.Visible = true;
                    _installBtn.Text = InstallerI18n.Tr("Cài đặt lại", "Reinstall");
                    _installBtn.Enabled = true;
                }
                else
                {
                    _installBtn.Visible = false;
                    _installBtn.Enabled = false;
                }
                _closeBtn.Text = InstallerI18n.Tr("Xong & Đóng", "Done & Close");
                AcceptButton = _closeBtn;
            }
            catch (Exception ex)
            {
                _statusHeadline.Text = InstallerI18n.Tr("Gỡ cài đặt thất bại", "Uninstall failed");
                _statusHeadline.ForeColor = Color.FromArgb(185, 28, 28);
                _statusDetail.Text = ex.Message;
                AppendLog(InstallerI18n.Tr("[✗] Lỗi: ", "[✗] Error: ") + ex);
                _closeBtn.Text = InstallerI18n.Tr("Đóng", "Close");
            }
            finally
            {
                _busy = false;
                _closeBtn.Enabled = true;
                UpdateInstallButtonStyle();
            }
        }

        private void SetButtonsEnabled(bool enabled)
        {
            _uninstallBtn.Enabled = enabled;
            _openDirBtn.Enabled = enabled;
            _installBtn.Enabled = enabled;
            _launchAgBtn.Enabled = enabled;
            _closeBtn.Enabled = enabled;
            UpdateInstallButtonStyle();
        }
    }

    internal static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        private static int Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }

            InstallerOptions opts = ParseArgs(args);
            if (!string.IsNullOrEmpty(opts.Lang))
            {
                InstallerI18n.SetPreferredLang(opts.Lang);
            }

            if (opts.ShowHelp)
            {
                string helpText = InstallerCore.BuildHelpText();
                if (!string.IsNullOrEmpty(opts.OutFile))
                {
                    File.WriteAllText(opts.OutFile, helpText, new UTF8Encoding(false));
                }
                else
                {
                    try { Console.WriteLine(helpText); } catch { }
                }
                if (opts.Popup)
                {
                    MessageBox.Show(
                        helpText,
                        InstallerI18n.Tr("Trợ giúp Trình cài đặt AGY Prism Studio", "AGY Prism Studio Installer Help"),
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information
                    );
                }
                return 0;
            }

            if (opts.StatusOnly)
            {
                string dir = InstallerCore.NormalizeDirPath(string.IsNullOrEmpty(opts.InstallDir) ? InstallerCore.GetDefaultInstallDir() : opts.InstallDir);
                string pluginDir = InstallerCore.ResolveNativePluginDir(opts, dir);
                AntigravityDetectResult ag = InstallerCore.DetectAntigravityDesktop();
                int? port = CdpHelper.ReadPort(opts.CdpPort);
                Dictionary<string, object> st = new Dictionary<string, object>(StringComparer.Ordinal);
                st["installed"] = Directory.Exists(dir) && File.Exists(Path.Combine(dir, "agy-prism-studio-watcher.exe"));
                st["version"] = InstallerCore.ReadInstalledVersion(pluginDir, dir);
                st["installDir"] = dir;
                st["pluginDir"] = pluginDir;
                st["nativePluginInstalled"] = !string.IsNullOrEmpty(pluginDir) && File.Exists(Path.Combine(pluginDir, "plugin.json"));
                st["nativeDaemonAlive"] = !string.IsNullOrEmpty(pluginDir) && CdpHelper.IsNativeDaemonAlive(pluginDir);
                st["watcherAlive"] = InstallerCore.IsWatcherAliveInDir(dir);
                st["startupShortcut"] = File.Exists(InstallerCore.GetStartupShortcutPath());
                st["antigravityExe"] = ag.ExePath;
                st["antigravityVersion"] = ag.Version;
                st["antigravityRunning"] = ag.IsRunning;
                st["cdpPort"] = port.HasValue ? (object)port.Value : null;
                st["uiLang"] = InstallerI18n.EffectiveLang;
                string json = MiniJson.Stringify(st, true);
                if (!string.IsNullOrEmpty(opts.OutFile)) File.WriteAllText(opts.OutFile, json, new UTF8Encoding(false));
                else Console.WriteLine(json);
                return 0;
            }

            if (opts.Silent)
            {
                try
                {
                    OperationResult res = opts.Uninstall
                        ? InstallerCore.RunUninstall(opts, null)
                        : InstallerCore.RunInstall(opts, null);
                    WriteOutFile(opts.OutFile, res);
                    if (opts.Popup)
                    {
                        MessageBox.Show(res.Detail, res.Headline, MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                    if (res.SelfDeleteScheduled)
                    {
                        InstallerCore.ScheduleSelfDeleteIfNeeded(res.InstallDir);
                    }
                    return res.Ok ? 0 : 1;
                }
                catch (Exception ex)
                {
                    InstallerStepException stepEx = ex as InstallerStepException;
                    Exception rootEx = (stepEx != null && stepEx.InnerException != null) ? stepEx.InnerException : ex;
                    string diagText = InstallerCore.FormatFailureLogBlock(ex);
                    if (!string.IsNullOrEmpty(opts.OutFile))
                    {
                        Dictionary<string, object> err = new Dictionary<string, object>(StringComparer.Ordinal);
                        err["ok"] = false;
                        err["error"] = rootEx.Message;
                        err["errorType"] = rootEx.GetType().FullName;
                        err["failedStep"] = stepEx != null ? stepEx.StepCode : "unknown";
                        err["failedStepLabel"] = stepEx != null ? stepEx.StepLabel : InstallerI18n.Tr("Cài đặt", "Installation");
                        err["failedPath"] = stepEx != null ? stepEx.TargetPath : "";
                        err["hint"] = stepEx != null && !string.IsNullOrEmpty(stepEx.Hint)
                            ? stepEx.Hint
                            : InstallerCore.BuildFailureHint(ex, stepEx != null ? stepEx.StepCode : "");
                        File.WriteAllText(opts.OutFile, MiniJson.Stringify(err, true), new UTF8Encoding(false));
                    }
                    else
                    {
                        try { Console.Error.WriteLine(diagText); } catch { }
                    }
                    if (opts.Popup)
                    {
                        MessageBox.Show(
                            diagText,
                            InstallerI18n.Tr("Thao tác AGY Prism Studio thất bại", "AGY Prism Studio Operation Failed"),
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Error
                        );
                    }
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new InstallerForm(opts));
            return 0;
        }

        private static InstallerOptions ParseArgs(string[] args)
        {
            InstallerOptions opts = new InstallerOptions();
            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                string parsedLang;
                if (a == "--uninstall") opts.Uninstall = true;
                else if (a == "--silent" || a == "/S" || a == "-s") opts.Silent = true;
                else if (a == "--popup") opts.Popup = true;
                else if (a == "--status") opts.StatusOnly = true;
                else if (a == "--help" || a == "-h" || a == "/?") opts.ShowHelp = true;
                else if (InstallerI18n.TryParseLangArg(args, ref i, out parsedLang)) opts.Lang = parsedLang;
                else if (a == "--no-autostart") opts.NoAutostart = true;
                else if (a == "--no-kill-legacy") opts.NoKillLegacy = true;
                else if (a == "--no-native-daemon") opts.NoNativeDaemon = true;
                else if (a == "--no-relaunch-prompt") opts.NoRelaunchPrompt = true;
                else if (a == "--purge-data") opts.PurgeData = true;
                else if (a == "--install-dir" && i + 1 < args.Length) opts.InstallDir = args[++i];
                else if (a == "--plugin-dir" && i + 1 < args.Length) opts.PluginDir = args[++i];
                else if (a == "--cdp-port" && i + 1 < args.Length)
                {
                    int p;
                    if (int.TryParse(args[++i], out p) && p > 0) opts.CdpPort = p;
                }
                else if (a == "--out" && i + 1 < args.Length) opts.OutFile = args[++i];
            }
            return opts;
        }

        private static void WriteOutFile(string outFile, OperationResult res)
        {
            if (string.IsNullOrEmpty(outFile)) return;
            Dictionary<string, object> d = new Dictionary<string, object>(StringComparer.Ordinal);
            d["ok"] = res.Ok;
            d["mode"] = res.Mode;
            d["headline"] = res.Headline;
            d["detail"] = res.Detail;
            d["installDir"] = res.InstallDir;
            d["pluginDir"] = res.PluginDir;
            d["nativePluginDeployed"] = res.NativePluginDeployed;
            d["nativeDaemonStarted"] = res.NativeDaemonStarted;
            d["antigravityExe"] = res.AntigravityExe;
            d["antigravityVersion"] = res.AntigravityVersion;
            d["cdpPort"] = res.CdpPort.HasValue ? (object)res.CdpPort.Value : null;
            d["injectedPages"] = res.InjectedPages;
            d["preservedExistingConfig"] = res.PreservedExistingConfig;
            d["selfDeleteScheduled"] = res.SelfDeleteScheduled;
            d["patchedShortcuts"] = res.PatchedShortcuts;
            d["skippedShortcuts"] = res.SkippedShortcuts;
            d["restoredShortcuts"] = res.RestoredShortcuts;
            d["bareHostDetected"] = res.BareHostDetected;
            d["warnings"] = res.Warnings;
            File.WriteAllText(outFile, MiniJson.Stringify(d, true), new UTF8Encoding(false));
        }
    }
}
