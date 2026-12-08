using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;

namespace AgyClaudeStyle.Installer
{
    internal sealed class InstallManifestInfo
    {
        public int SchemaVersion = 2;
        public int LayoutVersion = 2;
        public List<string> ProtectedUserPaths = new List<string>();
        public List<string> ObsoletePaths = new List<string>();
        public List<string> PurgeDataFiles = new List<string>();
    }

    internal static class InstallManifestHelper
    {
        public static readonly string[] DefaultProtectedUserPaths = new string[]
        {
            "config.json",
            "project-partitions.json",
            "custom.css",
            ".bundle-cache.json",
            ".bundle-cache/",
            ".daemon.pid",
            ".watch.pid",
            ".relaunch-prompt-state.json",
            ".pending-restore-run-in-bg.json",
            "repo-meta.json",
            "wallpapers/",
            "backups/",
        };

        public static readonly string[] UserOwnedAssetPaths = new string[]
        {
            "custom.css",
            "wallpapers/",
            "backups/",
        };

        // Mirrors SSOT PURGE_DATA_FILES in src/platform/install-manifest.cjs as fallback when manifest is absent.
        public static readonly string[] DefaultPurgeDataFiles = new string[]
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
            "agy-prism-studio-drafts.json",
        };

        private static readonly int[] RetryBackoffsMs = new int[] { 100, 250, 500 };

        public static bool IsSafeManagedRelPath(string relPath, bool allowTrailingSlash)
        {
            if (string.IsNullOrEmpty(relPath)) return false;
            if (!string.Equals(relPath.Trim(), relPath, StringComparison.Ordinal)) return false;
            if (relPath.IndexOf('\0') >= 0 || relPath.IndexOf('\r') >= 0 || relPath.IndexOf('\n') >= 0) return false;

            string unified = relPath.Replace('\\', '/');
            if (unified.StartsWith("/", StringComparison.Ordinal)) return false;
            if (unified.IndexOf(':') >= 0) return false;

            bool hasTrailing = unified.EndsWith("/", StringComparison.Ordinal);
            if (hasTrailing && !allowTrailingSlash) return false;

            string core = hasTrailing ? unified.Substring(0, unified.Length - 1) : unified;
            if (string.IsNullOrEmpty(core) || core.EndsWith("/", StringComparison.Ordinal)) return false;

            string[] segments = core.Split('/');
            for (int i = 0; i < segments.Length; i++)
            {
                string seg = segments[i];
                if (string.IsNullOrEmpty(seg) || seg == "." || seg == "..") return false;
            }
            return true;
        }

        public static bool IsProtectedUserPath(string relPath, IList<string> manifestProtectedPaths)
        {
            if (string.IsNullOrEmpty(relPath)) return false;
            string unified = relPath.Trim().Replace('\\', '/');
            while (unified.StartsWith("./", StringComparison.Ordinal))
            {
                unified = unified.Substring(2);
            }
            unified = unified.TrimEnd('/');
            if (string.IsNullOrEmpty(unified)) return false;
            string lowerRel = unified.ToLowerInvariant();

            if (MatchesAnyRule(lowerRel, DefaultProtectedUserPaths)) return true;
            if (manifestProtectedPaths != null && manifestProtectedPaths.Count > 0)
            {
                if (MatchesAnyRule(lowerRel, manifestProtectedPaths)) return true;
            }
            return false;
        }

        private static bool MatchesAnyRule(string lowerRel, IList<string> rules)
        {
            for (int i = 0; i < rules.Count; i++)
            {
                string raw = rules[i];
                if (string.IsNullOrEmpty(raw)) continue;
                string norm = raw.Trim().Replace('\\', '/');
                while (norm.StartsWith("./", StringComparison.Ordinal))
                {
                    norm = norm.Substring(2);
                }
                string core = norm.TrimEnd('/');
                if (!IsSafeManagedRelPath(core, false)) continue;
                string lowerRule = core.ToLowerInvariant();
                if (string.Equals(lowerRel, lowerRule, StringComparison.Ordinal) ||
                    lowerRel.StartsWith(lowerRule + "/", StringComparison.Ordinal))
                {
                    return true;
                }
            }
            return false;
        }

        public static InstallManifestInfo LoadFromDir(string dirPath, Func<string, bool> isReparse = null)
        {
            InstallManifestInfo info = CreateDefault();
            if (string.IsNullOrEmpty(dirPath)) return info;
            try
            {
                if (isReparse != null && isReparse(dirPath)) return info;
                string manifestPath = Path.Combine(dirPath, "install-manifest.json");
                if (!File.Exists(manifestPath) || (isReparse != null && isReparse(manifestPath))) return info;
                return ParseJson(File.ReadAllText(manifestPath, Encoding.UTF8));
            }
            catch
            {
                return info;
            }
        }

        public static string[] ResolvePurgeDataFiles(InstallManifestInfo manifest, string[] fallbackFiles = null)
        {
            List<string> merged = new List<string>();
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            Action<IList<string>> addSafe = (items) =>
            {
                if (items == null) return;
                for (int i = 0; i < items.Count; i++)
                {
                    string raw = items[i];
                    if (string.IsNullOrEmpty(raw)) continue;
                    string name = raw.Trim();
                    if (!IsSafeManagedRelPath(name, false) || name.IndexOf('/') >= 0 || name.IndexOf('\\') >= 0) continue;
                    if (seen.Add(name)) merged.Add(name);
                }
            };
            if (manifest != null) addSafe(manifest.PurgeDataFiles);
            addSafe(fallbackFiles ?? DefaultPurgeDataFiles);
            if (merged.Count == 0) addSafe(DefaultPurgeDataFiles);
            return merged.ToArray();
        }

        public static InstallManifestInfo LoadFromZip(ZipArchive archive, string entryPath)
        {
            InstallManifestInfo info = CreateDefault();
            if (archive == null || string.IsNullOrEmpty(entryPath)) return info;
            try
            {
                ZipArchiveEntry entry = archive.GetEntry(entryPath);
                if (entry == null) return info;
                using (Stream s = entry.Open())
                using (StreamReader sr = new StreamReader(s, Encoding.UTF8))
                {
                    return ParseJson(sr.ReadToEnd());
                }
            }
            catch
            {
                return info;
            }
        }

        public static InstallManifestInfo ParseJson(string rawJson)
        {
            InstallManifestInfo info = CreateDefault();
            if (string.IsNullOrEmpty(rawJson)) return info;
            try
            {
                string clean = rawJson.TrimStart('\uFEFF').Trim();
                Dictionary<string, object> obj = MiniJson.ParseObject(clean);
                if (obj == null) return info;
                AppendStringList(obj, "protectedUserPaths", info.ProtectedUserPaths, true);
                AppendStringList(obj, "obsoletePaths", info.ObsoletePaths, false);
                AppendStringList(obj, "purgeDataFiles", info.PurgeDataFiles, false);
            }
            catch
            {
                // Fall back to built-in protected defaults on parse failure so install is never blocked.
            }
            return info;
        }

        private static InstallManifestInfo CreateDefault()
        {
            InstallManifestInfo info = new InstallManifestInfo();
            for (int i = 0; i < DefaultProtectedUserPaths.Length; i++)
            {
                info.ProtectedUserPaths.Add(DefaultProtectedUserPaths[i]);
            }
            return info;
        }

        private static void AppendStringList(
            Dictionary<string, object> obj,
            string key,
            List<string> target,
            bool allowTrailingSlash)
        {
            object rawVal;
            if (!obj.TryGetValue(key, out rawVal)) return;
            List<object> list = rawVal as List<object>;
            if (list == null) return;
            for (int i = 0; i < list.Count; i++)
            {
                string item = list[i] as string;
                if (string.IsNullOrEmpty(item)) continue;
                string trimmed = item.Trim();
                if (!IsSafeManagedRelPath(trimmed, allowTrailingSlash)) continue;
                bool exists = false;
                for (int j = 0; j < target.Count; j++)
                {
                    if (string.Equals(target[j], trimmed, StringComparison.OrdinalIgnoreCase))
                    {
                        exists = true;
                        break;
                    }
                }
                if (!exists) target.Add(trimmed);
            }
        }

        public static int CleanupObsoletePaths(
            string targetRoot,
            InstallManifestInfo manifest,
            Func<string, bool> isReparsePoint,
            Action<string, string> assertNoReparseChain)
        {
            if (string.IsNullOrEmpty(targetRoot) || manifest == null || manifest.ObsoletePaths.Count == 0) return 0;
            if (!Directory.Exists(targetRoot)) return 0;

            string rootFull = Path.GetFullPath(targetRoot).TrimEnd('\\', '/');
            string rootPrefix = rootFull + Path.DirectorySeparatorChar;
            int removed = 0;

            for (int i = 0; i < manifest.ObsoletePaths.Count; i++)
            {
                string rel = manifest.ObsoletePaths[i];
                if (!IsSafeManagedRelPath(rel, false)) continue;
                if (IsProtectedUserPath(rel, manifest.ProtectedUserPaths)) continue;

                string destFull = Path.GetFullPath(Path.Combine(rootFull, rel.Replace('/', '\\')));
                if (!destFull.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase)) continue;
                if (!File.Exists(destFull)) continue;

                try
                {
                    string parent = Path.GetDirectoryName(destFull);
                    if (!string.IsNullOrEmpty(parent) && assertNoReparseChain != null)
                    {
                        assertNoReparseChain(parent, rootFull);
                    }
                    if (isReparsePoint != null && isReparsePoint(destFull)) continue;

                    CdpHelper.ClearReadOnlyAndHiddenAttributes(destFull);
                    if (DeleteFileWithRetry(destFull))
                    {
                        removed++;
                        TryPruneEmptyParentDirs(destFull, rootFull, isReparsePoint);
                    }
                }
                catch
                {
                    // Single obsolete-item cleanup failure must not abort the main install flow.
                }
            }
            return removed;
        }

        private static bool DeleteFileWithRetry(string filePath)
        {
            for (int attempt = 0; attempt <= RetryBackoffsMs.Length; attempt++)
            {
                try
                {
                    if (!File.Exists(filePath)) return true;
                    File.Delete(filePath);
                    return true;
                }
                catch (Exception ex)
                {
                    if (!(ex is IOException) && !(ex is UnauthorizedAccessException)) return false;
                    if (attempt >= RetryBackoffsMs.Length) return false;
                    Thread.Sleep(RetryBackoffsMs[attempt]);
                }
            }
            return false;
        }

        private static void TryPruneEmptyParentDirs(string filePath, string rootFull, Func<string, bool> isReparsePoint)
        {
            string cur = Path.GetDirectoryName(filePath);
            string rootPrefix = rootFull + Path.DirectorySeparatorChar;
            for (int depth = 0; depth < 16; depth++)
            {
                if (string.IsNullOrEmpty(cur)) break;
                string normCur = Path.GetFullPath(cur).TrimEnd('\\', '/');
                if (string.Equals(normCur, rootFull, StringComparison.OrdinalIgnoreCase)) break;
                if (!normCur.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase)) break;
                if (isReparsePoint != null && isReparsePoint(normCur)) break;
                try
                {
                    if (Directory.GetFileSystemEntries(normCur).Length > 0) break;
                    Directory.Delete(normCur, false);
                    cur = Path.GetDirectoryName(normCur);
                }
                catch
                {
                    break;
                }
            }
        }

        public static void LoadArchiveManifests(ZipArchive archive, out InstallManifestInfo installInfo, out InstallManifestInfo pluginInfo)
        {
            installInfo = LoadFromZip(archive, "install-manifest.json");
            pluginInfo = LoadFromZip(archive, "native-plugin/install-manifest.json");
        }

        public static bool ShouldSkipProtectedExtract(
            string relPath,
            bool isNative,
            string destPath,
            InstallManifestInfo installInfo,
            InstallManifestInfo pluginInfo,
            ref bool preservedConfig)
        {
            if (!File.Exists(destPath)) return false;
            InstallManifestInfo active = isNative ? pluginInfo : installInfo;
            if (!IsProtectedUserPath(relPath, active != null ? active.ProtectedUserPaths : null)) return false;
            if (!isNative && string.Equals(Path.GetFileName(relPath), "config.json", StringComparison.OrdinalIgnoreCase))
            {
                preservedConfig = true;
            }
            return true;
        }

        public static void CleanupBothDirs(
            string installDir,
            string pluginDir,
            InstallManifestInfo installInfo,
            InstallManifestInfo pluginInfo,
            Func<string, bool> isReparsePoint,
            Action<string, string> assertNoReparseChain)
        {
            CleanupObsoletePaths(installDir, installInfo, isReparsePoint, assertNoReparseChain);
            CleanupObsoletePaths(pluginDir, pluginInfo, isReparsePoint, assertNoReparseChain);
        }

        public static void UninstallDirPreservingUserAssets(
            string dir,
            bool purgeData,
            Func<string, bool> isReparsePoint,
            Action<string> safeDeleteDir)
        {
            if (!purgeData && HasUserOwnedAssets(dir, isReparsePoint))
            {
                RemoveManagedFilesKeepingUserAssets(dir, isReparsePoint);
            }
            else if (safeDeleteDir != null)
            {
                safeDeleteDir(dir);
            }
        }

        public static bool HasUserOwnedAssets(string targetRoot, Func<string, bool> isReparsePoint)
        {
            if (string.IsNullOrEmpty(targetRoot) || !Directory.Exists(targetRoot)) return false;
            for (int i = 0; i < UserOwnedAssetPaths.Length; i++)
            {
                string clean = UserOwnedAssetPaths[i].TrimEnd('/');
                string full = Path.Combine(targetRoot, clean.Replace('/', '\\'));
                if (isReparsePoint != null && isReparsePoint(full)) continue;
                if (File.Exists(full)) return true;
                if (Directory.Exists(full))
                {
                    try
                    {
                        if (Directory.GetFileSystemEntries(full).Length > 0) return true;
                    }
                    catch { }
                }
            }
            return false;
        }

        public static void RemoveManagedFilesKeepingUserAssets(string targetRoot, Func<string, bool> isReparsePoint)
        {
            if (string.IsNullOrEmpty(targetRoot) || !Directory.Exists(targetRoot)) return;
            WalkRemoveKeepingAssets(targetRoot, "", isReparsePoint);
        }

        private static void WalkRemoveKeepingAssets(string curDir, string relPrefix, Func<string, bool> isReparsePoint)
        {
            if (isReparsePoint != null && isReparsePoint(curDir)) return;
            try
            {
                string[] files = Directory.GetFiles(curDir);
                for (int i = 0; i < files.Length; i++)
                {
                    string name = Path.GetFileName(files[i]);
                    string rel = string.IsNullOrEmpty(relPrefix) ? name : relPrefix + "/" + name;
                    if (MatchesAnyRule(rel.ToLowerInvariant(), UserOwnedAssetPaths)) continue;
                    if (isReparsePoint != null && isReparsePoint(files[i])) continue;
                    try
                    {
                        CdpHelper.ClearReadOnlyAndHiddenAttributes(files[i]);
                        File.Delete(files[i]);
                    }
                    catch { }
                }
                string[] dirs = Directory.GetDirectories(curDir);
                for (int i = 0; i < dirs.Length; i++)
                {
                    string name = Path.GetFileName(dirs[i]);
                    string rel = string.IsNullOrEmpty(relPrefix) ? name : relPrefix + "/" + name;
                    if (MatchesAnyRule(rel.ToLowerInvariant(), UserOwnedAssetPaths)) continue;
                    if (isReparsePoint != null && isReparsePoint(dirs[i])) continue;
                    WalkRemoveKeepingAssets(dirs[i], rel, isReparsePoint);
                    try
                    {
                        if (Directory.GetFileSystemEntries(dirs[i]).Length == 0)
                        {
                            Directory.Delete(dirs[i], false);
                        }
                    }
                    catch { }
                }
            }
            catch { }
        }

        public static void CleanupLegacyObsidianInstall(
            string installDir,
            string defaultInstallDir,
            bool cleanAutostart,
            bool migrateConfig,
            string startupDir,
            string legacyStartupLnkName,
            Action<string> stopWatcher,
            Func<string, bool> isDangerousRoot,
            Func<string, bool> isReparse,
            Func<string, bool> isValidConfig,
            Action<string, string> copyFile,
            Action<string> safeDeleteFile,
            Action<string> safeDeleteDir,
            Action deleteLegacyReg)
        {
            if (string.IsNullOrEmpty(installDir) || string.IsNullOrEmpty(defaultInstallDir)) return;
            try
            {
                string normInstall = Path.GetFullPath(installDir).TrimEnd('\\', '/');
                string normDefault = Path.GetFullPath(defaultInstallDir).TrimEnd('\\', '/');
                if (!string.Equals(normInstall, normDefault, StringComparison.OrdinalIgnoreCase)) return;
                string parent = Path.GetDirectoryName(normInstall);
                if (!string.IsNullOrEmpty(parent))
                {
                    string legacyInstall = Path.Combine(parent, "obsidian-prism");
                    if (!string.Equals(Path.GetFullPath(legacyInstall).TrimEnd('\\', '/'), normInstall, StringComparison.OrdinalIgnoreCase) &&
                        Directory.Exists(legacyInstall) && !isDangerousRoot(legacyInstall) && !isReparse(legacyInstall))
                    {
                        stopWatcher(legacyInstall);
                        if (migrateConfig)
                        {
                            string legacyCfg = Path.Combine(legacyInstall, "config.json");
                            string targetCfg = Path.Combine(normInstall, "config.json");
                            if (isValidConfig(legacyCfg) && !File.Exists(targetCfg) && !isReparse(targetCfg))
                            {
                                try { Directory.CreateDirectory(normInstall); copyFile(legacyCfg, targetCfg); } catch { }
                            }
                        }
                        try { safeDeleteDir(legacyInstall); } catch { }
                    }
                }
                if (cleanAutostart)
                {
                    if (!string.IsNullOrEmpty(startupDir) && !string.IsNullOrEmpty(legacyStartupLnkName))
                    {
                        try { safeDeleteFile(Path.Combine(startupDir, legacyStartupLnkName)); } catch { }
                    }
                    if (deleteLegacyReg != null) { try { deleteLegacyReg(); } catch { } }
                }
            }
            catch { }
        }

        private static void MigrateDirNoReparse(
            string srcDir,
            string dstDir,
            Func<string, bool> isReparse,
            Action<string, string> copyFile,
            int depth)
        {
            if (depth > 16 || string.IsNullOrEmpty(srcDir) || string.IsNullOrEmpty(dstDir)) return;
            if (!Directory.Exists(srcDir) || isReparse(srcDir)) return;
            if (isReparse(dstDir)) return;
            if (File.Exists(dstDir)) return;
            try { Directory.CreateDirectory(dstDir); } catch { return; }
            if (isReparse(dstDir)) return;
            string[] files;
            try { files = Directory.GetFiles(srcDir); } catch { files = new string[0]; }
            for (int i = 0; i < files.Length; i++)
            {
                string srcFile = files[i];
                if (isReparse(srcFile)) continue;
                string name = Path.GetFileName(srcFile);
                if (string.IsNullOrEmpty(name)) continue;
                string dstFile = Path.Combine(dstDir, name);
                if (!File.Exists(dstFile) && !Directory.Exists(dstFile) && !isReparse(dstFile))
                {
                    try { copyFile(srcFile, dstFile); } catch { }
                }
            }
            string[] subDirs;
            try { subDirs = Directory.GetDirectories(srcDir); } catch { subDirs = new string[0]; }
            for (int i = 0; i < subDirs.Length; i++)
            {
                string subSrc = subDirs[i];
                if (isReparse(subSrc)) continue;
                string name = Path.GetFileName(subSrc);
                if (string.IsNullOrEmpty(name)) continue;
                MigrateDirNoReparse(subSrc, Path.Combine(dstDir, name), isReparse, copyFile, depth + 1);
            }
        }

        public static void CleanupLegacySiblingPluginDirs(
            string pluginDir,
            Action<string> stopDaemon,
            Func<string, bool> isDangerousRoot,
            Func<string, bool> isReparse,
            Func<string, bool> isValidConfig,
            Action<string, string> copyFile,
            Action<string> safeDeleteDir,
            Action<string> onCleaned)
        {
            if (string.IsNullOrEmpty(pluginDir)) return;
            try
            {
                string normPlugin = Path.GetFullPath(pluginDir).TrimEnd('\\', '/');
                string parent = Path.GetDirectoryName(normPlugin);
                if (string.IsNullOrEmpty(parent)) return;
                string[] legacyNames = new string[] { "obsidian-prism", "antigravity-prism" };
                string[] extraFiles = new string[] { "project-partitions.json", "custom.css" };
                string[] extraDirs = new string[] { "wallpapers", "backups" };
                for (int n = 0; n < legacyNames.Length; n++)
                {
                    string legacyDir = Path.Combine(parent, legacyNames[n]);
                    if (string.Equals(Path.GetFullPath(legacyDir).TrimEnd('\\', '/'), normPlugin, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!Directory.Exists(legacyDir) || isDangerousRoot(legacyDir) || isReparse(legacyDir)) continue;

                    stopDaemon(legacyDir);
                    string legacyCfg = Path.Combine(legacyDir, "config.json");
                    string targetCfg = Path.Combine(normPlugin, "config.json");
                    if (isValidConfig(legacyCfg) && !File.Exists(targetCfg) && !isReparse(targetCfg))
                    {
                        try { copyFile(legacyCfg, targetCfg); } catch { }
                    }
                    for (int f = 0; f < extraFiles.Length; f++)
                    {
                        string srcExtra = Path.Combine(legacyDir, extraFiles[f]);
                        string dstExtra = Path.Combine(normPlugin, extraFiles[f]);
                        if (File.Exists(srcExtra) && !isReparse(srcExtra) && !File.Exists(dstExtra) && !isReparse(dstExtra))
                        {
                            try { copyFile(srcExtra, dstExtra); } catch { }
                        }
                    }
                    for (int d = 0; d < extraDirs.Length; d++)
                    {
                        string srcSub = Path.Combine(legacyDir, extraDirs[d]);
                        string dstSub = Path.Combine(normPlugin, extraDirs[d]);
                        if (Directory.Exists(srcSub) && !isReparse(srcSub) && !isDangerousRoot(srcSub) && !isDangerousRoot(dstSub))
                        {
                            MigrateDirNoReparse(srcSub, dstSub, isReparse, copyFile, 0);
                        }
                    }
                    safeDeleteDir(legacyDir);
                    if (onCleaned != null) onCleaned(legacyDir);
                }
            }
            catch { }
        }

        public static void PurgeLegacyAndCompileCache(
            string hostCfgDir,
            string geminiRoot,
            string[] exactFiles,
            Action<string> safeDeleteFile,
            Func<string, bool> isDangerousRoot,
            Action<string, string> assertNoReparseChain,
            Action<string> safeDeleteDir)
        {
            if (!string.IsNullOrEmpty(hostCfgDir) && Directory.Exists(hostCfgDir) && exactFiles != null)
            {
                for (int i = 0; i < exactFiles.Length; i++)
                {
                    safeDeleteFile(Path.Combine(hostCfgDir, exactFiles[i].Replace("agy-prism-studio-", "obsidian-prism-")));
                }
                try
                {
                    string[] legacyBak = Directory.GetFiles(hostCfgDir, "obsidian-prism-sidebar.json.v1*.bak");
                    for (int i = 0; i < legacyBak.Length; i++) safeDeleteFile(legacyBak[i]);
                }
                catch { }
            }
            if (!string.IsNullOrEmpty(geminiRoot))
            {
                string pluginSidecarDir = Path.Combine(geminiRoot, "antigravity", "sidecar_data", "agy-prism-studio");
                string aiProfilesFile = Path.Combine(pluginSidecarDir, "ai-profiles.json");
                if (File.Exists(aiProfilesFile) && !isDangerousRoot(aiProfilesFile))
                {
                    try { assertNoReparseChain(aiProfilesFile, geminiRoot); safeDeleteFile(aiProfilesFile); } catch { }
                }
                string[] extraSidecarDirs = new string[]
                {
                    Path.Combine(pluginSidecarDir, "thought-translator"),
                    Path.Combine(pluginSidecarDir, "compile-cache"),
                    Path.Combine(geminiRoot, "antigravity", "sidecar_data", "obsidian-prism"),
                };
                for (int i = 0; i < extraSidecarDirs.Length; i++)
                {
                    string d = extraSidecarDirs[i];
                    if (Directory.Exists(d) && !isDangerousRoot(d))
                    {
                        try { assertNoReparseChain(d, geminiRoot); safeDeleteDir(d); } catch { }
                    }
                }
                if (Directory.Exists(pluginSidecarDir) && !isDangerousRoot(pluginSidecarDir))
                {
                    try
                    {
                        assertNoReparseChain(pluginSidecarDir, geminiRoot);
                        if (Directory.GetFileSystemEntries(pluginSidecarDir).Length == 0)
                        {
                            Directory.Delete(pluginSidecarDir, false);
                        }
                    }
                    catch { }
                }
            }
        }
    }
}
