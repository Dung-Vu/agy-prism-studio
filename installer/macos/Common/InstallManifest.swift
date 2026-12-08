import Foundation
#if canImport(Darwin)
import Darwin
#endif

struct InstallManifestInfo {
    var protectedUserPaths: [String]
    var obsoletePaths: [String]
    var purgeDataFiles: [String]
}

enum InstallManifestHelper {
    static let defaultProtectedUserPaths: [String] = [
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
    ]

    static let userOwnedAssetPaths: [String] = [
        "custom.css",
        "wallpapers/",
        "backups/",
    ]

    // Mirrors SSOT PURGE_DATA_FILES in src/platform/install-manifest.cjs as fallback when manifest is absent.
    static let defaultPurgeDataFiles: [String] = [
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
    ]

    private static let skippedNativeNames: Set<String> = [
        ".git", ".DS_Store", "__pycache__", ".daemon.pid", ".watch.pid", ".watch.lock",
        "node_modules", "installer", "scripts", "test", "tools",
        "AGY Prism Studio.app", "AGY-Prism-Studio-macOS-universal.dmg", "installer.exe",
        "agy-prism-studio-installer.exe", "agy-prism-studio-watcher.exe",
        "agy-prism-studio-installer", "agy-prism-studio-watcher",
    ]

    static func shouldSkipNativeAsset(_ name: String, relPath: String) -> Bool {
        if skippedNativeNames.contains(name) || name.hasSuffix(".log") || name.hasSuffix(".tmp") {
            return true
        }
        let lower = relPath.replacingOccurrences(of: "\\", with: "/").lowercased()
        return lower == "assets/screenshots" || lower.hasPrefix("assets/screenshots/")
    }

    static func isSafeManagedRelPath(_ relPath: String, allowTrailingSlash: Bool = false) -> Bool {
        if relPath.isEmpty { return false }
        if relPath.trimmingCharacters(in: .whitespacesAndNewlines) != relPath { return false }
        if relPath.contains("\0") || relPath.contains("\r") || relPath.contains("\n") { return false }

        let unified = relPath.replacingOccurrences(of: "\\", with: "/")
        if unified.hasPrefix("/") || unified.contains(":") { return false }

        let hasTrailing = unified.hasSuffix("/")
        if hasTrailing && !allowTrailingSlash { return false }

        let core = hasTrailing ? String(unified.dropLast()) : unified
        if core.isEmpty || core.hasSuffix("/") { return false }

        let segments = core.split(separator: "/", omittingEmptySubsequences: false)
        for seg in segments {
            if seg.isEmpty || seg == "." || seg == ".." { return false }
        }
        return true
    }

    private static func matchesAnyRule(_ lowerRel: String, rules: [String]) -> Bool {
        for raw in rules {
            var norm = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: "\\", with: "/")
            while norm.hasPrefix("./") {
                norm = String(norm.dropFirst(2))
            }
            while norm.hasSuffix("/") {
                norm = String(norm.dropLast())
            }
            guard isSafeManagedRelPath(norm, allowTrailingSlash: false) else { continue }
            let lowerRule = norm.lowercased()
            if lowerRel == lowerRule || lowerRel.hasPrefix(lowerRule + "/") {
                return true
            }
        }
        return false
    }

    static func isProtectedUserPath(_ relPath: String, manifestProtectedPaths: [String]) -> Bool {
        var unified = relPath.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "\\", with: "/")
        while unified.hasPrefix("./") {
            unified = String(unified.dropFirst(2))
        }
        while unified.hasSuffix("/") {
            unified = String(unified.dropLast())
        }
        guard !unified.isEmpty else { return false }
        let lowerRel = unified.lowercased()
        if matchesAnyRule(lowerRel, rules: defaultProtectedUserPaths) { return true }
        if !manifestProtectedPaths.isEmpty && matchesAnyRule(lowerRel, rules: manifestProtectedPaths) {
            return true
        }
        return false
    }

    static func loadFromDir(_ dirPath: String, isSymbolicLink: ((String) -> Bool)? = nil) -> InstallManifestInfo {
        var info = InstallManifestInfo(
            protectedUserPaths: defaultProtectedUserPaths,
            obsoletePaths: [],
            purgeDataFiles: []
        )
        guard !dirPath.isEmpty else { return info }
        if let sym = isSymbolicLink, sym(dirPath) { return info }
        let manifestPath = (dirPath as NSString).appendingPathComponent("install-manifest.json")
        if let sym = isSymbolicLink, sym(manifestPath) { return info }
        guard let raw = try? String(contentsOfFile: manifestPath, encoding: .utf8) else {
            return info
        }
        let clean = raw.replacingOccurrences(of: "\u{FEFF}", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let obj = try? MiniJson.parseObject(clean) else {
            return info
        }
        if let arr = obj["protectedUserPaths"]?.arrayValue {
            for val in arr {
                if let s = val.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
                   isSafeManagedRelPath(s, allowTrailingSlash: true),
                   !info.protectedUserPaths.contains(where: { $0.caseInsensitiveCompare(s) == .orderedSame }) {
                    info.protectedUserPaths.append(s)
                }
            }
        }
        if let arr = obj["obsoletePaths"]?.arrayValue {
            for val in arr {
                if let s = val.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
                   isSafeManagedRelPath(s, allowTrailingSlash: false),
                   !isProtectedUserPath(s, manifestProtectedPaths: info.protectedUserPaths),
                   !info.obsoletePaths.contains(where: { $0.caseInsensitiveCompare(s) == .orderedSame }) {
                    info.obsoletePaths.append(s)
                }
            }
        }
        if let arr = obj["purgeDataFiles"]?.arrayValue {
            for val in arr {
                if let s = val.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
                   isSafeManagedRelPath(s, allowTrailingSlash: false) {
                    info.purgeDataFiles.append(s)
                }
            }
        }
        return info
    }

    static func resolvePurgeDataFiles(manifest: InstallManifestInfo?, fallback: [String] = defaultPurgeDataFiles) -> [String] {
        var merged: [String] = []
        var seen = Set<String>()
        func addSafe(_ items: [String]) {
            for raw in items {
                let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !name.isEmpty,
                      isSafeManagedRelPath(name, allowTrailingSlash: false),
                      !name.contains("/"),
                      !name.contains("\\") else { continue }
                let key = name.lowercased()
                if seen.insert(key).inserted {
                    merged.append(name)
                }
            }
        }
        if let mf = manifest { addSafe(mf.purgeDataFiles) }
        addSafe(fallback)
        if merged.isEmpty { addSafe(defaultPurgeDataFiles) }
        return merged
    }

    @discardableResult
    static func cleanupObsoletePaths(
        in targetRoot: String,
        manifest: InstallManifestInfo,
        isSymbolicLink: (String) -> Bool,
        hasSymbolicLinkInChain: (String, String) -> Bool
    ) -> Int {
        guard !targetRoot.isEmpty, !manifest.obsoletePaths.isEmpty else { return 0 }
        let fm = FileManager.default
        let normRoot = URL(fileURLWithPath: targetRoot).standardizedFileURL.path
        let rootPrefix = normRoot.hasSuffix("/") ? normRoot : normRoot + "/"
        var removed = 0

        for rel in manifest.obsoletePaths {
            guard isSafeManagedRelPath(rel, allowTrailingSlash: false) else { continue }
            guard !isProtectedUserPath(rel, manifestProtectedPaths: manifest.protectedUserPaths) else { continue }
            let candidate = URL(fileURLWithPath: (normRoot as NSString).appendingPathComponent(rel)).standardizedFileURL.path
            guard candidate.hasPrefix(rootPrefix) else { continue }
            guard fm.fileExists(atPath: candidate) else { continue }
            let parentDir = (candidate as NSString).deletingLastPathComponent
            if hasSymbolicLinkInChain(parentDir, normRoot) || isSymbolicLink(candidate) {
                continue
            }
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: candidate, isDirectory: &isDir), !isDir.boolValue else { continue }
            if (try? fm.removeItem(atPath: candidate)) != nil {
                removed += 1
                pruneEmptyParents(of: candidate, stopRoot: normRoot, isSymbolicLink: isSymbolicLink)
            }
        }
        return removed
    }

    private static func pruneEmptyParents(of filePath: String, stopRoot: String, isSymbolicLink: (String) -> Bool) {
        let fm = FileManager.default
        let rootPrefix = stopRoot.hasSuffix("/") ? stopRoot : stopRoot + "/"
        var cur = (filePath as NSString).deletingLastPathComponent
        for _ in 0..<16 {
            guard cur != stopRoot, cur.hasPrefix(rootPrefix), !isSymbolicLink(cur) else { break }
            guard let items = try? fm.contentsOfDirectory(atPath: cur), items.isEmpty else { break }
            guard (try? fm.removeItem(atPath: cur)) != nil else { break }
            cur = (cur as NSString).deletingLastPathComponent
        }
    }

    static func shouldSkipProtectedPayloadItem(
        _ name: String,
        dest: String,
        isDir: Bool,
        manifest: InstallManifestInfo,
        preservedConfig: inout Bool
    ) -> Bool {
        guard FileManager.default.fileExists(atPath: dest),
              isProtectedUserPath(name, manifestProtectedPaths: manifest.protectedUserPaths) else {
            return false
        }
        if !isDir && name.caseInsensitiveCompare("config.json") == .orderedSame {
            preservedConfig = true
        }
        return true
    }

    static func uninstallDirPreservingUserAssets(_ dir: String, purgeData: Bool, isSymbolicLink: (String) -> Bool) {
        if !purgeData && hasUserOwnedAssets(in: dir, isSymbolicLink: isSymbolicLink) {
            removeManagedFilesKeepingUserAssets(in: dir, isSymbolicLink: isSymbolicLink)
        } else {
            try? FileManager.default.removeItem(atPath: dir)
        }
    }

    static func hasUserOwnedAssets(in targetRoot: String, isSymbolicLink: (String) -> Bool) -> Bool {
        guard !targetRoot.isEmpty else { return false }
        let fm = FileManager.default
        for raw in userOwnedAssetPaths {
            let clean = raw.hasSuffix("/") ? String(raw.dropLast()) : raw
            let full = (targetRoot as NSString).appendingPathComponent(clean)
            if isSymbolicLink(full) { continue }
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: full, isDirectory: &isDir) else { continue }
            if !isDir.boolValue { return true }
            if let items = try? fm.contentsOfDirectory(atPath: full), !items.isEmpty {
                return true
            }
        }
        return false
    }

    static func removeManagedFilesKeepingUserAssets(in targetRoot: String, isSymbolicLink: (String) -> Bool) {
        guard !targetRoot.isEmpty else { return }
        walkRemoveKeepingAssets(curDir: targetRoot, relPrefix: "", isSymbolicLink: isSymbolicLink)
    }

    private static func walkRemoveKeepingAssets(curDir: String, relPrefix: String, isSymbolicLink: (String) -> Bool) {
        if isSymbolicLink(curDir) { return }
        let fm = FileManager.default
        guard let names = try? fm.contentsOfDirectory(atPath: curDir) else { return }
        for name in names {
            let rel = relPrefix.isEmpty ? name : "\(relPrefix)/\(name)"
            if matchesAnyRule(rel.lowercased(), rules: userOwnedAssetPaths) { continue }
            let full = (curDir as NSString).appendingPathComponent(name)
            if isSymbolicLink(full) { continue }
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: full, isDirectory: &isDir) else { continue }
            if isDir.boolValue {
                walkRemoveKeepingAssets(curDir: full, relPrefix: rel, isSymbolicLink: isSymbolicLink)
                if let left = try? fm.contentsOfDirectory(atPath: full), left.isEmpty {
                    try? fm.removeItem(atPath: full)
                }
            } else {
                try? fm.removeItem(atPath: full)
            }
        }
    }

    static func isManagedLauncherBundle(
        at appPath: String,
        markerRelPaths: [String],
        bundleIds: [String],
        isUnsafeSymlink: (String) -> Bool,
        isRegularFile: (String) -> Bool
    ) -> Bool {
        guard !appPath.isEmpty, !isUnsafeSymlink(appPath) else { return false }
        let fm = FileManager.default
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: appPath, isDirectory: &isDir), isDir.boolValue else { return false }
        let contentsDir = (appPath as NSString).appendingPathComponent("Contents")
        if isUnsafeSymlink(contentsDir) { return false }
        let resourcesDir = (contentsDir as NSString).appendingPathComponent("Resources")
        if isUnsafeSymlink(resourcesDir) { return false }

        for relMarker in markerRelPaths {
            let markerPath = (appPath as NSString).appendingPathComponent(relMarker)
            if !isUnsafeSymlink(markerPath),
               isRegularFile(markerPath),
               let raw = try? String(contentsOfFile: markerPath, encoding: .utf8),
               let obj = try? MiniJson.parseObject(raw.trimmingCharacters(in: .whitespacesAndNewlines)),
               let owner = obj["managedBy"]?.stringValue,
               owner == "agy-prism-studio" || owner == "obsidian-prism" {
                return true
            }
        }

        let plistPath = (contentsDir as NSString).appendingPathComponent("Info.plist")
        if !isUnsafeSymlink(plistPath),
           isRegularFile(plistPath),
           let dict = NSDictionary(contentsOfFile: plistPath),
           let bundleId = dict["CFBundleIdentifier"] as? String,
           bundleIds.contains(bundleId) {
            return true
        }
        return false
    }

    static func cleanupLegacyObsidianInstall(
        installDir: String,
        defaultInstallDir: String,
        cleanAutostart: Bool,
        migrateConfig: Bool,
        legacyPlistPath: String,
        stopWatcher: (String, Bool) -> Void,
        isDangerousRoot: (String) -> Bool,
        isSymbolicLink: (String) -> Bool,
        isValidConfig: (String) -> Bool,
        clearReadOnly: (String) -> Void
    ) {
        let normInstall = URL(fileURLWithPath: installDir).standardizedFileURL.path
        let normDefault = URL(fileURLWithPath: defaultInstallDir).standardizedFileURL.path
        guard normInstall == normDefault else { return }
        let fm = FileManager.default
        let legacyInstall = ((normInstall as NSString).deletingLastPathComponent as NSString).appendingPathComponent("obsidian-prism")
        if legacyInstall != normInstall && fm.fileExists(atPath: legacyInstall) && !isDangerousRoot(legacyInstall) && !isSymbolicLink(legacyInstall) {
            stopWatcher(legacyInstall, !cleanAutostart)
            if migrateConfig {
                let lCfg = (legacyInstall as NSString).appendingPathComponent("config.json")
                let tCfg = (normInstall as NSString).appendingPathComponent("config.json")
                if isValidConfig(lCfg) && !fm.fileExists(atPath: tCfg) && !isSymbolicLink(tCfg) {
                    try? fm.copyItem(atPath: lCfg, toPath: tCfg)
                }
            }
            clearReadOnly(legacyInstall)
            try? fm.removeItem(atPath: legacyInstall)
        }
        if cleanAutostart && !legacyPlistPath.isEmpty && fm.fileExists(atPath: legacyPlistPath) && !isSymbolicLink(legacyPlistPath) {
            try? fm.removeItem(atPath: legacyPlistPath)
        }
    }

    private static func migrateDirNoSymlink(
        from srcDir: String,
        to dstDir: String,
        isSymbolicLink: (String) -> Bool,
        isRegularFile: (String) -> Bool,
        depth: Int = 0
    ) {
        guard depth <= 16, !srcDir.isEmpty, !dstDir.isEmpty else { return }
        let fm = FileManager.default
        var srcIsDir: ObjCBool = false
        guard fm.fileExists(atPath: srcDir, isDirectory: &srcIsDir), srcIsDir.boolValue, !isSymbolicLink(srcDir) else { return }
        if isSymbolicLink(dstDir) { return }
        var dstIsDir: ObjCBool = false
        if fm.fileExists(atPath: dstDir, isDirectory: &dstIsDir) {
            if !dstIsDir.boolValue { return }
        } else {
            do { try fm.createDirectory(atPath: dstDir, withIntermediateDirectories: true) } catch { return }
        }
        if isSymbolicLink(dstDir) { return }
        guard let entries = try? fm.contentsOfDirectory(atPath: srcDir) else { return }
        for name in entries {
            let s = (srcDir as NSString).appendingPathComponent(name)
            let d = (dstDir as NSString).appendingPathComponent(name)
            if isSymbolicLink(s) || isSymbolicLink(d) { continue }
            var childIsDir: ObjCBool = false
            guard fm.fileExists(atPath: s, isDirectory: &childIsDir) else { continue }
            if childIsDir.boolValue {
                migrateDirNoSymlink(from: s, to: d, isSymbolicLink: isSymbolicLink, isRegularFile: isRegularFile, depth: depth + 1)
            } else if isRegularFile(s) && !fm.fileExists(atPath: d) {
                try? fm.copyItem(atPath: s, toPath: d)
            }
        }
    }

    static func cleanupLegacySiblingPluginDirs(
        pluginDir: String,
        stopDaemon: (String) -> Void,
        isDangerousRoot: (String) -> Bool,
        isSymbolicLink: (String) -> Bool,
        isValidConfig: (String) -> Bool,
        isRegularFile: (String) -> Bool,
        clearReadOnly: (String) -> Void,
        onCleaned: (String) -> Void
    ) {
        guard !pluginDir.isEmpty else { return }
        let fm = FileManager.default
        let normPlugin = URL(fileURLWithPath: pluginDir).standardizedFileURL.path
        let parent = (normPlugin as NSString).deletingLastPathComponent
        guard !parent.isEmpty else { return }
        for legacyName in ["obsidian-prism", "antigravity-prism"] {
            let legacyDir = (parent as NSString).appendingPathComponent(legacyName)
            guard legacyDir != normPlugin, fm.fileExists(atPath: legacyDir), !isDangerousRoot(legacyDir), !isSymbolicLink(legacyDir) else { continue }
            stopDaemon(legacyDir)
            let legacyCfg = (legacyDir as NSString).appendingPathComponent("config.json")
            let targetCfg = (normPlugin as NSString).appendingPathComponent("config.json")
            if isValidConfig(legacyCfg) && !fm.fileExists(atPath: targetCfg) && !isSymbolicLink(targetCfg) {
                try? fm.copyItem(atPath: legacyCfg, toPath: targetCfg)
            }
            for extra in ["project-partitions.json", "custom.css"] {
                let s = (legacyDir as NSString).appendingPathComponent(extra)
                let d = (normPlugin as NSString).appendingPathComponent(extra)
                if isRegularFile(s) && !fm.fileExists(atPath: d) && !isSymbolicLink(d) {
                    try? fm.copyItem(atPath: s, toPath: d)
                }
            }
            for sub in ["wallpapers", "backups"] {
                let s = (legacyDir as NSString).appendingPathComponent(sub)
                let d = (normPlugin as NSString).appendingPathComponent(sub)
                if fm.fileExists(atPath: s) && !isSymbolicLink(s) && !isDangerousRoot(s) && !isDangerousRoot(d) {
                    migrateDirNoSymlink(from: s, to: d, isSymbolicLink: isSymbolicLink, isRegularFile: isRegularFile)
                }
            }
            clearReadOnly(legacyDir)
            if (try? fm.removeItem(atPath: legacyDir)) != nil {
                onCleaned(legacyDir)
            }
        }
    }

    static func purgeLegacyAndCompileCache(
        cfgDir: String,
        geminiRoot: String,
        exactFiles: [String],
        normalizePrefix: (String) -> String,
        isDangerousRoot: (String) -> Bool,
        isSymbolicLink: (String) -> Bool,
        hasSymlinkInChain: (String, String) -> Bool
    ) {
        let fm = FileManager.default
        if !cfgDir.isEmpty && fm.fileExists(atPath: cfgDir) && !isSymbolicLink(cfgDir) {
            for name in exactFiles {
                let leg = name.replacingOccurrences(of: "agy-prism-studio-", with: "obsidian-prism-")
                let fp = (cfgDir as NSString).appendingPathComponent(leg)
                if fm.fileExists(atPath: fp) && !isSymbolicLink(fp) { try? fm.removeItem(atPath: fp) }
            }
            if let entries = try? fm.contentsOfDirectory(atPath: cfgDir) {
                for name in entries where name.hasPrefix("obsidian-prism-sidebar.json.v1") && name.hasSuffix(".bak") {
                    let fp = (cfgDir as NSString).appendingPathComponent(name)
                    if !isSymbolicLink(fp) { try? fm.removeItem(atPath: fp) }
                }
            }
        }
        if !geminiRoot.isEmpty {
            let normGRoot = normalizePrefix(geminiRoot)
            let agDir = (geminiRoot as NSString).appendingPathComponent("antigravity")
            let pluginSidecarDir = normalizePrefix((agDir as NSString).appendingPathComponent("sidecar_data/agy-prism-studio"))
            let aiProfilesPath = (pluginSidecarDir as NSString).appendingPathComponent("ai-profiles.json")
            var aiIsDir: ObjCBool = false
            if fm.fileExists(atPath: aiProfilesPath, isDirectory: &aiIsDir),
               !aiIsDir.boolValue,
               !isDangerousRoot(aiProfilesPath),
               !hasSymlinkInChain(aiProfilesPath, normGRoot),
               !isSymbolicLink(aiProfilesPath) {
                try? fm.removeItem(atPath: aiProfilesPath)
            }
            for rel in [
                "sidecar_data/agy-prism-studio/thought-translator",
                "sidecar_data/agy-prism-studio/compile-cache",
                "sidecar_data/obsidian-prism",
            ] {
                let d = normalizePrefix((agDir as NSString).appendingPathComponent(rel))
                if fm.fileExists(atPath: d) && !isDangerousRoot(d) && !hasSymlinkInChain(d, normGRoot) && !isSymbolicLink(d) {
                    try? fm.removeItem(atPath: d)
                }
            }
            if fm.fileExists(atPath: pluginSidecarDir) &&
               !isDangerousRoot(pluginSidecarDir) &&
               !hasSymlinkInChain(pluginSidecarDir, normGRoot) &&
               !isSymbolicLink(pluginSidecarDir) {
                _ = rmdir(pluginSidecarDir)
            }
        }
    }
}
