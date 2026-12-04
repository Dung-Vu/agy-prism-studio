import Cocoa
import Foundation
#if canImport(Darwin)
import Darwin
#endif

final class InstallerOptions {
    var uninstall = false
    var silent = false
    var popup = false
    var statusOnly = false
    var noAutostart = false
    var noKillLegacy = false
    var noNativeDaemon = false
    var noRelaunchPrompt = false
    var noAutoRelaunch = false
    var purgeData = false
    var createLauncher = true
    var explicitLauncherFlag = false
    var installDir: String?
    var pluginDir: String?
    var launcherDir: String?
    var lang: String?
    var cdpPort: Int?
    var outFile: String?
}

struct AntigravityDetectResult {
    var appPath: String?
    var version: String?
    var isRunning = false
}

final class OperationResult {
    var ok = false
    var mode = "install"
    var headline = ""
    var detail = ""
    var installDir = ""
    var pluginDir = ""
    var nativePluginDeployed = false
    var nativeDaemonStarted = false
    var bareHostDetected = false
    var launcherCreated = false
    var launcherRemoved = false
    var launcherPath: String?
    var antigravityApp: String?
    var antigravityVersion: String?
    var cdpPort: Int?
    var injectedPages: [String] = []
    var preservedExistingConfig = false
    var configSummary = ""
    var warnings: [String] = []
}

enum InstallerCore {
    static let launchAgentLabel = "io.github.dung-vu.agy-prism-studio"
    static let legacyLaunchAgentLabel = "io.github.rmvdesi.obsidian-prism"
    static let launchAgentFileName = "io.github.dung-vu.agy-prism-studio.plist"
    static let legacyLaunchAgentFileName = "io.github.rmvdesi.obsidian-prism.plist"
    static let watcherExeName = "agy-prism-studio-watcher"
    static let legacyWatcherExeName = "obsidian-prism-watcher"
    static let selfInstalledExeName = "agy-prism-studio-installer"
    static let launcherBundleName = "Antigravity Prism.app"
    static let launcherBundleId = "io.github.dung-vu.agy-prism-studio.launcher"
    static let legacyLauncherBundleId = "io.github.rmvdesi.obsidian-prism.launcher"
    static let launcherMarkerRelPath = "Contents/Resources/.agy-prism-studio-launcher"
    static let legacyLauncherMarkerRelPath = "Contents/Resources/.obsidian-prism-launcher"

    static func getDefaultInstallDir() -> String {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return (home as NSString).appendingPathComponent("Library/Application Support/agy-prism-studio")
    }

    static func resolveNativePluginDir(opts: InstallerOptions, resolvedInstallDir: String) -> String {
        if let explicitPlugin = opts.pluginDir, !explicitPlugin.isEmpty {
            return URL(fileURLWithPath: explicitPlugin).standardizedFileURL.path
        }
        if let envOverride = ProcessInfo.processInfo.environment["AG_PRISM_PLUGIN_DIR"], !envOverride.isEmpty {
            return CdpHelper.getDefaultNativePluginDir()
        }
        if opts.installDir == nil || opts.installDir?.isEmpty == true {
            return CdpHelper.getDefaultNativePluginDir()
        }
        let parentDir = (resolvedInstallDir as NSString).deletingLastPathComponent
        let baseName = (resolvedInstallDir as NSString).lastPathComponent
        return (parentDir as NSString).appendingPathComponent("\(baseName)-native-plugin")
    }

    static func resolveNativePluginSourceDir(payloadDir: String) -> String? {
        let fm = FileManager.default
        let nested = (payloadDir as NSString).appendingPathComponent("native-plugin")
        if fm.fileExists(atPath: (nested as NSString).appendingPathComponent("plugin.json")) {
            return nested
        }
        let resourcesDir = (payloadDir as NSString).deletingLastPathComponent
        let sibling = (resourcesDir as NSString).appendingPathComponent("native-plugin")
        if fm.fileExists(atPath: (sibling as NSString).appendingPathComponent("plugin.json")) {
            return sibling
        }
        let appBundleDir = ((resourcesDir as NSString).deletingLastPathComponent as NSString).deletingLastPathComponent
        let repoParent = (appBundleDir as NSString).deletingLastPathComponent
        if fm.fileExists(atPath: (repoParent as NSString).appendingPathComponent("plugin.json")) &&
           fm.fileExists(atPath: (repoParent as NSString).appendingPathComponent("sidecars/daemon/main.mjs")) {
            return repoParent
        }
        return nil
    }

    private static func matchesExactCommandPath(_ normalizedCmd: String, exactPath: String) -> Bool {
        guard !normalizedCmd.isEmpty, !exactPath.isEmpty else { return false }
        var searchStart = normalizedCmd.startIndex
        while searchStart < normalizedCmd.endIndex,
              let range = normalizedCmd.range(of: exactPath, range: searchStart..<normalizedCmd.endIndex) {
            let leftOk: Bool
            if range.lowerBound == normalizedCmd.startIndex {
                leftOk = true
            } else {
                let prev = normalizedCmd[normalizedCmd.index(before: range.lowerBound)]
                leftOk = prev.isWhitespace || prev == "\"" || prev == "'" || prev == "="
            }
            let rightOk: Bool
            if range.upperBound == normalizedCmd.endIndex {
                rightOk = true
            } else {
                let next = normalizedCmd[range.upperBound]
                rightOk = next.isWhitespace || next == "\"" || next == "'" || next == "," || next == ";"
            }
            if leftOk && rightOk {
                return true
            }
            searchStart = normalizedCmd.index(after: range.lowerBound)
        }
        return false
    }

    private static func extractExecutableBasename(rawCommand: String, pid: Int32) -> String {
        let psComm = runProcessSync(executable: "/bin/ps", arguments: ["-p", "\(pid)", "-o", "comm="])
        let commTrimmed = psComm.stdout
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
        if !commTrimmed.isEmpty {
            return (commTrimmed as NSString).lastPathComponent.lowercased()
        }
        let trimmed = rawCommand.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "" }
        var argv0 = ""
        if let firstChar = trimmed.first, firstChar == "\"" || firstChar == "'" {
            let rest = trimmed.dropFirst()
            if let endIdx = rest.firstIndex(of: firstChar) {
                argv0 = String(rest[..<endIdx])
            } else {
                argv0 = String(rest)
            }
        } else {
            let lower = trimmed.lowercased()
            let knownMacOsMarkers = [
                "/contents/macos/antigravity helper (plugin)",
                "/contents/macos/antigravity helper",
                "/contents/macos/antigravity",
            ]
            var matchedMarker: String? = nil
            for marker in knownMacOsMarkers {
                if let r = lower.range(of: marker),
                   r.upperBound == lower.endIndex || lower[r.upperBound].isWhitespace {
                    matchedMarker = String(lower[..<r.upperBound])
                    break
                }
            }
            if let found = matchedMarker {
                argv0 = found
            } else if let wsIdx = trimmed.firstIndex(where: { $0.isWhitespace }) {
                argv0 = String(trimmed[..<wsIdx])
            } else {
                argv0 = trimmed
            }
        }
        let cleaned = argv0.trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
        return (cleaned as NSString).lastPathComponent.lowercased()
    }

    static func stopNativeDaemonInDir(_ pluginDir: String, log: ((String) -> Void)?) {
        guard !pluginDir.isEmpty, FileManager.default.fileExists(atPath: pluginDir) else { return }
        let selfPid = getpid()
        let parentPid = getppid()
        var stoppedPids = Set<Int32>()
        if let pid = CdpHelper.readNativeDaemonPid(pluginDir: pluginDir), pid > 0, pid != selfPid, pid != parentPid {
            if CdpHelper.isExpectedDaemonProcess(pid: pid, pluginDir: pluginDir) && terminatePid(pid) {
                stoppedPids.insert(pid)
                log?(InstallerI18n.tr(
                    "Đã dừng daemon nền cục bộ (PID \(pid))",
                    "Stopped local background daemon (PID \(pid))"))
            }
        }
        // Clean orphan daemons targeting this pluginDir entry script (exact path + argv[0] allowlist, excluding self/parent).
        let rawStdDir = URL(fileURLWithPath: pluginDir).standardizedFileURL.path
        let stdDirClean = (rawStdDir.count > 1 && rawStdDir.hasSuffix("/")) ? String(rawStdDir.dropLast()) : rawStdDir
        let sysNormDir = normalizeSystemRootPrefix(pluginDir)
        var dirCandidates: [String] = []
        if !stdDirClean.isEmpty {
            dirCandidates.append(stdDirClean.lowercased())
        }
        let sysNormLower = sysNormDir.lowercased()
        if !sysNormLower.isEmpty && !dirCandidates.contains(sysNormLower) {
            dirCandidates.append(sysNormLower)
        }
        if !dirCandidates.isEmpty {
            var exactEntries: [String] = []
            for base in dirCandidates {
                exactEntries.append(base + "/sidecars/daemon/main.mjs")
                exactEntries.append(base + "/daemon/main.mjs")
                exactEntries.append(base + "/watch.js")
            }
            let allowedBasenames: Set<String> = [
                "node",
                "antigravity",
                "antigravity helper",
                "antigravity helper (plugin)",
                "electron",
                "agy",
            ]
            let ps = runProcessSync(executable: "/bin/ps", arguments: ["-ax", "-o", "pid=,command="])
            for rawLine in ps.stdout.components(separatedBy: CharacterSet.newlines) {
                let line = rawLine.trimmingCharacters(in: .whitespaces)
                if line.isEmpty { continue }
                let parts = line.split(maxSplits: 1, omittingEmptySubsequences: true, whereSeparator: { $0.isWhitespace })
                guard parts.count == 2,
                      let pid = Int32(parts[0]),
                      pid > 0,
                      pid != selfPid,
                      pid != parentPid,
                      !stoppedPids.contains(pid) else { continue }
                let rawCmd = String(parts[1])
                let cmd = rawCmd.replacingOccurrences(of: "\\", with: "/").lowercased()
                if cmd.contains("--type=") { continue }
                let matchesExactEntry = exactEntries.contains { matchesExactCommandPath(cmd, exactPath: $0) }
                guard matchesExactEntry else { continue }
                let exeBasename = extractExecutableBasename(rawCommand: rawCmd, pid: pid)
                guard allowedBasenames.contains(exeBasename) else { continue }
                if exeBasename == "antigravity" {
                    let hasDaemonFeature = cmd.contains("--root ") || cmd.contains("sidecar_sdk") || cmd.contains("--import=")
                    if !hasDaemonFeature { continue }
                }
                if terminatePid(pid) {
                    stoppedPids.insert(pid)
                    log?(InstallerI18n.tr(
                        "Đã dọn dẹp daemon nền còn sót lại (PID \(pid))",
                        "Cleaned up lingering background daemon (PID \(pid))"))
                }
            }
        }
        let pidFile = (pluginDir as NSString).appendingPathComponent(".daemon.pid")
        if !isSymbolicLink(pidFile) {
            clearReadOnlyPermissionsNoSymlink(pidFile)
            try? FileManager.default.removeItem(atPath: pidFile)
        }
    }

    static func shouldCleanHostLaunchAgent(installDir: String) -> Bool {
        let defaultDir = URL(fileURLWithPath: getDefaultInstallDir()).standardizedFileURL.path
        let normalizedDir = URL(fileURLWithPath: installDir).standardizedFileURL.path
        if normalizedDir == defaultDir {
            return true
        }
        let plistPath = getLaunchAgentPlistPath()
        if let content = try? String(contentsOfFile: plistPath, encoding: .utf8),
           content.contains(normalizedDir) {
            return true
        }
        return false
    }

    static func getLaunchAgentPlistPath() -> String {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return ((home as NSString).appendingPathComponent("Library/LaunchAgents") as NSString)
            .appendingPathComponent(launchAgentFileName)
    }

    static func resolvePayloadDir() -> String? {
        let fm = FileManager.default
        if let resPath = Bundle.main.resourcePath {
            let p = (resPath as NSString).appendingPathComponent("payload")
            if fm.fileExists(atPath: (p as NSString).appendingPathComponent("manifest.json")) {
                return p
            }
        }
        let execPath = resolvedSelfExecutablePath()
        let execDir = (execPath as NSString).deletingLastPathComponent
        let contentsDir = (execDir as NSString).deletingLastPathComponent
        let relPayload = ((contentsDir as NSString).appendingPathComponent("Resources") as NSString)
            .appendingPathComponent("payload")
        if fm.fileExists(atPath: (relPayload as NSString).appendingPathComponent("manifest.json")) {
            return relPayload
        }
        return nil
    }

    static func resolveWatcherBinarySource() -> String? {
        let fm = FileManager.default
        if let execPath = Bundle.main.executablePath {
            let dir = (execPath as NSString).deletingLastPathComponent
            let candidate = (dir as NSString).appendingPathComponent(watcherExeName)
            if fm.fileExists(atPath: candidate) { return candidate }
        }
        let selfPath = resolvedSelfExecutablePath()
        let selfDir = (selfPath as NSString).deletingLastPathComponent
        let sibling = (selfDir as NSString).appendingPathComponent(watcherExeName)
        if fm.fileExists(atPath: sibling) { return sibling }
        return nil
    }

    static func resolvedSelfExecutablePath() -> String {
        if let p = Bundle.main.executablePath, !p.isEmpty {
            return URL(fileURLWithPath: p).standardizedFileURL.path
        }
        let arg0 = CommandLine.arguments.first ?? ""
        return URL(fileURLWithPath: arg0).standardizedFileURL.path
    }

    @discardableResult
    static func runProcessSync(executable: String, arguments: [String]) -> (code: Int32, stdout: String) {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: executable)
        proc.arguments = arguments
        let outPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = FileHandle.nullDevice
        proc.standardInput = FileHandle.nullDevice
        do {
            try proc.run()
            let data = outPipe.fileHandleForReading.readDataToEndOfFile()
            proc.waitUntilExit()
            let str = String(data: data, encoding: .utf8) ?? ""
            return (proc.terminationStatus, str)
        } catch {
            return (-1, "")
        }
    }

    static func detectAntigravityDesktop() -> AntigravityDetectResult {
        var res = AntigravityDetectResult()
        let running = NSWorkspace.shared.runningApplications
        for app in running {
            let bundleName = app.bundleURL?.lastPathComponent.lowercased() ?? ""
            let locName = app.localizedName?.lowercased() ?? ""
            let exeName = app.executableURL?.lastPathComponent.lowercased() ?? ""
            if bundleName == "antigravity.app" || locName == "antigravity" || exeName == "antigravity" {
                res.isRunning = true
                if let url = app.bundleURL {
                    res.appPath = url.path
                    break
                }
            }
        }

        let fm = FileManager.default
        if res.appPath == nil {
            let home = fm.homeDirectoryForCurrentUser.path
            let candidates = [
                "/Applications/Antigravity.app",
                (home as NSString).appendingPathComponent("Applications/Antigravity.app"),
            ]
            for path in candidates {
                if fm.fileExists(atPath: path) {
                    res.appPath = path
                    break
                }
            }
        }

        if let appPath = res.appPath {
            let plistPath = ((appPath as NSString).appendingPathComponent("Contents") as NSString)
                .appendingPathComponent("Info.plist")
            if let dict = NSDictionary(contentsOfFile: plistPath) {
                if let shortVer = dict["CFBundleShortVersionString"] as? String, !shortVer.isEmpty {
                    res.version = shortVer
                } else if let ver = dict["CFBundleVersion"] as? String, !ver.isEmpty {
                    res.version = ver
                }
            }
        }
        return res
    }

    static func unloadLaunchAgent() {
        let uid = getuid()
        let agentsDir = (getLaunchAgentPlistPath() as NSString).deletingLastPathComponent
        for (lbl, file) in [(launchAgentLabel, launchAgentFileName), (legacyLaunchAgentLabel, legacyLaunchAgentFileName)] {
            let plistPath = (agentsDir as NSString).appendingPathComponent(file)
            _ = runProcessSync(executable: "/bin/launchctl", arguments: ["bootout", "gui/\(uid)/\(lbl)"])
            if FileManager.default.fileExists(atPath: plistPath) {
                _ = runProcessSync(executable: "/bin/launchctl", arguments: ["unload", "-w", plistPath])
            }
        }
    }

    private static func terminatePid(_ pid: Int32) -> Bool {
        guard pid > 0, pid != getpid(), pid != getppid() else { return false }
        guard kill(pid, 0) == 0 else { return false }
        _ = kill(pid, SIGTERM)
        let deadline = Date().addingTimeInterval(2.0)
        while Date() < deadline {
            if kill(pid, 0) != 0 { return true }
            Thread.sleep(forTimeInterval: 0.05)
        }
        if kill(pid, 0) == 0 {
            _ = kill(pid, SIGKILL)
            Thread.sleep(forTimeInterval: 0.1)
        }
        return true
    }

    static func stopWatcherInDir(_ dir: String, noAutostart: Bool, log: ((String) -> Void)?) {
        let fm = FileManager.default
        if !noAutostart {
            unloadLaunchAgent()
        }
        guard fm.fileExists(atPath: dir) else { return }

        let pidFile = (dir as NSString).appendingPathComponent(".watch.pid")
        if !isSymbolicLink(pidFile) {
            if let pidStr = try? String(contentsOfFile: pidFile, encoding: .utf8),
               let pid = Int32(pidStr.trimmingCharacters(in: .whitespacesAndNewlines)),
               pid > 0 {
                if CdpHelper.isExpectedDaemonProcess(pid: pid) && terminatePid(pid) {
                    log?(InstallerI18n.tr(
                        "Đã dừng tiến trình Watcher đang chạy (PID \(pid))",
                        "Stopped running watcher process (PID \(pid))"))
                }
            }
            if fm.fileExists(atPath: pidFile) {
                clearReadOnlyPermissionsNoSymlink(pidFile)
                try? fm.removeItem(atPath: pidFile)
            }
        }

        let rawStdDir = URL(fileURLWithPath: dir).standardizedFileURL.path
        let stdDirClean = (rawStdDir.count > 1 && rawStdDir.hasSuffix("/")) ? String(rawStdDir.dropLast()) : rawStdDir
        let sysNormDir = normalizeSystemRootPrefix(dir)
        var dirCandidates: [String] = []
        if !stdDirClean.isEmpty {
            dirCandidates.append(stdDirClean.lowercased())
        }
        let sysNormLower = sysNormDir.lowercased()
        if !sysNormLower.isEmpty && !dirCandidates.contains(sysNormLower) {
            dirCandidates.append(sysNormLower)
        }
        let watcherNamesLower = [watcherExeName.lowercased(), legacyWatcherExeName.lowercased()]
        let ps = runProcessSync(executable: "/bin/ps", arguments: ["-ax", "-o", "pid=,command="])
        for rawLine in ps.stdout.components(separatedBy: CharacterSet.newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            let parts = line.split(maxSplits: 1, omittingEmptySubsequences: true, whereSeparator: { $0.isWhitespace })
            guard parts.count == 2, let pid = Int32(parts[0]) else { continue }
            let cmd = String(parts[1]).replacingOccurrences(of: "\\", with: "/").lowercased()
            let matchesWatcher = dirCandidates.contains { base in
                watcherNamesLower.contains { wName in
                    let expectedExe = (base == "/" ? "" : base) + "/" + wName
                    return matchesExactCommandPath(cmd, exactPath: expectedExe) ||
                        (cmd.contains(wName) && cmd.contains("--dir") && matchesExactCommandPath(cmd, exactPath: base))
                }
            }
            if matchesWatcher {
                _ = terminatePid(pid)
            }
        }
    }

    static func stopLegacyNodeWatchers(log: ((String) -> Void)?) {
        let ps = runProcessSync(executable: "/bin/ps", arguments: ["-ax", "-o", "pid=,command="])
        for rawLine in ps.stdout.components(separatedBy: CharacterSet.newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            let parts = line.split(maxSplits: 1, omittingEmptySubsequences: true, whereSeparator: { $0.isWhitespace })
            guard parts.count == 2, let pid = Int32(parts[0]) else { continue }
            let cmd = String(parts[1]).lowercased()
            if cmd.contains("node") &&
                (cmd.contains("agy-prism-studio") || cmd.contains("obsidian-prism") || cmd.contains("agy-claude-style")) &&
                cmd.contains("inject.js") &&
                cmd.contains("--watch") {
                if terminatePid(pid) {
                    log?(InstallerI18n.tr(
                        "Đã thay thế tiến trình Watcher Node cũ (PID \(pid))",
                        "Replaced legacy Node watcher process (PID \(pid))"))
                }
            }
        }
    }

    private static func xmlEscape(_ s: String) -> String {
        return s
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "'", with: "&apos;")
    }

    static func registerLaunchAgent(installDir: String, pluginDir: String, cdpPort: Int?, noNativeDaemon: Bool = false, noRelaunchPrompt: Bool = false, noAutoRelaunch: Bool = false, lang: String? = nil) throws {
        let plistPath = getLaunchAgentPlistPath()
        let launchAgentsDir = (plistPath as NSString).deletingLastPathComponent
        try FileManager.default.createDirectory(atPath: launchAgentsDir, withIntermediateDirectories: true, attributes: nil)

        let watcherExe = (installDir as NSString).appendingPathComponent(watcherExeName)
        let args = [watcherExe] + CdpHelper.buildWatcherWatchArgs(
            installDir: installDir,
            pluginDir: pluginDir,
            cdpPort: cdpPort,
            noNativeDaemon: noNativeDaemon,
            noRelaunchPrompt: noRelaunchPrompt,
            noAutoRelaunch: noAutoRelaunch,
            lang: lang
        )
        let argsXml = args.map { "    <string>\(xmlEscape($0))</string>" }.joined(separator: "\n")
        let outLog = (installDir as NSString).appendingPathComponent("launchd.out.log")
        let errLog = (installDir as NSString).appendingPathComponent("launchd.err.log")

        let plistContent = """
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
        <plist version="1.0">
        <dict>
          <key>Label</key>
          <string>\(xmlEscape(launchAgentLabel))</string>
          <key>ProgramArguments</key>
          <array>
        \(argsXml)
          </array>
          <key>WorkingDirectory</key>
          <string>\(xmlEscape(installDir))</string>
          <key>LimitLoadToSessionType</key>
          <string>Aqua</string>
          <key>ProcessType</key>
          <string>Background</string>
          <key>RunAtLoad</key>
          <true/>
          <key>KeepAlive</key>
          <true/>
          <key>StandardOutPath</key>
          <string>\(xmlEscape(outLog))</string>
          <key>StandardErrorPath</key>
          <string>\(xmlEscape(errLog))</string>
        </dict>
        </plist>
        """
        try plistContent.write(toFile: plistPath, atomically: true, encoding: .utf8)

        let uid = getuid()
        _ = runProcessSync(executable: "/bin/launchctl", arguments: ["bootout", "gui/\(uid)/\(launchAgentLabel)"])
        let bootRes = runProcessSync(executable: "/bin/launchctl", arguments: ["bootstrap", "gui/\(uid)", plistPath])
        if bootRes.code != 0 {
            _ = runProcessSync(executable: "/bin/launchctl", arguments: ["load", "-w", plistPath])
        }
    }

    private static func spawnWatcherDirectly(installDir: String, pluginDir: String, cdpPort: Int?, noNativeDaemon: Bool = false, noRelaunchPrompt: Bool = false, noAutoRelaunch: Bool = false, lang: String? = nil) throws {
        let watcherExe = (installDir as NSString).appendingPathComponent(watcherExeName)
        let args = CdpHelper.buildWatcherWatchArgs(
            installDir: installDir,
            pluginDir: pluginDir,
            cdpPort: cdpPort,
            noNativeDaemon: noNativeDaemon,
            noRelaunchPrompt: noRelaunchPrompt,
            noAutoRelaunch: noAutoRelaunch,
            lang: lang
        )
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: watcherExe)
        proc.arguments = args
        proc.currentDirectoryURL = URL(fileURLWithPath: installDir)
        proc.standardInput = FileHandle.nullDevice
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        try proc.run()
    }

    private static func clearReadOnlyPermissionsNoSymlink(_ path: String, depth: Int = 0) {
        guard depth <= 16, !path.isEmpty, !isSymbolicLink(path) else { return }
        let fm = FileManager.default
        guard let attrs = try? fm.attributesOfItem(atPath: path) else { return }
        let ftype = attrs[.type] as? FileAttributeType
        if ftype == .typeDirectory {
            if let perms = (attrs[.posixPermissions] as? NSNumber)?.intValue, (perms & 0o700) != 0o700 {
                try? fm.setAttributes([.posixPermissions: perms | 0o700], ofItemAtPath: path)
            }
            if let entries = try? fm.contentsOfDirectory(atPath: path) {
                for name in entries {
                    let child = (path as NSString).appendingPathComponent(name)
                    clearReadOnlyPermissionsNoSymlink(child, depth: depth + 1)
                }
            }
        } else if ftype == .typeRegular {
            if let perms = (attrs[.posixPermissions] as? NSNumber)?.intValue, (perms & 0o200) == 0 {
                try? fm.setAttributes([.posixPermissions: perms | 0o600], ofItemAtPath: path)
            }
        }
    }

    private static func copyItemSafelyWithRetry(from src: String, to dest: String) throws {
        if isSymbolicLink(src) {
            throw CdpError(InstallerI18n.tr(
                "Đường dẫn nguồn là liên kết tượng trưng; từ chối sao chép: \(src)",
                "Source path is a symbolic link; copy refused: \(src)"))
        }
        let destParent = (dest as NSString).deletingLastPathComponent
        if !destParent.isEmpty && isSymbolicLink(destParent) {
            throw CdpError(InstallerI18n.tr(
                "Thư mục cha đích là liên kết tượng trưng; từ chối ghi đè: \(destParent)",
                "Destination parent directory is a symbolic link; overwrite refused: \(destParent)"))
        }
        if isSymbolicLink(dest) {
            throw CdpError(InstallerI18n.tr(
                "Đường dẫn đích là liên kết tượng trưng; từ chối ghi đè: \(dest)",
                "Destination path is a symbolic link; overwrite refused: \(dest)"))
        }
        let fm = FileManager.default
        let backoffs: [TimeInterval] = [0.06, 0.12, 0.25, 0.4]
        var lastError: Error? = nil
        for attempt in 0...backoffs.count {
            let tmpPath = "\(dest).tmp.\(getpid()).\(UUID().uuidString)"
            var copiedTmp = false
            do {
                if isSymbolicLink(dest) {
                    throw CdpError(InstallerI18n.tr(
                        "Đường dẫn đích là liên kết tượng trưng; từ chối ghi đè: \(dest)",
                        "Destination path is a symbolic link; overwrite refused: \(dest)"))
                }
                if isSymbolicLink(tmpPath) {
                    throw CdpError(InstallerI18n.tr(
                        "Đường dẫn tạm đích là liên kết tượng trưng; từ chối ghi: \(tmpPath)",
                        "Temporary destination is a symbolic link; write refused: \(tmpPath)"))
                }
                var srcIsDir: ObjCBool = false
                guard fm.fileExists(atPath: src, isDirectory: &srcIsDir) else {
                    throw CdpError(InstallerI18n.tr(
                        "Tệp nguồn không tồn tại: \(src)",
                        "Source file does not exist: \(src)"))
                }
                // Copy to a same-dir unique temp path first, then replace atomically so failure never loses target.
                try fm.copyItem(atPath: src, toPath: tmpPath)
                copiedTmp = true

                var destIsDir: ObjCBool = false
                let destExists = fm.fileExists(atPath: dest, isDirectory: &destIsDir)
                if !destExists {
                    if isSymbolicLink(dest) {
                        throw CdpError(InstallerI18n.tr(
                            "Đường dẫn đích là liên kết tượng trưng; từ chối ghi đè: \(dest)",
                            "Destination path is a symbolic link; overwrite refused: \(dest)"))
                    }
                    if rename(tmpPath, dest) != 0 {
                        try fm.moveItem(atPath: tmpPath, toPath: dest)
                    }
                    return
                }

                if !srcIsDir.boolValue && !destIsDir.boolValue {
                    if isSymbolicLink(dest) {
                        throw CdpError(InstallerI18n.tr(
                            "Đường dẫn đích là liên kết tượng trưng; từ chối ghi đè: \(dest)",
                            "Destination path is a symbolic link; overwrite refused: \(dest)"))
                    }
                    if rename(tmpPath, dest) == 0 {
                        return
                    }
                }

                // Fall back to rollbackable .old two-stage swap when dir or rename is blocked.
                clearReadOnlyPermissionsNoSymlink(dest)
                if isSymbolicLink(dest) {
                    throw CdpError(InstallerI18n.tr(
                        "Đường dẫn đích là liên kết tượng trưng; từ chối ghi đè: \(dest)",
                        "Destination path is a symbolic link; overwrite refused: \(dest)"))
                }
                let backupPath = "\(dest).old.\(getpid()).\(UUID().uuidString)"
                var movedOld = false
                do {
                    try fm.moveItem(atPath: dest, toPath: backupPath)
                    movedOld = true
                    try fm.moveItem(atPath: tmpPath, toPath: dest)
                    try? fm.removeItem(atPath: backupPath)
                    return
                } catch {
                    if movedOld && fm.fileExists(atPath: backupPath) && !fm.fileExists(atPath: dest) {
                        try? fm.moveItem(atPath: backupPath, toPath: dest)
                    }
                    throw error
                }
            } catch {
                if copiedTmp && fm.fileExists(atPath: tmpPath) {
                    try? fm.removeItem(atPath: tmpPath)
                }
                if error is CdpError { throw error }
                lastError = error
                if attempt < backoffs.count {
                    Thread.sleep(forTimeInterval: backoffs[attempt])
                }
            }
        }
        if let err = lastError {
            throw err
        }
    }

    private static func copyNativePluginAssets(from srcRoot: String, to pluginDir: String, preserveConfig: Bool, relPrefix: String = "", protectedPaths: [String] = InstallManifestHelper.defaultProtectedUserPaths) throws {
        let fm = FileManager.default
        if isSymbolicLink(pluginDir) { throw CdpError(InstallerI18n.tr("Thư mục plugin là liên kết tượng trưng; từ chối ghi: \(pluginDir)", "Plugin directory is a symbolic link; write refused: \(pluginDir)")) }
        if fm.fileExists(atPath: pluginDir) { clearReadOnlyPermissionsNoSymlink(pluginDir) }
        try fm.createDirectory(atPath: pluginDir, withIntermediateDirectories: true, attributes: nil)
        for name in try fm.contentsOfDirectory(atPath: srcRoot) {
            let rel = relPrefix.isEmpty ? name : "\(relPrefix)/\(name)"
            if InstallManifestHelper.shouldSkipNativeAsset(name, relPath: rel) { continue }
            let src = (srcRoot as NSString).appendingPathComponent(name)
            let dest = (pluginDir as NSString).appendingPathComponent(name)
            if isSymbolicLink(src) { throw CdpError(InstallerI18n.tr("Mục nguồn plugin là liên kết tượng trưng; từ chối triển khai: \(src)", "Plugin source entry is a symbolic link; deployment refused: \(src)")) }
            if isSymbolicLink(dest) { throw CdpError(InstallerI18n.tr("Đường dẫn đích plugin là liên kết tượng trưng; từ chối ghi đè: \(dest)", "Plugin target path is a symbolic link; overwrite refused: \(dest)")) }
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: src, isDirectory: &isDir) else { continue }
            if preserveConfig && fm.fileExists(atPath: dest) && InstallManifestHelper.isProtectedUserPath(rel, manifestProtectedPaths: protectedPaths) { continue }
            if isDir.boolValue { try copyNativePluginAssets(from: src, to: dest, preserveConfig: preserveConfig, relPrefix: rel, protectedPaths: protectedPaths) }
            else { try copyItemSafelyWithRetry(from: src, to: dest) }
        }
    }

    private static func cleanupLegacyObsidianInstall(installDir: String, cleanAutostart: Bool, migrateConfig: Bool, log: ((String) -> Void)?) {
        let legacyPlist = ((getLaunchAgentPlistPath() as NSString).deletingLastPathComponent as NSString).appendingPathComponent(legacyLaunchAgentFileName)
        InstallManifestHelper.cleanupLegacyObsidianInstall(
            installDir: installDir, defaultInstallDir: getDefaultInstallDir(), cleanAutostart: cleanAutostart,
            migrateConfig: migrateConfig, legacyPlistPath: legacyPlist,
            stopWatcher: { dir, noAuto in stopWatcherInDir(dir, noAutostart: noAuto, log: log) },
            isDangerousRoot: isDangerousRootPath, isSymbolicLink: isSymbolicLink,
            isValidConfig: isValidConfigJsonFile, clearReadOnly: { clearReadOnlyPermissionsNoSymlink($0) })
    }

    private static func cleanupLegacySiblingPluginDir(_ pluginDir: String, log: ((String) -> Void)?) {
        InstallManifestHelper.cleanupLegacySiblingPluginDirs(
            pluginDir: pluginDir, stopDaemon: { stopNativeDaemonInDir($0, log: log) },
            isDangerousRoot: isDangerousRootPath, isSymbolicLink: isSymbolicLink,
            isValidConfig: isValidConfigJsonFile, isRegularFile: isRegularFileNoSymlink,
            clearReadOnly: { clearReadOnlyPermissionsNoSymlink($0) },
            onCleaned: { log?(InstallerI18n.tr("Đã dọn thư mục plugin tạm cũ: \($0)", "Cleaned up legacy temporary plugin directory: \($0)")) })
    }

    // MARK: - Lossless macOS Wrapper Launcher (~/Applications/Antigravity Prism.app)

    static func getDefaultLauncherDir() -> String {
        if let envDir = ProcessInfo.processInfo.environment["AG_PRISM_LAUNCHER_DIR"]?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !envDir.isEmpty {
            return URL(fileURLWithPath: envDir).standardizedFileURL.path
        }
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return (home as NSString).appendingPathComponent("Applications")
    }

    static func resolveLauncherAppPath(opts: InstallerOptions) -> String {
        let baseDir: String
        if let customDir = opts.launcherDir?.trimmingCharacters(in: .whitespacesAndNewlines), !customDir.isEmpty {
            baseDir = URL(fileURLWithPath: customDir).standardizedFileURL.path
        } else {
            baseDir = getDefaultLauncherDir()
        }
        return (baseDir as NSString).appendingPathComponent(launcherBundleName)
    }

    private static func isTempSandboxInstallDir(_ dir: String) -> Bool {
        let norm = normalizeSystemRootPrefix(dir)
        let normTmp = normalizeSystemRootPrefix(NSTemporaryDirectory())
        if norm == "/private/tmp" || norm.hasPrefix("/private/tmp/") {
            return true
        }
        if !normTmp.isEmpty && (norm == normTmp || norm.hasPrefix(normTmp + "/")) {
            return true
        }
        return false
    }

    static func shouldManageHostLauncher(opts: InstallerOptions, installDir: String) -> Bool {
        if opts.launcherDir?.isEmpty == false || opts.explicitLauncherFlag {
            return true
        }
        if let envDir = ProcessInfo.processInfo.environment["AG_PRISM_LAUNCHER_DIR"]?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !envDir.isEmpty {
            return true
        }
        let defaultDir = URL(fileURLWithPath: getDefaultInstallDir()).standardizedFileURL.path
        let normInstall = URL(fileURLWithPath: installDir).standardizedFileURL.path
        if normInstall == defaultDir {
            return true
        }
        return !isTempSandboxInstallDir(normInstall)
    }

    private static func isUnsafeSymlinkPath(_ path: String) -> Bool {
        return isSymbolicLink(path) || CdpHelper.isSymbolicLinkOrUnsafePath(path)
    }

    private static func shellSingleQuote(_ value: String) -> String {
        return "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }

    private static func atomicWriteFileNoFollow(data: Data, toFile path: String, mode: mode_t) throws {
        guard !path.isEmpty else {
            throw CdpError(InstallerI18n.tr("Đường dẫn tệp đích bị trống", "Target file path is empty"))
        }
        let parentDir = (path as NSString).deletingLastPathComponent
        let stopRoot = resolveInstallChainStopRoot(parentDir)
        if hasSymbolicLinkInChain(parentDir, stopRoot: stopRoot) || isUnsafeSymlinkPath(parentDir) {
            throw CdpError(InstallerI18n.tr(
                "Chuỗi thư mục cha đích chứa liên kết tượng trưng hoặc không thể xác minh; từ chối ghi: \(parentDir)",
                "Target parent directory chain contains a symbolic link or cannot be verified; write refused: \(parentDir)"))
        }
        if isUnsafeSymlinkPath(path) {
            throw CdpError(InstallerI18n.tr(
                "Đường dẫn đích là liên kết tượng trưng hoặc không thể xác minh; từ chối ghi: \(path)",
                "Target path is a symbolic link or cannot be verified; write refused: \(path)"))
        }
        let tmpPath = "\(path).tmp.\(getpid()).\(UUID().uuidString)"
        let fd = open(tmpPath, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode)
        if fd < 0 {
            let errCode = errno
            throw CdpError(InstallerI18n.tr(
                "Không thể tạo tệp tạm an toàn \(tmpPath) (errno=\(errCode))",
                "Failed to safely create temporary file \(tmpPath) (errno=\(errCode))"))
        }
        var closed = false
        var committed = false
        defer {
            if !closed { _ = close(fd) }
            if !committed { _ = unlink(tmpPath) }
        }
        if !data.isEmpty {
            try data.withUnsafeBytes { rawBuf in
                guard let baseAddr = rawBuf.baseAddress else { return }
                var totalWritten = 0
                while totalWritten < data.count {
                    let remaining = data.count - totalWritten
                    let written = write(fd, baseAddr.advanced(by: totalWritten), remaining)
                    if written < 0 {
                        if errno == EINTR { continue }
                        let errCode = errno
                        throw CdpError(InstallerI18n.tr(
                            "Ghi tệp tạm thất bại \(tmpPath) (errno=\(errCode))",
                            "Failed to write temporary file \(tmpPath) (errno=\(errCode))"))
                    }
                    if written == 0 {
                        throw CdpError(InstallerI18n.tr(
                            "Ghi chưa đủ dữ liệu khi ghi tệp tạm: \(tmpPath)",
                            "Short write while writing temporary file: \(tmpPath)"))
                    }
                    totalWritten += written
                }
            }
        }
        _ = fchmod(fd, mode)
        _ = fsync(fd)
        let closeRc = close(fd)
        closed = true
        if closeRc != 0 {
            let errCode = errno
            throw CdpError(InstallerI18n.tr(
                "Đóng tệp tạm thất bại \(tmpPath) (errno=\(errCode))",
                "Failed to close temporary file \(tmpPath) (errno=\(errCode))"))
        }
        if isUnsafeSymlinkPath(path) {
            throw CdpError(InstallerI18n.tr(
                "Đường dẫn đích là liên kết tượng trưng hoặc không thể xác minh; từ chối ghi đè: \(path)",
                "Target path is a symbolic link or cannot be verified; overwrite refused: \(path)"))
        }
        if rename(tmpPath, path) != 0 {
            let errCode = errno
            throw CdpError(InstallerI18n.tr(
                "Thay thế nguyên tử tệp đích thất bại \(path) (errno=\(errCode))",
                "Failed to atomically replace target file \(path) (errno=\(errCode))"))
        }
        committed = true
    }

    static func isManagedLauncherBundle(at appPath: String) -> Bool {
        return InstallManifestHelper.isManagedLauncherBundle(
            at: appPath,
            markerRelPaths: [launcherMarkerRelPath, legacyLauncherMarkerRelPath],
            bundleIds: [launcherBundleId, legacyLauncherBundleId],
            isUnsafeSymlink: isUnsafeSymlinkPath,
            isRegularFile: isRegularFileNoSymlink)
    }

    static func generateLauncherInfoPlist(version: String) -> String {
        let safeShort = xmlEscape(version.isEmpty ? "1.0.9-beta.2" : version)
        let numericParts = version.split(separator: "-").first.map(String.init) ?? "1.0.9"
        let safeBundleVer = xmlEscape(numericParts.isEmpty ? "1.0.9" : numericParts)
        return InstallerStrings.buildLauncherInfoPlist(safeShort: safeShort, safeBundleVer: safeBundleVer, safeBundleId: xmlEscape(launcherBundleId))
    }

    static func generateLauncherShellScript(targetApp: String) -> String {
        let normalizedTarget = CdpHelper.normalizeAntigravityAppPath(targetApp)
        let quotedTarget = shellSingleQuote(normalizedTarget)
        let notFoundMsg = InstallerI18n.tr(
            "Không tìm thấy Antigravity.app trong /Applications hoặc ~/Applications.",
            "Antigravity.app was not found in /Applications or ~/Applications.")
        let quotedNotFoundMsg = shellSingleQuote(notFoundMsg)
        let lines: [String] = [
            "#!/bin/sh",
            "set -eu",
            "",
            "# AGY Prism Studio lossless wrapper launcher (never modifies Antigravity.app)",
            "PREFERRED_APP=\(quotedTarget)",
            "",
            "resolve_target_app() {",
            "  if [ -n \"$PREFERRED_APP\" ] && [ -d \"$PREFERRED_APP\" ]; then",
            "    printf '%s\\n' \"$PREFERRED_APP\"",
            "    return 0",
            "  fi",
            "  if [ -d \"/Applications/Antigravity.app\" ]; then",
            "    printf '%s\\n' \"/Applications/Antigravity.app\"",
            "    return 0",
            "  fi",
            "  if [ -d \"$HOME/Applications/Antigravity.app\" ]; then",
            "    printf '%s\\n' \"$HOME/Applications/Antigravity.app\"",
            "    return 0",
            "  fi",
            "  return 1",
            "}",
            "",
            "TARGET_APP=\"$(resolve_target_app || true)\"",
            "if [ -z \"$TARGET_APP\" ]; then",
            "  NOT_FOUND_MSG=\(quotedNotFoundMsg)",
            "  /usr/bin/osascript - \"$NOT_FOUND_MSG\" <<'APPLESCRIPT' >/dev/null 2>&1 || true",
            "on run argv",
            "  display dialog (item 1 of argv) with title \"Antigravity Prism\" buttons {\"OK\"} default button \"OK\"",
            "end run",
            "APPLESCRIPT",
            "  exit 1",
            "fi",
            "",
            "unset ELECTRON_RUN_AS_NODE",
            "",
            "detect_host_state() {",
            "  /bin/ps -ax -o pid=,command= | /usr/bin/awk -v app=\"$TARGET_APP\" '",
            "    BEGIN {",
            "      app_low = tolower(app)",
            "      main_pfx = app_low \"/contents/macos/antigravity\"",
            "      cdp_pid = 0",
            "      bare_pid = 0",
            "    }",
            "    {",
            "      pid = $1",
            "      cmd = $0",
            "      sub(/^[[:space:]]*[0-9]+[[:space:]]+/, \"\", cmd)",
            "      low = tolower(cmd)",
            "      if (index(low, \"--type=\") > 0 || index(low, \"sidecar_sdk\") > 0 || index(low, \"main.mjs\") > 0 || index(low, \"watch.js\") > 0) next",
            "      pos = index(low, main_pfx)",
            "      if (pos == 0) next",
            "      after = substr(low, pos + length(main_pfx), 1)",
            "      if (after != \"\" && after != \" \" && after != \"\\t\" && after != \"\\\"\") next",
            "      if (index(low, \"--remote-debugging-port\") > 0) {",
            "        if (cdp_pid == 0) cdp_pid = pid",
            "      } else {",
            "        if (bare_pid == 0) bare_pid = pid",
            "      }",
            "    }",
            "    END {",
            "      if (cdp_pid > 0) printf \"cdp %s\\n\", cdp_pid",
            "      else if (bare_pid > 0) printf \"bare %s\\n\", bare_pid",
            "      else printf \"none 0\\n\"",
            "    }",
            "  '",
            "}",
            "",
            "list_family_pids() {",
            "  /bin/ps -ax -o pid=,command= | /usr/bin/awk -v app=\"$TARGET_APP\" '",
            "    BEGIN {",
            "      app_low = tolower(app)",
            "      macos_pfx = app_low \"/contents/macos/\"",
            "      fw_pfx = app_low \"/contents/frameworks/\"",
            "    }",
            "    {",
            "      pid = $1",
            "      cmd = $0",
            "      sub(/^[[:space:]]*[0-9]+[[:space:]]+/, \"\", cmd)",
            "      low = tolower(cmd)",
            "      if (index(low, \"sidecars/daemon/main.mjs\") > 0 || index(low, \"/daemon/main.mjs\") > 0 || index(low, \"sidecar_sdk\") > 0 || index(low, \"agy-prism-studio\") > 0 || index(low, \"obsidian-prism\") > 0 || index(low, \"antigravity-prism\") > 0 || index(low, \"agy-claude-style\") > 0 || index(low, \"/watch.js\") > 0) next",
            "      if (index(low, macos_pfx) > 0 || index(low, fw_pfx) > 0) print pid",
            "    }",
            "  '",
            "}",
            "",
            "is_singleton_lock_held() {",
            "  LOCK_PATH=\"$HOME/Library/Application Support/Antigravity/SingletonLock\"",
            "  if [ -L \"$LOCK_PATH\" ]; then",
            "    LINK_DEST=\"$(/usr/bin/readlink \"$LOCK_PATH\" 2>/dev/null || true)\"",
            "    LOCK_PID=\"${LINK_DEST##*-}\"",
            "    case \"$LOCK_PID\" in",
            "      ''|*[!0-9]*) return 0 ;;",
            "      *) /bin/kill -0 \"$LOCK_PID\" 2>/dev/null && return 0 || return 1 ;;",
            "    esac",
            "  fi",
            "  [ -e \"$LOCK_PATH\" ]",
            "}",
            "",
            "STATE_LINE=\"$(detect_host_state || printf 'none 0')\"",
            "HOST_STATE=\"${STATE_LINE%% *}\"",
            "HOST_PID=\"${STATE_LINE#* }\"",
            "",
            "if [ \"$HOST_STATE\" = \"cdp\" ]; then",
            "  exec /usr/bin/open -a \"$TARGET_APP\"",
            "fi",
            "",
            "if [ \"$HOST_STATE\" = \"bare\" ]; then",
            "  LOCALE_HINT=\"${AG_PRISM_LANG:-${LC_ALL:-${LANG:-}}}\"",
            "  if [ -z \"$LOCALE_HINT\" ]; then",
            "    LOCALE_HINT=\"$(/usr/bin/defaults read -g AppleLanguages 2>/dev/null | /usr/bin/head -n 3 | /usr/bin/tr '\\n' ' ' || true)\"",
            "  fi",
            "  case \"$LOCALE_HINT\" in",
            "    *vi*|*VI*)",
            "      PROMPT_BTN=\"Mở lại với Prism\"",
            "      KEEP_BTN=\"Tiếp tục chạy\"",
            "      PROMPT_TITLE=\"Antigravity Prism\"",
            "      PROMPT_MSG=\"$(printf 'Antigravity hiện đang chạy nhưng chưa bật --remote-debugging-port=0.\\n\\nMở lại Antigravity an toàn ngay để bật AGY Prism Studio?')\"",
            "      ;;",
            "    *)",
            "      PROMPT_BTN=\"Relaunch with Prism\"",
            "      KEEP_BTN=\"Keep Running\"",
            "      PROMPT_TITLE=\"Antigravity Prism\"",
            "      PROMPT_MSG=\"$(printf 'Antigravity is currently running without --remote-debugging-port=0.\\n\\nGracefully relaunch Antigravity now to enable AGY Prism Studio?')\"",
            "      ;;",
            "  esac",
            "  USER_CHOICE=\"$(/usr/bin/osascript - \"$PROMPT_MSG\" \"$PROMPT_TITLE\" \"$KEEP_BTN\" \"$PROMPT_BTN\" <<'APPLESCRIPT' 2>/dev/null || true",
            "on run argv",
            "  set msgText to item 1 of argv",
            "  set titleText to item 2 of argv",
            "  set keepBtn to item 3 of argv",
            "  set relaunchBtn to item 4 of argv",
            "  set res to display dialog msgText with title titleText buttons {keepBtn, relaunchBtn} default button relaunchBtn",
            "  return button returned of res",
            "end run",
            "APPLESCRIPT",
            ")\"",
            "  if [ \"$USER_CHOICE\" != \"$PROMPT_BTN\" ]; then",
            "    exec /usr/bin/open -a \"$TARGET_APP\"",
            "  fi",
            "",
            "  APP_BASE=\"$(/usr/bin/basename \"$TARGET_APP\")\"",
            "  if [ \"$TARGET_APP\" = \"/Applications/Antigravity.app\" ] || [ \"$APP_BASE\" = \"Antigravity.app\" ]; then",
            "    /usr/bin/osascript -e 'tell application \"Antigravity\" to quit' >/dev/null 2>&1 || /bin/kill -TERM \"$HOST_PID\" 2>/dev/null || true",
            "  else",
            "    /usr/bin/osascript - \"$TARGET_APP\" <<'APPLESCRIPT' >/dev/null 2>&1 || /bin/kill -TERM \"$HOST_PID\" 2>/dev/null || true",
            "on run argv",
            "  tell application (POSIX file (item 1 of argv) as text) to quit",
            "end run",
            "APPLESCRIPT",
            "  fi",
            "",
            "  WAIT_COUNT=0",
            "  while [ \"$WAIT_COUNT\" -lt 80 ]; do",
            "    ALIVE_PIDS=\"$(list_family_pids || true)\"",
            "    if [ -z \"$ALIVE_PIDS\" ] && ! is_singleton_lock_held; then",
            "      break",
            "    fi",
            "    /bin/sleep 0.12",
            "    WAIT_COUNT=$((WAIT_COUNT + 1))",
            "  done",
            "",
            "  ALIVE_PIDS=\"$(list_family_pids || true)\"",
            "  if [ -n \"$ALIVE_PIDS\" ]; then",
            "    for P in $ALIVE_PIDS; do",
            "      /bin/kill -TERM \"$P\" 2>/dev/null || true",
            "    done",
            "    HARD_COUNT=0",
            "    while [ \"$HARD_COUNT\" -lt 40 ]; do",
            "      ALIVE_PIDS=\"$(list_family_pids || true)\"",
            "      if [ -z \"$ALIVE_PIDS\" ] && ! is_singleton_lock_held; then",
            "        break",
            "      fi",
            "      /bin/sleep 0.1",
            "      HARD_COUNT=$((HARD_COUNT + 1))",
            "    done",
            "  fi",
            "  /bin/sleep 0.5",
            "fi",
            "",
            "exec /usr/bin/open -na \"$TARGET_APP\" --args --remote-debugging-port=0",
        ]
        return lines.joined(separator: "\n") + "\n"
    }

    @discardableResult
    static func createLosslessLauncher(appPath: String, targetApp: String?, version: String, log: ((String) -> Void)?) throws -> String {
        let normAppPath = URL(fileURLWithPath: appPath).standardizedFileURL.path
        let parentDir = (normAppPath as NSString).deletingLastPathComponent
        guard !parentDir.isEmpty else {
            throw CdpError(InstallerI18n.tr("Đường dẫn trình khởi chạy bảo toàn gốc không hợp lệ", "Invalid lossless launcher path"))
        }
        let stopRoot = resolveInstallChainStopRoot(parentDir)
        if hasSymbolicLinkInChain(parentDir, stopRoot: stopRoot) || isUnsafeSymlinkPath(parentDir) {
            throw CdpError(InstallerI18n.tr(
                "Chuỗi thư mục trình khởi chạy chứa liên kết tượng trưng; từ chối tạo: \(parentDir)",
                "Launcher directory chain contains a symbolic link; creation refused: \(parentDir)"))
        }
        if isUnsafeSymlinkPath(normAppPath) {
            throw CdpError(InstallerI18n.tr(
                "Đường dẫn trình khởi chạy đích là liên kết tượng trưng; từ chối ghi đè: \(normAppPath)",
                "Target launcher path is a symbolic link; overwrite refused: \(normAppPath)"))
        }

        let fm = FileManager.default
        if fm.fileExists(atPath: normAppPath) {
            guard isManagedLauncherBundle(at: normAppPath) else {
                throw CdpError(InstallerI18n.tr(
                    "Từ chối ghi đè ứng dụng trùng tên không do AGY Prism Studio quản lý: \(normAppPath)",
                    "Refused to overwrite existing unmanaged app with the same name: \(normAppPath)"))
            }
        }

        try fm.createDirectory(atPath: parentDir, withIntermediateDirectories: true, attributes: nil)
        if hasSymbolicLinkInChain(parentDir, stopRoot: stopRoot) || isUnsafeSymlinkPath(normAppPath) {
            throw CdpError(InstallerI18n.tr(
                "Xác minh thư mục trình khởi chạy thất bại; từ chối ghi: \(normAppPath)",
                "Launcher directory verification failed; write refused: \(normAppPath)"))
        }

        let contentsDir = (normAppPath as NSString).appendingPathComponent("Contents")
        let macosDir = (contentsDir as NSString).appendingPathComponent("MacOS")
        let resourcesDir = (contentsDir as NSString).appendingPathComponent("Resources")
        for dir in [normAppPath, contentsDir, macosDir, resourcesDir] {
            if isUnsafeSymlinkPath(dir) {
                throw CdpError(InstallerI18n.tr(
                    "Thư mục con của trình khởi chạy là liên kết tượng trưng; từ chối ghi: \(dir)",
                    "Launcher subdirectory is a symbolic link; write refused: \(dir)"))
            }
            try fm.createDirectory(atPath: dir, withIntermediateDirectories: true, attributes: nil)
            if isUnsafeSymlinkPath(dir) {
                throw CdpError(InstallerI18n.tr(
                    "Thư mục con của trình khởi chạy là liên kết tượng trưng; từ chối ghi: \(dir)",
                    "Launcher subdirectory is a symbolic link; write refused: \(dir)"))
            }
        }

        let resolvedTargetApp = CdpHelper.normalizeAntigravityAppPath(targetApp ?? "/Applications/Antigravity.app")
        let plistContent = generateLauncherInfoPlist(version: version)
        let launchScript = generateLauncherShellScript(targetApp: resolvedTargetApp)
        let isoFmt = ISO8601DateFormatter()
        let markerObj: [String: JsonValue] = [
            "managedBy": .string("agy-prism-studio"),
            "bundleIdentifier": .string(launcherBundleId),
            "version": .string(version),
            "targetApp": .string(resolvedTargetApp),
            "createdAt": .string(isoFmt.string(from: Date())),
        ]
        let markerJson = MiniJson.stringify(.object(markerObj), pretty: true) + "\n"

        let plistPath = (contentsDir as NSString).appendingPathComponent("Info.plist")
        let pkgInfoPath = (contentsDir as NSString).appendingPathComponent("PkgInfo")
        let markerPath = (normAppPath as NSString).appendingPathComponent(launcherMarkerRelPath)
        let launchPath = (macosDir as NSString).appendingPathComponent("launch")

        try atomicWriteFileNoFollow(data: Data(plistContent.utf8), toFile: plistPath, mode: mode_t(0o644))
        try atomicWriteFileNoFollow(data: Data("APPL????".utf8), toFile: pkgInfoPath, mode: mode_t(0o644))
        try atomicWriteFileNoFollow(data: Data(markerJson.utf8), toFile: markerPath, mode: mode_t(0o644))
        let legacyMarkerPath = (normAppPath as NSString).appendingPathComponent(legacyLauncherMarkerRelPath)
        if !isUnsafeSymlinkPath(legacyMarkerPath) && isRegularFileNoSymlink(legacyMarkerPath) {
            try? fm.removeItem(atPath: legacyMarkerPath)
        }
        try atomicWriteFileNoFollow(data: Data(launchScript.utf8), toFile: launchPath, mode: mode_t(0o755))

        if let resPath = Bundle.main.resourcePath {
            let iconSrc = (resPath as NSString).appendingPathComponent("AppIcon.icns")
            if !isUnsafeSymlinkPath(iconSrc),
               isRegularFileNoSymlink(iconSrc),
               let iconData = try? Data(contentsOf: URL(fileURLWithPath: iconSrc)),
               !iconData.isEmpty {
                let iconDest = (resourcesDir as NSString).appendingPathComponent("AppIcon.icns")
                try? atomicWriteFileNoFollow(data: iconData, toFile: iconDest, mode: mode_t(0o644))
            }
        }

        log?(InstallerI18n.tr(
            "Đã tạo trình khởi chạy bảo toàn gốc: \(normAppPath) (kéo vào Dock để mở nhanh 1 nhấp)",
            "Created lossless launcher: \(normAppPath) (drag to Dock for 1-click launch)"))
        return normAppPath
    }

    @discardableResult
    static func removeLosslessLauncherIfManaged(appPath: String, log: ((String) -> Void)?) -> Bool {
        let normAppPath = URL(fileURLWithPath: appPath).standardizedFileURL.path
        var st = stat()
        if lstat(normAppPath, &st) != 0 {
            return false
        }
        let parentDir = (normAppPath as NSString).deletingLastPathComponent
        let stopRoot = resolveInstallChainStopRoot(parentDir)
        if hasSymbolicLinkInChain(parentDir, stopRoot: stopRoot) || isUnsafeSymlinkPath(normAppPath) {
            log?(InstallerI18n.tr(
                "[!] Đường dẫn trình khởi chạy hoặc thư mục cha là liên kết tượng trưng; từ chối gỡ bỏ: \(normAppPath)",
                "[!] Launcher path or parent directory is a symbolic link; removal refused: \(normAppPath)"))
            return false
        }
        guard isManagedLauncherBundle(at: normAppPath) else {
            log?(InstallerI18n.tr(
                "[!] Bỏ qua gỡ bỏ \(normAppPath): thiếu dấu hiệu quản lý của trình khởi chạy AGY Prism Studio",
                "[!] Skipping removal of \(normAppPath): missing AGY Prism Studio launcher marker"))
            return false
        }
        clearReadOnlyPermissionsNoSymlink(normAppPath)
        do {
            try FileManager.default.removeItem(atPath: normAppPath)
            log?(InstallerI18n.tr(
                "Đã gỡ bỏ an toàn trình khởi chạy bảo toàn gốc: \(normAppPath)",
                "Safely removed lossless launcher: \(normAppPath)"))
            return true
        } catch {
            return false
        }
    }

    static func runInstall(opts: InstallerOptions, progress: ((Int, String) -> Void)?) throws -> OperationResult {
        var currentStep = "validate-paths"
        var currentTargetPath = ""
        do {
            let result = OperationResult()
            result.mode = "install"
            let rawDir = (opts.installDir?.isEmpty == false) ? opts.installDir! : getDefaultInstallDir()
            let installDir = URL(fileURLWithPath: rawDir).standardizedFileURL.path
            let pluginDir = resolveNativePluginDir(opts: opts, resolvedInstallDir: installDir)
            currentTargetPath = installDir
            if isDangerousRootPath(installDir) {
                throw CdpError(InstallerI18n.tr(
                    "Từ chối dùng thư mục hệ thống được bảo vệ hoặc thư mục gốc người dùng làm thư mục cài đặt: \(installDir)",
                    "Refused to use a protected system or user root directory as install directory: \(installDir)"))
            }
            if !pluginDir.isEmpty && isDangerousRootPath(pluginDir) {
                currentTargetPath = pluginDir
                throw CdpError(InstallerI18n.tr(
                    "Từ chối dùng thư mục hệ thống được bảo vệ hoặc thư mục gốc người dùng làm thư mục plugin: \(pluginDir)",
                    "Refused to use a protected system or user root directory as plugin directory: \(pluginDir)"))
            }
            result.installDir = installDir
            result.pluginDir = pluginDir

            let report: (Int, String) -> Void = { pct, msg in
                progress?(pct, msg)
            }

            currentStep = "detect-host"
            currentTargetPath = ""
            report(10, InstallerI18n.tr(
                "Đang kiểm tra môi trường Antigravity Desktop cục bộ...",
                "Detecting local Antigravity Desktop environment..."))
            let ag = detectAntigravityDesktop()
            result.antigravityApp = ag.appPath
            result.antigravityVersion = ag.version
            if let appPath = ag.appPath {
                let verPart = (ag.version?.isEmpty == false) ? " (\(ag.version!))" : ""
                report(18, InstallerI18n.tr(
                    "Đã tìm thấy Antigravity Desktop\(verPart): \(appPath)",
                    "Found Antigravity Desktop\(verPart): \(appPath)"))
            } else {
                report(18, InstallerI18n.tr(
                    "Không tìm thấy Antigravity.app ở vị trí mặc định; vẫn tiếp tục cài đặt và bật giám sát CDP tự động",
                    "Antigravity.app not found in default locations; installing anyway with automatic CDP monitoring"))
            }

            currentStep = "stop-legacy"
            currentTargetPath = installDir
            report(28, InstallerI18n.tr(
                "Đang dừng các tiến trình Watcher/daemon hiện có (nếu có)...",
                "Stopping existing watcher/daemon processes (if any)..."))
            stopWatcherInDir(installDir, noAutostart: opts.noAutostart) { msg in
                report(32, msg)
            }
            stopNativeDaemonInDir(pluginDir) { msg in
                report(34, msg)
            }
            if !opts.noKillLegacy {
                stopLegacyNodeWatchers { msg in
                    report(35, msg)
                }
            }

            currentStep = "prepare-dirs"
            report(45, InstallerI18n.tr(
                "Đang triển khai tài nguyên plugin cục bộ và Watcher độc lập...",
                "Deploying local plugin and standalone watcher assets..."))
            let fm = FileManager.default
            currentTargetPath = installDir
            let installStopRoot = resolveInstallChainStopRoot(installDir)
            if isSymbolicLink(installDir) || hasSymbolicLinkInChain(installDir, stopRoot: installStopRoot) {
                throw CdpError(InstallerI18n.tr(
                    "Thư mục cài đặt hoặc chuỗi thư mục cha chứa liên kết tượng trưng; từ chối thao tác: \(installDir)",
                    "Install directory or its parent chain contains a symbolic link; operation refused: \(installDir)"))
            }
            try fm.createDirectory(atPath: installDir, withIntermediateDirectories: true, attributes: nil)
            cleanupLegacyObsidianInstall(installDir: installDir, cleanAutostart: !opts.noAutostart, migrateConfig: true) { msg in report(46, msg) }
            if !pluginDir.isEmpty {
                currentTargetPath = pluginDir
                let pluginStopRoot = resolveInstallChainStopRoot(pluginDir)
                if isSymbolicLink(pluginDir) || hasSymbolicLinkInChain(pluginDir, stopRoot: pluginStopRoot) {
                    throw CdpError(InstallerI18n.tr(
                        "Thư mục plugin hoặc chuỗi thư mục cha chứa liên kết tượng trưng; từ chối thao tác: \(pluginDir)",
                        "Plugin directory or its parent chain contains a symbolic link; operation refused: \(pluginDir)"))
                }
                try fm.createDirectory(atPath: pluginDir, withIntermediateDirectories: true, attributes: nil)
                cleanupLegacySiblingPluginDir(pluginDir) { msg in report(46, msg) }
            }

            guard let payloadDir = resolvePayloadDir() else {
                throw CdpError(InstallerI18n.tr(
                    "Thiếu tài nguyên payload tích hợp trong trình cài đặt",
                    "Embedded installer payload resources are missing"))
            }
            guard let watcherSrc = resolveWatcherBinarySource() else {
                throw CdpError(InstallerI18n.tr(
                    "Thiếu tệp thực thi Watcher tích hợp \(watcherExeName)",
                    "Embedded watcher binary \(watcherExeName) is missing"))
            }

            let installCfgPath = (installDir as NSString).appendingPathComponent("config.json")
            let pluginCfgPath = !pluginDir.isEmpty ? (pluginDir as NSString).appendingPathComponent("config.json") : ""
            _ = restoreUserConfigBackupIfNeeded(installDir: installDir, pluginDir: pluginDir)
            var hadInstallCfg = fm.fileExists(atPath: installCfgPath)
            let hadPluginCfg = !pluginCfgPath.isEmpty && fm.fileExists(atPath: pluginCfgPath)
            if !hadInstallCfg && hadPluginCfg {
                try? copyItemSafelyWithRetry(from: pluginCfgPath, to: installCfgPath)
                hadInstallCfg = fm.fileExists(atPath: installCfgPath)
            } else if hadInstallCfg && hadPluginCfg,
                      let pAttrs = try? fm.attributesOfItem(atPath: pluginCfgPath),
                      let iAttrs = try? fm.attributesOfItem(atPath: installCfgPath),
                      let pMtime = pAttrs[.modificationDate] as? Date,
                      let iMtime = iAttrs[.modificationDate] as? Date,
                      pMtime.timeIntervalSince(iMtime) > 0.25 {
                try? copyItemSafelyWithRetry(from: pluginCfgPath, to: installCfgPath)
            }

            currentStep = "extract-payload"
            var preservedConfig = false
            let installM = InstallManifestHelper.loadFromDir(payloadDir)
            for name in try fm.contentsOfDirectory(atPath: payloadDir) {
                if name.hasPrefix(".") || name == "native-plugin" { continue }
                let src = (payloadDir as NSString).appendingPathComponent(name)
                let dest = (installDir as NSString).appendingPathComponent(name)
                currentTargetPath = dest
                var isDir: ObjCBool = false
                guard fm.fileExists(atPath: src, isDirectory: &isDir) else { continue }
                if InstallManifestHelper.shouldSkipProtectedPayloadItem(name, dest: dest, isDir: isDir.boolValue, manifest: installM, preservedConfig: &preservedConfig) { continue }
                try copyItemSafelyWithRetry(from: src, to: dest)
            }
            InstallManifestHelper.cleanupObsoletePaths(in: installDir, manifest: installM, isSymbolicLink: isSymbolicLink, hasSymbolicLinkInChain: hasSymbolicLinkInChain)

            if !pluginDir.isEmpty {
                currentTargetPath = pluginDir
                let nativeSrc = resolveNativePluginSourceDir(payloadDir: payloadDir) ?? payloadDir
                let pluginM = InstallManifestHelper.loadFromDir(nativeSrc)
                try copyNativePluginAssets(from: nativeSrc, to: pluginDir, preserveConfig: true, protectedPaths: pluginM.protectedUserPaths)
                InstallManifestHelper.cleanupObsoletePaths(in: pluginDir, manifest: pluginM, isSymbolicLink: isSymbolicLink, hasSymbolicLinkInChain: hasSymbolicLinkInChain)
                if fm.fileExists(atPath: installCfgPath) && !pluginCfgPath.isEmpty && (hadInstallCfg || !fm.fileExists(atPath: pluginCfgPath)) {
                    try? copyItemSafelyWithRetry(from: installCfgPath, to: pluginCfgPath)
                }
            }
            result.nativePluginDeployed = !pluginDir.isEmpty && fm.fileExists(atPath: (pluginDir as NSString).appendingPathComponent("plugin.json"))

            currentStep = "sync-registry"
            currentTargetPath = pluginDir
            if result.nativePluginDeployed {
                let regOk = CdpHelper.syncHostPluginRegistry(pluginDir: pluginDir, enable: true)
                if !regOk {
                    let warn = InstallerI18n.tr(
                        "[!] Không thể tự động cập nhật mục đăng ký plugin trong ~/.gemini/config/config.json (không nghiêm trọng); kiểm tra lại quyền ghi",
                        "[!] Failed to auto-update ~/.gemini/config/config.json plugin registry (non-fatal); please verify write permissions")
                    result.warnings.append(warn)
                    report(60, warn)
                }
            }

            currentStep = "deploy-watcher"
            let watcherDest = (installDir as NSString).appendingPathComponent(watcherExeName)
            currentTargetPath = watcherDest
            try copyItemSafelyWithRetry(from: watcherSrc, to: watcherDest)
            try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: watcherDest)

            let selfSrc = resolvedSelfExecutablePath()
            let selfDest = (installDir as NSString).appendingPathComponent(selfInstalledExeName)
            if !selfSrc.isEmpty && fm.fileExists(atPath: selfSrc) && selfSrc != selfDest {
                try? copyItemSafelyWithRetry(from: selfSrc, to: selfDest)
                try? fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: selfDest)
            }

            result.preservedExistingConfig = preservedConfig
            report(62, preservedConfig
                ? InstallerI18n.tr(
                    "Đã giữ nguyên config.json hiện có và triển khai plugin cục bộ",
                    "Preserved existing config.json and deployed local plugin")
                : InstallerI18n.tr(
                    "Đã triển khai plugin cục bộ và ghi config.json mặc định",
                    "Deployed local plugin and wrote default config.json")
            )

            currentStep = "load-manifest"
            currentTargetPath = (installDir as NSString).appendingPathComponent("manifest.json")
            let manifest = try PluginManifest.load(baseDir: installDir)
            let activeCfg = CdpHelper.readConfig(baseDir: installDir, manifest: manifest)
            let lang = activeCfg["language"]?.stringValue ?? "auto"
            let palette = activeCfg["palette"]?.stringValue ?? "obsidian"
            let motion = activeCfg["motionLevel"]?.stringValue ?? "standard"
            let omni = activeCfg["omniModule"]?.stringValue ?? "on"
            result.configSummary = InstallerI18n.tr(
                "Ngôn ngữ=\(lang) | Bảng màu=\(palette) | Chuyển động=\(motion) | Omni=\(omni)",
                "Lang=\(lang) | Theme=\(palette) | Motion=\(motion) | Omni=\(omni)")

            currentStep = "create-launcher"
            if opts.createLauncher && shouldManageHostLauncher(opts: opts, installDir: installDir) {
                let targetLauncherPath = resolveLauncherAppPath(opts: opts)
                currentTargetPath = targetLauncherPath
                do {
                    let createdPath = try createLosslessLauncher(
                        appPath: targetLauncherPath,
                        targetApp: ag.appPath,
                        version: manifest.version,
                        log: { msg in report(65, msg) }
                    )
                    result.launcherCreated = true
                    result.launcherPath = createdPath
                } catch {
                    let warn = InstallerI18n.tr(
                        "[!] Tạo trình khởi chạy bảo toàn gốc thất bại (không nghiêm trọng): \(error.localizedDescription)",
                        "[!] Failed to create lossless launcher (non-fatal): \(error.localizedDescription)")
                    result.warnings.append(warn)
                    report(65, warn)
                }
            }

            currentStep = "start-native-daemon"
            currentTargetPath = pluginDir
            if !opts.noNativeDaemon && result.nativePluginDeployed {
                report(68, InstallerI18n.tr(
                    "Đang khởi chạy daemon nền cục bộ qua runtime tích hợp...",
                    "Starting local background daemon via bundled runtime..."))
                result.nativeDaemonStarted = CdpHelper.ensureNativeDaemonRunning(
                    pluginDir: pluginDir,
                    cdpPort: opts.cdpPort,
                    preferredApp: ag.appPath,
                    log: { msg in report(70, msg) }
                )
            }

            currentStep = "start-watcher"
            currentTargetPath = watcherDest
            var needDirectWatcherSpawn = opts.noAutostart
            if !opts.noAutostart {
                report(74, InstallerI18n.tr(
                    "Đang cấu hình tự khởi chạy macOS LaunchAgent...",
                    "Configuring macOS LaunchAgent auto-start..."))
                do {
                    try registerLaunchAgent(
                        installDir: installDir,
                        pluginDir: pluginDir,
                        cdpPort: opts.cdpPort,
                        noNativeDaemon: opts.noNativeDaemon,
                        noRelaunchPrompt: opts.noRelaunchPrompt,
                        noAutoRelaunch: opts.noAutoRelaunch,
                        lang: opts.lang
                    )
                    Thread.sleep(forTimeInterval: 0.25)
                    let pidFile = (installDir as NSString).appendingPathComponent(".watch.pid")
                    if !fm.fileExists(atPath: pidFile) {
                        needDirectWatcherSpawn = true
                    }
                } catch {
                    let warn = InstallerI18n.tr(
                        "[!] Cấu hình tự khởi chạy LaunchAgent thất bại (không nghiêm trọng; chuyển sang chạy Watcher nền trực tiếp): \(error.localizedDescription)",
                        "[!] Failed to configure LaunchAgent auto-start (non-fatal; falling back to direct background watcher): \(error.localizedDescription)")
                    result.warnings.append(warn)
                    report(78, warn)
                    needDirectWatcherSpawn = true
                }
            } else {
                report(74, InstallerI18n.tr(
                    "Đã bỏ qua đăng ký tự khởi chạy LaunchAgent theo cờ CLI",
                    "Skipped LaunchAgent auto-start registration per CLI flag"))
            }

            if needDirectWatcherSpawn {
                report(82, InstallerI18n.tr(
                    "Đang khởi chạy tiến trình Watcher nền ngầm...",
                    "Starting silent background watcher process..."))
                var spawnErr: Error? = nil
                var spawned = false
                let startBackoffs: [TimeInterval] = [0.15, 0.3, 0.5]
                for attempt in 0...startBackoffs.count {
                    do {
                        try spawnWatcherDirectly(
                            installDir: installDir,
                            pluginDir: pluginDir,
                            cdpPort: opts.cdpPort,
                            noNativeDaemon: opts.noNativeDaemon,
                            noRelaunchPrompt: opts.noRelaunchPrompt,
                            noAutoRelaunch: opts.noAutoRelaunch,
                            lang: opts.lang
                        )
                        spawned = true
                        break
                    } catch {
                        spawnErr = error
                        if attempt < startBackoffs.count {
                            Thread.sleep(forTimeInterval: startBackoffs[attempt])
                        }
                    }
                }
                if !spawned {
                    if result.nativeDaemonStarted {
                        let errDesc = spawnErr?.localizedDescription ?? InstallerI18n.tr("Lỗi không xác định", "Unknown error")
                        let warn = InstallerI18n.tr(
                            "[!] Khởi chạy agy-prism-studio-watcher độc lập thất bại (không nghiêm trọng; daemon nền cục bộ vẫn đang chạy): \(errDesc)",
                            "[!] Failed to launch standalone agy-prism-studio-watcher (non-fatal; local background daemon is running): \(errDesc)")
                        result.warnings.append(warn)
                        report(84, warn)
                    } else if let err = spawnErr {
                        throw err
                    }
                }
            }

            currentStep = "verify-cdp"
            currentTargetPath = ""
            report(90, InstallerI18n.tr(
                "Đang kiểm tra trạng thái nạp trực tiếp Antigravity Desktop...",
                "Verifying live Antigravity Desktop injection status..."))
            let port = CdpHelper.readPort(overridePort: opts.cdpPort)
            var cdpReachable = false
            let watchLogPath = (installDir as NSString).appendingPathComponent("watch.log")

            if let port = port {
                for attempt in 0..<25 {
                    if let pages = try? CdpHelper.listPages(port: port) {
                        cdpReachable = true
                        let logContent = (try? String(contentsOfFile: watchLogPath, encoding: .utf8)) ?? ""
                        let watcherInjected = logContent.contains("[✓] Đã nạp agy-prism-studio:") ||
                            logContent.contains("[✓] Injected agy-prism-studio:") ||
                            (!pluginDir.isEmpty && CdpHelper.isNativeDaemonAlive(pluginDir: pluginDir))
                        if !pages.isEmpty && watcherInjected {
                            var allReady = true
                            var titles: [String] = []
                            for page in pages {
                                titles.append(redactSensitiveUrl(CdpHelper.shortTitle(page)))
                                do {
                                    let session = try CdpSession.connect(wsUrl: page.webSocketDebuggerUrl, timeoutMs: 2000)
                                    defer { session.close() }
                                    let okVal = try session.evaluate("Boolean(window.__agPrism || window.__agClaudeStyle)", awaitPromise: false)
                                    if okVal.boolValue != true {
                                        allReady = false
                                    }
                                } catch {
                                    allReady = false
                                }
                            }
                            if allReady {
                                result.injectedPages = titles
                                break
                            }
                        }
                    } else {
                        if !ag.isRunning && opts.cdpPort == nil && attempt >= 1 {
                            break
                        }
                    }
                    Thread.sleep(forTimeInterval: 0.35)
                }
            }
            result.cdpPort = cdpReachable ? port : nil

            result.ok = true
            if !result.injectedPages.isEmpty {
                result.headline = InstallerI18n.tr(
                    "Đã cài đặt! Đã kích hoạt \(result.injectedPages.count) cửa sổ Antigravity",
                    "Installed! Activated \(result.injectedPages.count) Antigravity window(s)")
                result.detail = InstallerI18n.tr(
                    "Đã triển khai plugin cục bộ, Watcher dự phòng và tự khởi chạy. Cửa sổ mới và các bản cập nhật Antigravity sau này sẽ tự động áp dụng.",
                    "Deployed the local plugin, standby watcher, and auto-start. New windows and future Antigravity updates will apply automatically.")
                for title in result.injectedPages {
                    report(98, InstallerI18n.tr(
                        "Đã nạp cửa sổ: \(title)",
                        "Injected window: \(title)"))
                }
            } else if cdpReachable, let port = port {
                result.headline = InstallerI18n.tr(
                    "Đã cài plugin cục bộ & Watcher đang chạy! Chờ cửa sổ Antigravity",
                    "Local plugin installed & watcher running! Waiting for Antigravity window")
                result.detail = InstallerI18n.tr(
                    "Đã triển khai plugin cục bộ và Watcher nền. Cổng gỡ lỗi \(port) đã sẵn sàng; kích hoạt sẽ tự hoàn tất khi có cửa sổ.",
                    "Deployed local plugin and background watcher. Debug port \(port) is reachable; activation will complete automatically once a window is ready.")
            } else if opts.cdpPort == nil, CdpHelper.findBareAntigravityMainProcess() != nil {
                result.bareHostDetected = true
                result.headline = InstallerI18n.tr(
                    "Đã cài đặt! Mở lại Antigravity một lần để bật AGY Prism Studio",
                    "Installed! Relaunch Antigravity once to activate AGY Prism Studio")
                result.detail = InstallerI18n.tr(
                    "Antigravity (v2.33.0+) đang chạy nhưng chưa có cờ cổng cầu nối CDP (--remote-debugging-port=0). Mở lại kèm cờ này để kích hoạt ngay.",
                    "Antigravity (v2.33.0+) is currently running without the local optical bridge flag (--remote-debugging-port=0). Relaunch with the flag to activate immediately.")
            } else {
                result.headline = InstallerI18n.tr(
                    "Đã cài đặt! Plugin cục bộ & Watcher nền đã sẵn sàng",
                    "Installed! Local plugin & background watcher ready")
                result.detail = InstallerI18n.tr(
                    "Không thấy Antigravity Desktop đang chạy. Plugin gốc và Watcher đã sẵn sàng, sẽ tự kích hoạt ngay khi mở Antigravity.",
                    "No running Antigravity Desktop detected. The native plugin and watcher are ready and will activate as soon as Antigravity opens.")
            }
            report(100, result.headline)
            return result
        } catch {
            let pathPart = currentTargetPath.isEmpty
                ? ""
                : InstallerI18n.tr(" | Đường dẫn: \(currentTargetPath)", " | Path: \(currentTargetPath)")
            throw CdpError("[\(currentStep)] \(error.localizedDescription)\(pathPart)")
        }
    }

    private static func normalizeSystemRootPrefix(_ rawPath: String) -> String {
        let trimmed = rawPath.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "" }
        let std = URL(fileURLWithPath: trimmed).standardizedFileURL.path
        let clean = (std.count > 1 && std.hasSuffix("/")) ? String(std.dropLast()) : std
        if clean == "/tmp" { return "/private/tmp" }
        if clean.hasPrefix("/tmp/") { return "/private" + clean }
        if clean == "/var" { return "/private/var" }
        if clean.hasPrefix("/var/") { return "/private" + clean }
        return clean
    }

    private static func isNoSuchFileError(_ error: Error) -> Bool {
        let nsErr = error as NSError
        if nsErr.domain == NSCocoaErrorDomain &&
           (nsErr.code == NSFileReadNoSuchFileError || nsErr.code == NSFileNoSuchFileError) {
            return true
        }
        if nsErr.domain == NSPOSIXErrorDomain && nsErr.code == Int(ENOENT) {
            return true
        }
        if let underlying = nsErr.userInfo[NSUnderlyingErrorKey] as? NSError,
           underlying.domain == NSPOSIXErrorDomain && underlying.code == Int(ENOENT) {
            return true
        }
        return false
    }

    /// Check whether path is a symlink; fail closed (true) on any attributesOfItem error other than ENOENT.
    private static func isSymbolicLink(_ path: String) -> Bool {
        guard !path.isEmpty else { return true }
        do {
            let attrs = try FileManager.default.attributesOfItem(atPath: path)
            guard let ftype = attrs[.type] as? FileAttributeType else {
                return true
            }
            return ftype == .typeSymbolicLink
        } catch {
            return !isNoSuchFileError(error)
        }
    }

    private static func isRegularFileNoSymlink(_ path: String) -> Bool {
        guard !path.isEmpty else { return false }
        do {
            let attrs = try FileManager.default.attributesOfItem(atPath: path)
            guard let ftype = attrs[.type] as? FileAttributeType else {
                return false
            }
            return ftype == .typeRegular
        } catch {
            return false
        }
    }

    private static func isDangerousRootPath(_ dirPath: String) -> Bool {
        let trimmed = dirPath.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return true }
        let norm = normalizeSystemRootPrefix(trimmed)
        if norm == "/" || norm == "/Users" || norm == "/Applications" || norm == "/System" || norm == "/Library" || norm == "/tmp" || norm == "/private/tmp" || norm == "/var" || norm == "/private/var" {
            return true
        }
        let home = normalizeSystemRootPrefix(FileManager.default.homeDirectoryForCurrentUser.path)
        let protected = [
            home,
            (home as NSString).appendingPathComponent("Library"),
            (home as NSString).appendingPathComponent("Library/Application Support"),
            (home as NSString).appendingPathComponent("Documents"),
            (home as NSString).appendingPathComponent(".gemini"),
            (home as NSString).appendingPathComponent(".gemini/config"),
            (home as NSString).appendingPathComponent(".gemini/config/plugins"),
            (home as NSString).appendingPathComponent(".gemini/antigravity"),
        ]
        for p in protected {
            if norm == p || p.hasPrefix(norm + "/") { return true }
        }
        let redlineDirs = [
            (home as NSString).appendingPathComponent(".gemini/antigravity/conversations_archive"),
            (home as NSString).appendingPathComponent(".gemini/antigravity/prism-knowledge-space"),
            (home as NSString).appendingPathComponent("Documents/Antigravity-Spark"),
        ]
        for p in redlineDirs {
            if norm == p || norm.hasPrefix(p + "/") || p.hasPrefix(norm + "/") { return true }
        }
        return false
    }

    private static func isAllowedTelemetryOverrideDir(_ candidate: String, geminiRoot: String) -> Bool {
        let trimmed = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return false }
        let norm = normalizeSystemRootPrefix(trimmed)
        if isDangerousRootPath(norm) { return false }
        let home = normalizeSystemRootPrefix(FileManager.default.homeDirectoryForCurrentUser.path)
        var allowedRoots = [
            (home as NSString).appendingPathComponent(".gemini"),
            normalizeSystemRootPrefix(NSTemporaryDirectory()),
            "/private/tmp",
        ]
        if !geminiRoot.isEmpty {
            allowedRoots.append(normalizeSystemRootPrefix(geminiRoot))
        }
        let underAllowed = allowedRoots.contains { base in
            let b = (base.count > 1 && base.hasSuffix("/")) ? String(base.dropLast()) : base
            return !b.isEmpty && norm.hasPrefix(b + "/")
        }
        if !underAllowed { return false }
        let segments = norm.split(separator: "/").map { $0.lowercased() }
        return segments.contains("telemetry") || segments.contains("agy-prism-studio")
    }

    private static func resolveAllowedAddonsOverrideDir(_ candidate: String, geminiRoot: String) -> (path: String, stopRoot: String)? {
        let trimmed = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return nil }
        let norm = normalizeSystemRootPrefix(trimmed)
        if isDangerousRootPath(norm) { return nil }
        let segments = norm.split(separator: "/").map { $0.lowercased() }
        if segments.contains("conversations_archive") ||
           segments.contains("prism-knowledge-space") ||
           segments.contains("antigravity-spark") {
            return nil
        }
        guard segments.contains("addons") || segments.contains("agy-prism-studio") else {
            return nil
        }
        let home = normalizeSystemRootPrefix(FileManager.default.homeDirectoryForCurrentUser.path)
        var allowedRoots = [
            (home as NSString).appendingPathComponent(".gemini"),
            normalizeSystemRootPrefix(NSTemporaryDirectory()),
            "/private/tmp",
        ]
        if !geminiRoot.isEmpty {
            allowedRoots.append(normalizeSystemRootPrefix(geminiRoot))
        }
        for base in allowedRoots {
            let b = (base.count > 1 && base.hasSuffix("/")) ? String(base.dropLast()) : base
            if !b.isEmpty && norm.hasPrefix(b + "/") {
                return (norm, b)
            }
        }
        return nil
    }

    private static func isAllowedAddonsOverrideDir(_ candidate: String, geminiRoot: String) -> Bool {
        return resolveAllowedAddonsOverrideDir(candidate, geminiRoot: geminiRoot) != nil
    }

    private static func resolveAllowedUsageCacheOverrideFile(_ candidate: String, hostCfgDir: String?, geminiRoot: String?) -> (path: String, stopRoot: String)? {
        let trimmed = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return nil }
        let normFile = normalizeSystemRootPrefix(trimmed)
        if normFile.isEmpty || (normFile as NSString).lastPathComponent.lowercased() != "agy-prism-studio-usage-rollup-cache.json" {
            return nil
        }
        let parentDir = (normFile as NSString).deletingLastPathComponent
        if parentDir.isEmpty { return nil }
        let segments = parentDir.split(separator: "/").map { $0.lowercased() }
        if segments.contains("conversations_archive") ||
           segments.contains("prism-knowledge-space") ||
           segments.contains("antigravity-spark") {
            return nil
        }
        let home = normalizeSystemRootPrefix(FileManager.default.homeDirectoryForCurrentUser.path)
        var allowedRoots = [
            (home as NSString).appendingPathComponent(".gemini"),
            normalizeSystemRootPrefix(NSTemporaryDirectory()),
            "/private/tmp",
        ]
        if let hc = hostCfgDir, !hc.isEmpty {
            allowedRoots.append(normalizeSystemRootPrefix(hc))
        }
        if let gr = geminiRoot, !gr.isEmpty {
            allowedRoots.append(normalizeSystemRootPrefix(gr))
        }
        for base in allowedRoots {
            let b = (base.count > 1 && base.hasSuffix("/")) ? String(base.dropLast()) : base
            if !b.isEmpty && (parentDir == b || parentDir.hasPrefix(b + "/")) {
                return (normFile, b)
            }
        }
        return nil
    }

    private static func resolveInstallChainStopRoot(_ dirPath: String) -> String {
        let norm = normalizeSystemRootPrefix(dirPath)
        let home = normalizeSystemRootPrefix(FileManager.default.homeDirectoryForCurrentUser.path)
        if !home.isEmpty && (norm == home || norm.hasPrefix(home + "/")) {
            return home
        }
        if norm == "/private/tmp" || norm.hasPrefix("/private/tmp/") {
            return "/private/tmp"
        }
        if norm == "/private/var" || norm.hasPrefix("/private/var/") {
            return "/private/var"
        }
        if norm == "/Applications" || norm.hasPrefix("/Applications/") {
            return "/Applications"
        }
        return "/"
    }

    private static func hasSymbolicLinkInChain(_ targetDir: String, stopRoot: String) -> Bool {
        var cur = normalizeSystemRootPrefix(targetDir)
        let stop = normalizeSystemRootPrefix(stopRoot)
        if cur.isEmpty || stop.isEmpty { return true }
        var reachedStop = false
        for _ in 0..<64 {
            if isSymbolicLink(cur) { return true }
            if cur == stop {
                reachedStop = true
                break
            }
            let parent = (cur as NSString).deletingLastPathComponent
            if parent.isEmpty || parent == cur { break }
            cur = parent
        }
        return !reachedStop
    }

    private static func isValidConfigJsonFile(_ path: String) -> Bool {
        let fm = FileManager.default
        guard !path.isEmpty, fm.fileExists(atPath: path), !isSymbolicLink(path) else { return false }
        guard let raw = try? String(contentsOfFile: path, encoding: .utf8) else { return false }
        let clean = raw.replacingOccurrences(of: "\u{FEFF}", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, let _ = try? MiniJson.parseObject(clean) else { return false }
        return true
    }

    private static func backupUserConfigBeforeUninstall(installDir: String, pluginDir: String) {
        guard let hostCfgDir = CdpHelper.resolveHostGeminiConfigDir(pluginDir: pluginDir),
              !hostCfgDir.isEmpty, !isSymbolicLink(hostCfgDir) else {
            return
        }
        let fm = FileManager.default
        let installCfg = (installDir as NSString).appendingPathComponent("config.json")
        let pluginCfg = !pluginDir.isEmpty ? (pluginDir as NSString).appendingPathComponent("config.json") : ""
        let installValid = isValidConfigJsonFile(installCfg)
        let pluginValid = !pluginCfg.isEmpty && isValidConfigJsonFile(pluginCfg)
        var chosen: String?
        if installValid && pluginValid,
           let pMtime = (try? fm.attributesOfItem(atPath: pluginCfg)[.modificationDate]) as? Date,
           let iMtime = (try? fm.attributesOfItem(atPath: installCfg)[.modificationDate]) as? Date {
            chosen = pMtime > iMtime ? pluginCfg : installCfg
        } else if pluginValid {
            chosen = pluginCfg
        } else if installValid {
            chosen = installCfg
        }
        guard let srcPath = chosen else { return }
        do {
            try fm.createDirectory(atPath: hostCfgDir, withIntermediateDirectories: true, attributes: nil)
            guard !isSymbolicLink(hostCfgDir) else { return }
            let backupPath = (hostCfgDir as NSString).appendingPathComponent("agy-prism-studio-config.backup.json")
            guard !isSymbolicLink(backupPath) else { return }
            let tmpPath = backupPath + ".tmp.\(getpid())"
            if fm.fileExists(atPath: tmpPath) { try? fm.removeItem(atPath: tmpPath) }
            try fm.copyItem(atPath: srcPath, toPath: tmpPath)
            if fm.fileExists(atPath: backupPath) { try? fm.removeItem(atPath: backupPath) }
            try fm.moveItem(atPath: tmpPath, toPath: backupPath)
        } catch {}
    }

    @discardableResult
    private static func restoreUserConfigBackupIfNeeded(installDir: String, pluginDir: String) -> Bool {
        let fm = FileManager.default
        let installCfg = (installDir as NSString).appendingPathComponent("config.json")
        let pluginCfg = !pluginDir.isEmpty ? (pluginDir as NSString).appendingPathComponent("config.json") : ""
        if fm.fileExists(atPath: installCfg) || (!pluginCfg.isEmpty && fm.fileExists(atPath: pluginCfg)) {
            return false
        }
        guard let hostCfgDir = CdpHelper.resolveHostGeminiConfigDir(pluginDir: pluginDir),
              !hostCfgDir.isEmpty, !isSymbolicLink(hostCfgDir) else {
            return false
        }
        let backupPath = (hostCfgDir as NSString).appendingPathComponent("agy-prism-studio-config.backup.json")
        guard isValidConfigJsonFile(backupPath), !isSymbolicLink(installCfg) else { return false }
        do {
            try fm.copyItem(atPath: backupPath, toPath: installCfg)
            return true
        } catch {
            return false
        }
    }

    private static func purgeUserPluginData(pluginDir: String) {
        // Hard redline: never touch conversations_archive, Antigravity-Spark, or prism-knowledge-space.
        let fm = FileManager.default
        let hostCfgDir: String? = CdpHelper.resolveHostGeminiConfigDir(pluginDir: pluginDir)
        let geminiRoot: String? = {
            if let hc = hostCfgDir, !hc.isEmpty {
                return (hc as NSString).deletingLastPathComponent
            }
            return nil
        }()

        if let cfgDir = hostCfgDir, !cfgDir.isEmpty, fm.fileExists(atPath: cfgDir), !isSymbolicLink(cfgDir) {
            let exactFiles = [
                "agy-prism-studio-config.backup.json",
                "agy-prism-studio-thought.json",
                "agy-prism-studio-thought-cache.json",
                "agy-prism-studio-usage-rollup-cache.json",
                "agy-prism-studio-storage-guard-state.json",
                "agy-prism-studio-sidebar.json",
                "agy-prism-studio-sidebar.json.lock",
                "agy-prism-studio-wallpaper.json",
                "agy-prism-studio-suggester.json",
            ]
            for name in exactFiles {
                let fp = (cfgDir as NSString).appendingPathComponent(name)
                if fm.fileExists(atPath: fp) && !isSymbolicLink(fp) { try? fm.removeItem(atPath: fp) }
            }
            if let entries = try? fm.contentsOfDirectory(atPath: cfgDir) {
                for name in entries where name.hasPrefix("agy-prism-studio-sidebar.json.v1") && name.hasSuffix(".bak") {
                    let fp = (cfgDir as NSString).appendingPathComponent(name)
                    if !isSymbolicLink(fp) { try? fm.removeItem(atPath: fp) }
                }
            }

            let envTel = ProcessInfo.processInfo.environment["AG_PRISM_TELEMETRY_DIR"]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let gRoot = geminiRoot ?? ""
            let telemetryDir: String
            if !envTel.isEmpty {
                telemetryDir = isAllowedTelemetryOverrideDir(envTel, geminiRoot: gRoot)
                    ? normalizeSystemRootPrefix(envTel)
                    : ""
            } else if !gRoot.isEmpty {
                telemetryDir = ((gRoot as NSString).appendingPathComponent("antigravity") as NSString)
                    .appendingPathComponent("sidecar_data/agy-prism-studio/telemetry")
            } else {
                telemetryDir = ""
            }
            if !telemetryDir.isEmpty && fm.fileExists(atPath: telemetryDir) && !isDangerousRootPath(telemetryDir) {
                let pluginDataDir = (telemetryDir as NSString).deletingLastPathComponent
                let sidecarDataDir = (pluginDataDir as NSString).deletingLastPathComponent
                if !isSymbolicLink(sidecarDataDir) && !isSymbolicLink(pluginDataDir) && !isSymbolicLink(telemetryDir) {
                    try? fm.removeItem(atPath: telemetryDir)
                }
            }

            let envAddons = ProcessInfo.processInfo.environment["AG_PRISM_ADDONS_DIR"]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let addonsTarget: (path: String, stopRoot: String)?
            if !envAddons.isEmpty {
                addonsTarget = resolveAllowedAddonsOverrideDir(envAddons, geminiRoot: gRoot)
            } else if !gRoot.isEmpty {
                let defAddons = ((gRoot as NSString).appendingPathComponent("antigravity") as NSString)
                    .appendingPathComponent("sidecar_data/agy-prism-studio/addons")
                addonsTarget = (normalizeSystemRootPrefix(defAddons), normalizeSystemRootPrefix(gRoot))
            } else {
                addonsTarget = nil
            }
            if let target = addonsTarget, !target.path.isEmpty, fm.fileExists(atPath: target.path), !isDangerousRootPath(target.path) {
                let pluginDataDir = (target.path as NSString).deletingLastPathComponent
                let sidecarDataDir = (pluginDataDir as NSString).deletingLastPathComponent
                if !hasSymbolicLinkInChain(target.path, stopRoot: target.stopRoot) &&
                   !isSymbolicLink(sidecarDataDir) &&
                   !isSymbolicLink(pluginDataDir) &&
                   !isSymbolicLink(target.path) {
                    try? fm.removeItem(atPath: target.path)
                }
            }

            InstallManifestHelper.purgeLegacyAndCompileCache(
                cfgDir: cfgDir, geminiRoot: gRoot, exactFiles: exactFiles,
                normalizePrefix: normalizeSystemRootPrefix, isDangerousRoot: isDangerousRootPath,
                isSymbolicLink: isSymbolicLink, hasSymlinkInChain: { hasSymbolicLinkInChain($0, stopRoot: $1) })
        }

        let envUsageCache = ProcessInfo.processInfo.environment["PRISM_USAGE_CACHE_PATH"]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if let allowed = resolveAllowedUsageCacheOverrideFile(envUsageCache, hostCfgDir: hostCfgDir, geminiRoot: geminiRoot) {
            let parentDir = (allowed.path as NSString).deletingLastPathComponent
            if !hasSymbolicLinkInChain(parentDir, stopRoot: allowed.stopRoot) &&
               !isSymbolicLink(allowed.path) &&
               isRegularFileNoSymlink(allowed.path) {
                try? fm.removeItem(atPath: allowed.path)
            }
        }
    }

    private static let fallbackSwarmI18nRemoveExpression: String =
        "(() => { try { window.__agPrismSwarmI18n?.destroy?.(); } catch {} try { document.documentElement?.removeAttribute?.('data-ag-prism-swarm-i18n'); } catch {} try { delete window.__agPrismSwarmI18n; } catch {} try { delete globalThis.__agPrismSwarmI18n; } catch {} try { delete window.__agPrismSwarmI18nFactory; } catch {} try { delete globalThis.__agPrismSwarmI18nFactory; } catch {} return { ok: true, status: 'off' }; })()"

    private static func redactSensitiveUrl(_ raw: String) -> String {
        guard !raw.isEmpty else { return "" }
        guard let re = try? NSRegularExpression(pattern: "([?&](?:token|auth|signature|key|secret)=)[^&\\s#\"']+", options: [.caseInsensitive]) else {
            return raw
        }
        let range = NSRange(raw.startIndex..<raw.endIndex, in: raw)
        return re.stringByReplacingMatches(in: raw, options: [], range: range, withTemplate: "$1<REDACTED>")
    }

    private static func isSwarmSidecarUrl(_ rawUrl: String) -> Bool {
        let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let comps = URLComponents(string: trimmed) else { return false }
        guard (comps.scheme ?? "").lowercased() == "plugin" else { return false }
        guard comps.port == nil, comps.user == nil, comps.password == nil else { return false }
        guard comps.path == "/" else { return false }
        let host = comps.host ?? ""
        return host.range(of: "^swarm--swarm_board-\\d+$", options: .regularExpression) != nil
    }

    private static func readSwarmI18nRemoveExpression(installDir: String, payloadDir: String?) -> String {
        let dirs = [installDir, payloadDir].compactMap { $0 }.filter { !$0.isEmpty }
        for dir in dirs {
            let manifestPath = (dir as NSString).appendingPathComponent("manifest.json")
            if let text = try? String(contentsOfFile: manifestPath, encoding: .utf8),
               let raw = try? MiniJson.parseObject(text),
               let expr = raw["swarmI18nRemoveExpression"]?.stringValue,
               !expr.isEmpty {
                return expr
            }
        }
        return fallbackSwarmI18nRemoveExpression
    }

    private static func listSwarmTargets(port: Int) throws -> [CdpPageInfo] {
        guard let url = URL(string: "http://127.0.0.1:\(port)/json/list") else {
            return []
        }
        let cfg = URLSessionConfiguration.ephemeral
        cfg.connectionProxyDictionary = [:]
        cfg.timeoutIntervalForRequest = 2.0
        cfg.timeoutIntervalForResource = 2.0
        let session = URLSession(configuration: cfg)
        defer { session.finishTasksAndInvalidate() }

        let sem = DispatchSemaphore(value: 0)
        var fetchedData: Data?
        var fetchedError: Error?
        let task = session.dataTask(with: url) { data, _, err in
            fetchedData = data
            fetchedError = err
            sem.signal()
        }
        task.resume()
        if sem.wait(timeout: .now() + .milliseconds(2500)) == .timedOut {
            task.cancel()
            return []
        }
        if let err = fetchedError { throw err }
        guard let data = fetchedData, let jsonText = String(data: data, encoding: .utf8) else {
            return []
        }
        let targets = try MiniJson.parseArray(jsonText)
        var out: [CdpPageInfo] = []
        for targetVal in targets {
            guard let t = targetVal.objectValue else { continue }
            let type = (t["type"]?.stringValue ?? "").lowercased()
            let wsUrl = t["webSocketDebuggerUrl"]?.stringValue ?? ""
            let pageUrl = t["url"]?.stringValue ?? ""
            let title = t["title"]?.stringValue ?? ""
            if (type == "iframe" || type == "page") && !wsUrl.isEmpty && isSwarmSidecarUrl(pageUrl) {
                let id = t["id"]?.stringValue ?? wsUrl
                let safeUrl = redactSensitiveUrl(pageUrl)
                let safeTitle = redactSensitiveUrl(title.isEmpty ? pageUrl : title)
                out.append(CdpPageInfo(id: id, title: safeTitle, url: safeUrl, webSocketDebuggerUrl: wsUrl))
            }
        }
        return out
    }

    static func runUninstall(opts: InstallerOptions, progress: ((Int, String) -> Void)?) -> OperationResult {
        let result = OperationResult()
        result.mode = "uninstall"
        let rawDir = (opts.installDir?.isEmpty == false) ? opts.installDir! : getDefaultInstallDir()
        let installDir = URL(fileURLWithPath: rawDir).standardizedFileURL.path
        let pluginDir = resolveNativePluginDir(opts: opts, resolvedInstallDir: installDir)
        if isDangerousRootPath(installDir) || (!pluginDir.isEmpty && isDangerousRootPath(pluginDir)) {
            result.ok = false
            result.headline = InstallerI18n.tr(
                "Từ chối gỡ cài đặt thư mục được bảo vệ",
                "Refused to uninstall a protected directory")
            result.detail = InstallerI18n.tr(
                "Đường dẫn đích được bảo vệ: \(installDir)",
                "Protected target path: \(installDir)")
            return result
        }
        result.installDir = installDir
        result.pluginDir = pluginDir

        let report: (Int, String) -> Void = { pct, msg in
            progress?(pct, msg)
        }

        let cleanLaunchAgent = !opts.noAutostart || shouldCleanHostLaunchAgent(installDir: installDir)
        report(15, InstallerI18n.tr(
            "Đang dừng các tiến trình Watcher và daemon nền...",
            "Stopping background watcher and daemon processes..."))
        stopWatcherInDir(installDir, noAutostart: !cleanLaunchAgent) { msg in
            report(25, msg)
        }
        stopNativeDaemonInDir(pluginDir) { msg in
            report(30, msg)
        }

        report(40, InstallerI18n.tr(
            "Đang khôi phục các cửa sổ Antigravity Desktop đang mở qua CDP...",
            "Restoring active Antigravity Desktop windows via CDP..."))
        let port = CdpHelper.readPort(overridePort: opts.cdpPort)
        result.cdpPort = port

        var removeExpr: String?
        if let m = try? PluginManifest.load(baseDir: installDir), !m.removeExpression.isEmpty {
            removeExpr = m.removeExpression
        } else if let payloadDir = resolvePayloadDir(),
                  let m = try? PluginManifest.load(baseDir: payloadDir),
                  !m.removeExpression.isEmpty {
            removeExpr = m.removeExpression
        }
        let swarmRemoveExpr = readSwarmI18nRemoveExpression(installDir: installDir, payloadDir: resolvePayloadDir())

        if let port = port, let expr = removeExpr, !expr.isEmpty,
           let pages = try? CdpHelper.listPages(port: port) {
            for page in pages {
                if let session = try? CdpSession.connect(wsUrl: page.webSocketDebuggerUrl, timeoutMs: 3000) {
                    defer { session.close() }
                    if (try? session.evaluate(expr, awaitPromise: false)) != nil {
                        let title = redactSensitiveUrl(CdpHelper.shortTitle(page))
                        result.injectedPages.append(title)
                        report(55, InstallerI18n.tr(
                            "Đã khôi phục giao diện gốc: \(title)",
                            "Restored native UI: \(title)"))
                    }
                }
            }
        }
        if let port = port, !swarmRemoveExpr.isEmpty,
           let swarmTargets = try? listSwarmTargets(port: port) {
            for target in swarmTargets {
                if let session = try? CdpSession.connect(wsUrl: target.webSocketDebuggerUrl, timeoutMs: 2000) {
                    defer { session.close() }
                    if (try? session.evaluate(swarmRemoveExpr, awaitPromise: false)) != nil {
                        let title = redactSensitiveUrl(CdpHelper.shortTitle(target))
                        report(62, InstallerI18n.tr(
                            "Đã khôi phục khung Swarm gốc: \(title)",
                            "Restored native Swarm pane: \(title)"))
                    }
                }
            }
        }

        if cleanLaunchAgent {
            report(70, InstallerI18n.tr(
                "Đang gỡ mục tự khởi chạy LaunchAgent...",
                "Removing LaunchAgent auto-start item..."))
            unloadLaunchAgent()
            let agentsDir = (getLaunchAgentPlistPath() as NSString).deletingLastPathComponent
            for file in [launchAgentFileName, legacyLaunchAgentFileName] {
                let p = (agentsDir as NSString).appendingPathComponent(file)
                if FileManager.default.fileExists(atPath: p) && !isSymbolicLink(p) { try? FileManager.default.removeItem(atPath: p) }
            }
        }
        cleanupLegacyObsidianInstall(installDir: installDir, cleanAutostart: cleanLaunchAgent, migrateConfig: false, log: nil)

        if !opts.purgeData {
            backupUserConfigBeforeUninstall(installDir: installDir, pluginDir: pluginDir)
        }

        if !pluginDir.isEmpty {
            _ = CdpHelper.syncHostPluginRegistry(pluginDir: pluginDir, enable: false)
        }
        if !pluginDir.isEmpty && FileManager.default.fileExists(atPath: pluginDir) && !isSymbolicLink(pluginDir) {
            report(78, InstallerI18n.tr("Đang xóa thư mục plugin cục bộ: \(pluginDir)", "Removing local plugin directory: \(pluginDir)"))
            InstallManifestHelper.uninstallDirPreservingUserAssets(pluginDir, purgeData: opts.purgeData, isSymbolicLink: isSymbolicLink)
        }

        if shouldManageHostLauncher(opts: opts, installDir: installDir) {
            let launcherPath = resolveLauncherAppPath(opts: opts)
            result.launcherPath = launcherPath
            result.launcherRemoved = removeLosslessLauncherIfManaged(appPath: launcherPath) { msg in
                report(82, msg)
            }
        }

        report(86, InstallerI18n.tr(
            "Đang xóa thư mục cài đặt: \(installDir)",
            "Removing installation directory: \(installDir)"))
        if FileManager.default.fileExists(atPath: installDir) && !isSymbolicLink(installDir) {
            try? FileManager.default.removeItem(atPath: installDir)
        }

        if opts.purgeData {
            report(92, InstallerI18n.tr(
                "Đang xóa sạch cấu hình plugin và cache telemetry...",
                "Purging plugin configuration and telemetry caches..."))
            purgeUserPluginData(pluginDir: pluginDir)
        }

        result.ok = true
        result.headline = InstallerI18n.tr(
            "Đã gỡ và khôi phục giao diện gốc Antigravity Desktop",
            "Uninstalled and restored native Antigravity Desktop UI")
        result.detail = !result.injectedPages.isEmpty
            ? InstallerI18n.tr(
                "Đã dừng tiến trình nền, gỡ tự khởi chạy và khôi phục ngay \(result.injectedPages.count) cửa sổ đang mở.",
                "Stopped background processes, removed auto-start, and immediately restored \(result.injectedPages.count) open window(s).")
            : InstallerI18n.tr(
                "Đã dừng tiến trình nền, gỡ tự khởi chạy và dọn sạch tệp cài đặt.",
                "Stopped background processes, removed auto-start, and cleaned up installation files.")
        report(100, result.headline)
        return result
    }
}

final class FlippedView: NSView {
    override var isFlipped: Bool { return true }
}

final class InstallerAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private let opts: InstallerOptions
    private var window: NSWindow!
    private var statusHeadline: NSTextField!
    private var statusDetail: NSTextField!
    private var metaLabel: NSTextField!
    private var progressBar: NSProgressIndicator!
    private var logView: NSTextView!
    private var launcherCheckbox: NSButton!
    private var uninstallBtn: NSButton!
    private var openDirBtn: NSButton!
    private var installBtn: NSButton!
    private var launchAgBtn: NSButton!
    private var closeBtn: NSButton!

    private var activeInstallDir: String
    private var activePluginDir: String
    private var antigravityApp: String?
    private var busy = false

    init(opts: InstallerOptions) {
        self.opts = opts
        let rawDir = (opts.installDir?.isEmpty == false) ? opts.installDir! : InstallerCore.getDefaultInstallDir()
        self.activeInstallDir = URL(fileURLWithPath: rawDir).standardizedFileURL.path
        self.activePluginDir = InstallerCore.resolveNativePluginDir(opts: opts, resolvedInstallDir: self.activeInstallDir)
        super.init()
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(NSMenuItem(
            title: InstallerI18n.tr("Thoát AGY Prism Studio", "Quit AGY Prism Studio"),
            action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: "q"
        ))
        appMenuItem.submenu = appMenu

        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: InstallerI18n.tr("Sửa", "Edit"))
        editMenu.addItem(NSMenuItem(
            title: InstallerI18n.tr("Sao chép", "Copy"),
            action: #selector(NSText.copy(_:)),
            keyEquivalent: "c"
        ))
        editMenu.addItem(NSMenuItem(
            title: InstallerI18n.tr("Chọn tất cả", "Select All"),
            action: #selector(NSText.selectAll(_:)),
            keyEquivalent: "a"
        ))
        editMenuItem.submenu = editMenu

        NSApp.mainMenu = mainMenu
    }

    private static func srgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1.0) -> NSColor {
        return NSColor(srgbRed: r / 255.0, green: g / 255.0, blue: b / 255.0, alpha: a)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()

        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 588, height: 492),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        win.title = InstallerI18n.tr(
            "Trình cài đặt AGY Prism Studio",
            "AGY Prism Studio Installer")
        win.appearance = NSAppearance(named: .aqua)
        win.backgroundColor = Self.srgb(248, 246, 243)
        win.isReleasedWhenClosed = false
        win.delegate = self

        let root = FlippedView(frame: NSRect(x: 0, y: 0, width: 588, height: 492))
        win.contentView = root

        // Header
        let header = FlippedView(frame: NSRect(x: 0, y: 0, width: 588, height: 80))
        header.wantsLayer = true
        header.layer?.backgroundColor = Self.srgb(26, 25, 24).cgColor
        root.addSubview(header)

        let iconView = NSImageView(frame: NSRect(x: 20, y: 18, width: 44, height: 44))
        iconView.image = NSApp.applicationIconImage
        iconView.imageScaling = .scaleProportionallyUpOrDown
        header.addSubview(iconView)

        let titleLabel = NSTextField(labelWithString: InstallerI18n.tr(
            "Trình cài đặt AGY Prism Studio",
            "AGY Prism Studio Installer"))
        titleLabel.frame = NSRect(x: 76, y: 15, width: 492, height: 24)
        titleLabel.textColor = Self.srgb(250, 248, 245)
        titleLabel.font = NSFont.systemFont(ofSize: 17, weight: .bold)
        header.addSubview(titleLabel)

        let subtitleLabel = NSTextField(labelWithString: InstallerI18n.tr(
            "Nâng cấp UI tức thì bảo toàn gốc, thanh trượt Effort & Token HUD cho Antigravity Desktop",
            "Lossless real-time UI enhancements, effort slider & Token HUD for Antigravity Desktop"))
        subtitleLabel.frame = NSRect(x: 76, y: 45, width: 492, height: 18)
        subtitleLabel.textColor = Self.srgb(217, 119, 87)
        subtitleLabel.font = NSFont.systemFont(ofSize: 12, weight: .regular)
        header.addSubview(subtitleLabel)

        // Status card
        let card = FlippedView(frame: NSRect(x: 20, y: 96, width: 548, height: 118))
        card.wantsLayer = true
        card.layer?.backgroundColor = NSColor.white.cgColor
        card.layer?.borderColor = Self.srgb(222, 217, 209).cgColor
        card.layer?.borderWidth = 1.0
        card.layer?.cornerRadius = 6.0
        root.addSubview(card)

        statusHeadline = NSTextField(labelWithString: opts.uninstall
            ? InstallerI18n.tr("Đang chuẩn bị gỡ cài đặt và khôi phục giao diện gốc...", "Preparing to uninstall and restore native UI...")
            : InstallerI18n.tr("Đang kiểm tra môi trường Antigravity cục bộ...", "Detecting local Antigravity environment..."))
        statusHeadline.frame = NSRect(x: 14, y: 12, width: 520, height: 24)
        statusHeadline.textColor = Self.srgb(28, 25, 23)
        statusHeadline.font = NSFont.systemFont(ofSize: 14, weight: .bold)
        statusHeadline.lineBreakMode = .byTruncatingTail
        card.addSubview(statusHeadline)

        statusDetail = NSTextField(wrappingLabelWithString: opts.uninstall
            ? InstallerI18n.tr(
                "Xác nhận gỡ cài đặt AGY Prism Studio, dừng các tiến trình nền và khôi phục giao diện gốc.",
                "Please confirm uninstalling AGY Prism Studio, stopping background processes, and restoring the native UI.")
            : InstallerI18n.tr(
                "Đang kiểm tra sơ bộ chỉ đọc trên Antigravity Desktop; chờ xác nhận...",
                "Running read-only preflight checks on Antigravity Desktop; waiting for your confirmation..."))
        statusDetail.frame = NSRect(x: 14, y: 40, width: 520, height: 40)
        statusDetail.textColor = Self.srgb(87, 83, 78)
        statusDetail.font = NSFont.systemFont(ofSize: 12, weight: .regular)
        statusDetail.maximumNumberOfLines = 2
        card.addSubview(statusDetail)

        metaLabel = NSTextField(labelWithString: InstallerI18n.tr(
            "Thư mục plugin: \(activePluginDir)",
            "Plugin Dir: \(activePluginDir)"))
        metaLabel.frame = NSRect(x: 14, y: 88, width: 520, height: 18)
        metaLabel.textColor = Self.srgb(120, 113, 108)
        metaLabel.font = NSFont.systemFont(ofSize: 11, weight: .regular)
        metaLabel.lineBreakMode = .byTruncatingMiddle
        card.addSubview(metaLabel)

        // Progress bar
        progressBar = NSProgressIndicator(frame: NSRect(x: 20, y: 224, width: 548, height: 14))
        progressBar.isIndeterminate = false
        progressBar.minValue = 0
        progressBar.maxValue = 100
        progressBar.doubleValue = 0
        root.addSubview(progressBar)

        // Log area
        let scroll = NSScrollView(frame: NSRect(x: 20, y: 248, width: 548, height: 144))
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder
        let tv = NSTextView(frame: NSRect(x: 0, y: 0, width: 530, height: 140))
        tv.isEditable = false
        tv.isSelectable = true
        tv.backgroundColor = Self.srgb(252, 251, 249)
        tv.textColor = Self.srgb(41, 37, 36)
        tv.font = NSFont.monospacedSystemFont(ofSize: 11.5, weight: .regular)
        tv.isVerticallyResizable = true
        tv.isHorizontallyResizable = false
        tv.autoresizingMask = [.width]
        tv.textContainer?.widthTracksTextView = true
        scroll.documentView = tv
        root.addSubview(scroll)
        self.logView = tv

        // Optional lossless wrapper launcher checkbox (checked by default)
        launcherCheckbox = NSButton(
            checkboxWithTitle: InstallerI18n.tr(
                "Tạo trình khởi chạy bảo toàn gốc (~/Applications/Antigravity Prism.app, ghim Dock)",
                "Create lossless launcher (~/Applications/Antigravity Prism.app, pin to Dock)"),
            target: self,
            action: #selector(handleLauncherToggle)
        )
        launcherCheckbox.frame = NSRect(x: 20, y: 402, width: 548, height: 22)
        launcherCheckbox.state = opts.createLauncher ? .on : .off
        launcherCheckbox.font = NSFont.systemFont(ofSize: 12, weight: .regular)
        launcherCheckbox.isHidden = opts.uninstall
        root.addSubview(launcherCheckbox)

        // Buttons
        uninstallBtn = NSButton(
            title: InstallerI18n.tr("Gỡ & khôi phục", "Uninstall & Restore"),
            target: self,
            action: #selector(handleUninstallClick)
        )
        uninstallBtn.frame = NSRect(x: 20, y: 440, width: 144, height: 32)
        uninstallBtn.bezelStyle = .rounded
        uninstallBtn.isEnabled = false
        root.addSubview(uninstallBtn)

        openDirBtn = NSButton(
            title: InstallerI18n.tr("Mở cấu hình", "Open Config Dir"),
            target: self,
            action: #selector(handleOpenDirClick)
        )
        openDirBtn.frame = NSRect(x: 172, y: 440, width: 118, height: 32)
        openDirBtn.bezelStyle = .rounded
        openDirBtn.isEnabled = false
        root.addSubview(openDirBtn)

        installBtn = NSButton(
            title: InstallerI18n.tr("Cài đặt ngay", "Install Now"),
            target: self,
            action: #selector(handleInstallClick)
        )
        installBtn.frame = NSRect(x: 304, y: 440, width: 148, height: 32)
        installBtn.bezelStyle = .rounded
        installBtn.keyEquivalent = "\r"
        installBtn.isHidden = opts.uninstall
        installBtn.isEnabled = false
        root.addSubview(installBtn)

        launchAgBtn = NSButton(
            title: InstallerI18n.tr("Mở Antigravity", "Launch Antigravity"),
            target: self,
            action: #selector(handleLaunchAgClick)
        )
        launchAgBtn.frame = NSRect(x: 304, y: 440, width: 148, height: 32)
        launchAgBtn.bezelStyle = .rounded
        launchAgBtn.isHidden = true
        launchAgBtn.isEnabled = false
        root.addSubview(launchAgBtn)

        closeBtn = NSButton(
            title: InstallerI18n.tr("Hủy", "Cancel"),
            target: self,
            action: #selector(handleCloseClick)
        )
        closeBtn.frame = NSRect(x: 460, y: 440, width: 108, height: 32)
        closeBtn.bezelStyle = .rounded
        closeBtn.keyEquivalent = "\u{1b}"
        closeBtn.isEnabled = true
        root.addSubview(closeBtn)

        win.center()
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        self.window = win

        startInitialAction()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        return !busy
    }

    @objc private func handleLauncherToggle() {
        opts.createLauncher = (launcherCheckbox.state == .on)
        opts.explicitLauncherFlag = true
    }

    private func appendLog(_ msg: String) {
        let df = DateFormatter()
        df.dateFormat = "HH:mm:ss"
        let line = "[\(df.string(from: Date()))] \(msg)\n"
        DispatchQueue.main.async {
            let attr = NSAttributedString(
                string: line,
                attributes: [
                    .font: NSFont.monospacedSystemFont(ofSize: 11.5, weight: .regular),
                    .foregroundColor: Self.srgb(41, 37, 36),
                ]
            )
            self.logView.textStorage?.append(attr)
            self.logView.scrollToEndOfDocument(nil)
        }
    }

    private func updateProgress(_ pct: Int, _ msg: String) {
        let clamped = Double(max(0, min(100, pct)))
        DispatchQueue.main.async {
            self.progressBar.doubleValue = clamped
        }
        appendLog(msg)
    }

    private func setButtonsEnabled(_ enabled: Bool) {
        uninstallBtn.isEnabled = enabled
        openDirBtn.isEnabled = enabled
        installBtn.isEnabled = enabled
        launchAgBtn.isEnabled = enabled
        closeBtn.isEnabled = enabled
        launcherCheckbox.isEnabled = enabled
    }

    private func startInitialAction() {
        if opts.uninstall {
            let alert = NSAlert()
            alert.messageText = InstallerI18n.tr("Xác nhận gỡ cài đặt", "Confirm Uninstall")
            alert.informativeText = InstallerI18n.tr(
                "Xác nhận gỡ cài đặt AGY Prism Studio và khôi phục giao diện gốc Antigravity Desktop?",
                "Are you sure you want to uninstall AGY Prism Studio and restore the native Antigravity Desktop UI?")
            alert.alertStyle = .informational
            alert.addButton(withTitle: InstallerI18n.tr("Gỡ cài đặt", "Uninstall"))
            alert.addButton(withTitle: InstallerI18n.tr("Hủy", "Cancel"))
            if alert.runModal() == .alertFirstButtonReturn {
                executeUninstall()
            } else {
                window.close()
            }
        } else {
            prepareInstallChoice()
        }
    }

    private func prepareInstallChoice() {
        setButtonsEnabled(false)
        closeBtn.isEnabled = true
        let installDir = activeInstallDir
        let pluginDir = activePluginDir
        DispatchQueue.global(qos: .userInitiated).async {
            let fm = FileManager.default
            let ag = InstallerCore.detectAntigravityDesktop()
            let hasNative = !pluginDir.isEmpty && fm.fileExists(atPath: (pluginDir as NSString).appendingPathComponent("plugin.json"))
            let hasWatcher = fm.fileExists(atPath: (installDir as NSString).appendingPathComponent("agy-prism-studio-watcher"))
            let alreadyInstalled = hasNative || hasWatcher
            let hasDir = (!pluginDir.isEmpty && fm.fileExists(atPath: pluginDir)) || fm.fileExists(atPath: installDir)
            let port = CdpHelper.readPort(overridePort: self.opts.cdpPort)

            DispatchQueue.main.async {
                self.antigravityApp = ag.appPath
                if alreadyInstalled {
                    self.statusHeadline.stringValue = InstallerI18n.tr(
                        "Đã phát hiện bản cài đặt AGY Prism Studio",
                        "Existing AGY Prism Studio Installation Found")
                    self.statusHeadline.textColor = Self.srgb(28, 25, 23)
                    self.statusDetail.stringValue = InstallerI18n.tr(
                        "Nhấp \"Cài lại / Nâng cấp\" để cập nhật giữ nguyên cấu hình, hoặc \"Gỡ & khôi phục\" để gỡ bỏ và khôi phục giao diện gốc.",
                        "Click \"Reinstall / Upgrade\" to update while keeping your settings, or \"Uninstall & Restore\" to remove and restore the native UI.")
                    self.installBtn.title = InstallerI18n.tr("Cài lại / Nâng cấp", "Reinstall / Upgrade")
                } else {
                    self.statusHeadline.stringValue = InstallerI18n.tr(
                        "Cài đặt AGY Prism Studio?",
                        "Install AGY Prism Studio?")
                    self.statusHeadline.textColor = Self.srgb(28, 25, 23)
                    self.statusDetail.stringValue = InstallerI18n.tr(
                        "Triển khai plugin cục bộ và Watcher LaunchAgent mà không sửa tệp gốc Antigravity.app. Nhấp \"Cài đặt ngay\" để tiếp tục.",
                        "Deploys the local plugin and LaunchAgent watcher without modifying Antigravity.app binaries. Click \"Install Now\" to proceed.")
                    self.installBtn.title = InstallerI18n.tr("Cài đặt ngay", "Install Now")
                }

                let agSummary: String
                if let appPath = ag.appPath, !appPath.isEmpty {
                    let ver = (ag.version?.isEmpty == false)
                        ? "v\(ag.version!)"
                        : InstallerI18n.tr("Đã phát hiện", "Detected")
                    let runState: String
                    if ag.isRunning {
                        runState = port != nil
                            ? InstallerI18n.tr("Đang chạy · Cổng \(port!)", "Running · Port \(port!)")
                            : InstallerI18n.tr("Đang chạy", "Running")
                    } else {
                        runState = InstallerI18n.tr("Không chạy", "Not Running")
                    }
                    agSummary = "Antigravity: \(ver) (\(runState))"
                } else {
                    agSummary = InstallerI18n.tr(
                        "Chưa thấy Antigravity (hỗ trợ cài đặt trước)",
                        "Antigravity not detected (pre-install supported)")
                }
                self.metaLabel.stringValue = "\(agSummary) | \(pluginDir)"

                self.appendLog(InstallerI18n.tr(
                    "Kiểm tra sơ bộ chỉ đọc hoàn tất; chưa thực hiện thay đổi nào.",
                    "Read-only preflight check completed; no changes have been made yet."))
                self.appendLog(InstallerI18n.tr("Thư mục plugin gốc: \(pluginDir)", "Native plugin dir: \(pluginDir)"))
                self.appendLog(InstallerI18n.tr("Thư mục cài đặt Watcher: \(installDir)", "Watcher install dir: \(installDir)"))
                if let appPath = ag.appPath, !appPath.isEmpty {
                    self.appendLog(InstallerI18n.tr(
                        "Đã phát hiện Antigravity Desktop: \(appPath)",
                        "Detected Antigravity Desktop: \(appPath)"))
                }

                self.progressBar.doubleValue = 0
                self.launchAgBtn.isHidden = true
                self.installBtn.isHidden = false
                self.installBtn.isEnabled = true
                self.installBtn.keyEquivalent = "\r"
                self.launcherCheckbox.isHidden = false
                self.launcherCheckbox.isEnabled = true
                self.uninstallBtn.isEnabled = alreadyInstalled
                self.openDirBtn.isEnabled = hasDir
                self.closeBtn.title = InstallerI18n.tr("Hủy", "Cancel")
                self.closeBtn.keyEquivalent = "\u{1b}"
                self.closeBtn.isEnabled = true
            }
        }
    }

    @objc private func handleInstallClick() {
        executeInstall()
    }

    private func executeInstall() {
        if busy { return }
        busy = true
        opts.createLauncher = (launcherCheckbox.state == .on)
        statusHeadline.stringValue = InstallerI18n.tr(
            "Đang cài đặt và cấu hình Antigravity Desktop...",
            "Installing and configuring Antigravity Desktop...")
        statusHeadline.textColor = Self.srgb(28, 25, 23)
        statusDetail.stringValue = InstallerI18n.tr(
            "Đang triển khai plugin cục bộ và Watcher nền, vui lòng chờ...",
            "Deploying local plugin and background watcher, please wait...")
        progressBar.doubleValue = 5
        setButtonsEnabled(false)
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let res = try InstallerCore.runInstall(opts: self.opts) { pct, msg in
                    self.updateProgress(pct, msg)
                }
                DispatchQueue.main.async {
                    self.activeInstallDir = res.installDir
                    if !res.pluginDir.isEmpty { self.activePluginDir = res.pluginDir }
                    self.antigravityApp = res.antigravityApp
                    self.statusHeadline.stringValue = res.headline
                    self.statusHeadline.textColor = Self.srgb(21, 128, 61)
                    self.statusDetail.stringValue = res.detail
                    self.metaLabel.stringValue = InstallerI18n.tr(
                        "Cấu hình: \(res.configSummary)",
                        "Config: \(res.configSummary)")
                    self.openDirBtn.isEnabled = FileManager.default.fileExists(atPath: self.activePluginDir) || FileManager.default.fileExists(atPath: self.activeInstallDir)
                    self.uninstallBtn.isEnabled = true
                    self.launcherCheckbox.isEnabled = true
                    let showLaunch = (self.antigravityApp != nil && res.injectedPages.isEmpty && !res.bareHostDetected)
                    self.launchAgBtn.isHidden = !showLaunch
                    self.launchAgBtn.isEnabled = showLaunch
                    self.installBtn.isHidden = showLaunch
                    if !showLaunch {
                        self.installBtn.title = InstallerI18n.tr("Cài đặt lại", "Reinstall")
                        self.installBtn.isEnabled = true
                        self.installBtn.keyEquivalent = ""
                    }
                    self.busy = false
                    self.closeBtn.title = InstallerI18n.tr("Xong & Đóng", "Done & Close")
                    self.closeBtn.keyEquivalent = "\r"
                    self.closeBtn.isEnabled = true

                    let env = ProcessInfo.processInfo.environment
                    if res.bareHostDetected &&
                       !self.opts.silent &&
                       !self.opts.noRelaunchPrompt &&
                       env["PRISM_NO_RELAUNCH_PROMPT"] != "1" &&
                       env["AG_PRISM_NO_RELAUNCH_PROMPT"] != "1",
                       let bare = CdpHelper.findBareAntigravityMainProcess() {
                        let alert = NSAlert()
                        alert.messageText = InstallerStrings.bareRelaunchPromptTitle()
                        alert.informativeText = InstallerStrings.bareRelaunchPromptMessage()
                        alert.alertStyle = .informational
                        alert.addButton(withTitle: InstallerI18n.tr("Mở lại ngay", "Relaunch Now"))
                        alert.addButton(withTitle: InstallerI18n.tr("Để sau", "Later"))
                        let confirmed = (alert.runModal() == .alertFirstButtonReturn)
                        CdpHelper.recordPromptedForHost(
                            pid: bare.pid,
                            startTimeMs: bare.startTimeMs,
                            decision: confirmed ? "yes" : "no",
                            installDir: res.installDir,
                            pluginDir: res.pluginDir
                        )
                        if confirmed {
                            self.busy = true
                            self.closeBtn.isEnabled = false
                            self.statusHeadline.stringValue = InstallerI18n.tr(
                                "Đang mở lại Antigravity kèm cờ cổng cầu nối CDP...",
                                "Relaunching Antigravity with optical bridge flag...")
                            DispatchQueue.global(qos: .userInitiated).async {
                                let ok = CdpHelper.relaunchAntigravityWithCdp(host: bare, waitExitMs: 15000) { m in
                                    self.appendLog(m)
                                }
                                if ok {
                                    for _ in 0..<24 {
                                        if let newPort = CdpHelper.readPort(overridePort: nil) {
                                            if !self.opts.noNativeDaemon && res.nativePluginDeployed {
                                                _ = CdpHelper.ensureNativeDaemonRunning(
                                                    pluginDir: res.pluginDir,
                                                    cdpPort: newPort,
                                                    preferredApp: res.antigravityApp
                                                ) { m in self.appendLog(m) }
                                            }
                                            break
                                        }
                                        Thread.sleep(forTimeInterval: 0.35)
                                    }
                                }
                                DispatchQueue.main.async {
                                    if ok {
                                        self.statusHeadline.stringValue = InstallerI18n.tr(
                                            "Đã cài đặt! Đã mở lại và kích hoạt Antigravity",
                                            "Installed! Antigravity relaunched and activated")
                                        self.statusDetail.stringValue = InstallerI18n.tr(
                                            "Đã mở lại Antigravity với --remote-debugging-port=0 và kích hoạt plugin cục bộ cùng daemon nền.",
                                            "Relaunched Antigravity with --remote-debugging-port=0 and activated the local plugin and background daemon.")
                                    }
                                    self.busy = false
                                    self.closeBtn.isEnabled = true
                                }
                            }
                        }
                    }
                }
            } catch {
                self.appendLog(InstallerI18n.tr(
                    "[✗] Lỗi: \(error.localizedDescription)",
                    "[✗] Error: \(error.localizedDescription)"))
                DispatchQueue.main.async {
                    self.statusHeadline.stringValue = InstallerI18n.tr("Cài đặt thất bại", "Installation Failed")
                    self.statusHeadline.textColor = Self.srgb(185, 28, 28)
                    self.statusDetail.stringValue = error.localizedDescription
                    self.launchAgBtn.isHidden = true
                    self.installBtn.isHidden = false
                    self.installBtn.title = InstallerI18n.tr("Thử cài lại", "Retry Install")
                    self.installBtn.isEnabled = true
                    self.installBtn.keyEquivalent = "\r"
                    self.launcherCheckbox.isEnabled = true
                    self.busy = false
                    self.closeBtn.title = InstallerI18n.tr("Đóng", "Close")
                    self.closeBtn.keyEquivalent = "\u{1b}"
                    self.closeBtn.isEnabled = true
                }
            }
        }
    }

    @objc private func handleUninstallClick() {
        let alert = NSAlert()
        alert.messageText = InstallerI18n.tr("Gỡ cài đặt & khôi phục giao diện gốc", "Uninstall & Restore Native UI")
        alert.informativeText = InstallerI18n.tr(
            "Xác nhận gỡ cài đặt AGY Prism Studio, dừng các tiến trình nền và khôi phục ngay giao diện gốc Antigravity?",
            "Confirm uninstalling AGY Prism Studio, stopping background processes, and immediately restoring the native Antigravity UI?")
        alert.alertStyle = .warning
        alert.addButton(withTitle: InstallerI18n.tr("Gỡ cài đặt", "Uninstall"))
        alert.addButton(withTitle: InstallerI18n.tr("Hủy", "Cancel"))
        if alert.runModal() == .alertFirstButtonReturn {
            executeUninstall()
        }
    }

    private func executeUninstall() {
        if busy { return }
        busy = true
        statusHeadline.stringValue = InstallerI18n.tr(
            "Đang gỡ AGY Prism Studio và khôi phục giao diện gốc...",
            "Uninstalling AGY Prism Studio and restoring native UI...")
        statusHeadline.textColor = Self.srgb(28, 25, 23)
        statusDetail.stringValue = InstallerI18n.tr(
            "Đang dừng tiến trình nền và dọn tệp plugin, vui lòng chờ...",
            "Stopping background processes and cleaning up plugin files, please wait...")
        progressBar.doubleValue = 5
        setButtonsEnabled(false)
        DispatchQueue.global(qos: .userInitiated).async {
            let res = InstallerCore.runUninstall(opts: self.opts) { pct, msg in
                self.updateProgress(pct, msg)
            }
            DispatchQueue.main.async {
                self.statusHeadline.stringValue = res.headline
                self.statusHeadline.textColor = Self.srgb(3, 105, 161)
                self.statusDetail.stringValue = res.detail
                self.metaLabel.stringValue = InstallerI18n.tr(
                    "Đã dọn thư mục: \(res.installDir)",
                    "Cleaned directory: \(res.installDir)")
                self.openDirBtn.isEnabled = false
                self.uninstallBtn.isEnabled = false
                self.launchAgBtn.isHidden = true
                self.installBtn.isHidden = false
                self.installBtn.title = InstallerI18n.tr("Cài đặt lại", "Reinstall")
                self.installBtn.isEnabled = true
                self.installBtn.keyEquivalent = ""
                self.launcherCheckbox.isEnabled = true
                self.busy = false
                self.closeBtn.title = InstallerI18n.tr("Xong & Đóng", "Done & Close")
                self.closeBtn.keyEquivalent = "\r"
                self.closeBtn.isEnabled = true
            }
        }
    }

    @objc private func handleOpenDirClick() {
        let fm = FileManager.default
        let targetDir = (!activePluginDir.isEmpty && fm.fileExists(atPath: activePluginDir)) ? activePluginDir : activeInstallDir
        if fm.fileExists(atPath: targetDir) {
            NSWorkspace.shared.open(URL(fileURLWithPath: targetDir))
        }
    }

    @objc private func handleLaunchAgClick() {
        if let appPath = antigravityApp, FileManager.default.fileExists(atPath: appPath) {
            let normalizedApp = CdpHelper.normalizeAntigravityAppPath(appPath)
            let openProc = Process()
            openProc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            openProc.arguments = ["-na", normalizedApp, "--args", CdpHelper.cdpOptInFlag]
            var cleanEnv = ProcessInfo.processInfo.environment
            cleanEnv.removeValue(forKey: "ELECTRON_RUN_AS_NODE")
            openProc.environment = cleanEnv
            openProc.standardOutput = FileHandle.nullDevice
            openProc.standardError = FileHandle.nullDevice
            try? openProc.run()
        }
    }

    @objc private func handleCloseClick() {
        window.close()
    }
}

func parseInstallerArgs(_ args: [String]) -> InstallerOptions {
    let opts = InstallerOptions()
    var i = 1
    while i < args.count {
        let a = args[i]
        if a.hasPrefix("-psn_") {
            i += 1
            continue
        }
        if a == "--uninstall" { opts.uninstall = true }
        else if a == "--silent" || a == "/S" || a == "-s" { opts.silent = true }
        else if a == "--popup" { opts.popup = true }
        else if a == "--status" { opts.statusOnly = true }
        else if a == "--no-autostart" { opts.noAutostart = true }
        else if a == "--no-kill-legacy" { opts.noKillLegacy = true }
        else if a == "--no-native-daemon" { opts.noNativeDaemon = true }
        else if a == "--no-relaunch-prompt" { opts.noRelaunchPrompt = true }
        else if a == "--auto-relaunch" { opts.noAutoRelaunch = false }
        else if a == "--no-auto-relaunch" { opts.noAutoRelaunch = true }
        else if a == "--purge-data" { opts.purgeData = true }
        else if a == "--create-launcher" {
            opts.createLauncher = true
            opts.explicitLauncherFlag = true
        }
        else if a == "--no-launcher" {
            opts.createLauncher = false
            opts.explicitLauncherFlag = true
        }
        else if a == "--launcher-dir" && i + 1 < args.count {
            i += 1
            opts.launcherDir = args[i]
            opts.explicitLauncherFlag = true
        }
        else if a == "--lang" && i + 1 < args.count {
            i += 1
            opts.lang = args[i]
            InstallerI18n.setExplicitLanguage(args[i])
        }
        else if a.hasPrefix("--lang=") {
            let val = String(a.dropFirst("--lang=".count))
            opts.lang = val
            InstallerI18n.setExplicitLanguage(val)
        }
        else if a == "--install-dir" && i + 1 < args.count { i += 1; opts.installDir = args[i] }
        else if a == "--plugin-dir" && i + 1 < args.count { i += 1; opts.pluginDir = args[i] }
        else if a == "--cdp-port" && i + 1 < args.count {
            i += 1
            if let p = Int(args[i]), p > 0 { opts.cdpPort = p }
        }
        else if a == "--out" && i + 1 < args.count { i += 1; opts.outFile = args[i] }
        i += 1
    }
    return opts
}

func writeOperationOutFile(_ outFile: String?, res: OperationResult) {
    guard let outFile = outFile, !outFile.isEmpty else { return }
    let d: [String: JsonValue] = [
        "ok": .bool(res.ok),
        "mode": .string(res.mode),
        "headline": .string(res.headline),
        "detail": .string(res.detail),
        "installDir": .string(res.installDir),
        "pluginDir": .string(res.pluginDir),
        "nativePluginDeployed": .bool(res.nativePluginDeployed),
        "nativeDaemonStarted": .bool(res.nativeDaemonStarted),
        "bareHostDetected": .bool(res.bareHostDetected),
        "launcherCreated": .bool(res.launcherCreated),
        "launcherRemoved": .bool(res.launcherRemoved),
        "launcherPath": res.launcherPath.map { .string($0) } ?? .null,
        "antigravityApp": res.antigravityApp.map { .string($0) } ?? .null,
        "antigravityVersion": res.antigravityVersion.map { .string($0) } ?? .null,
        "cdpPort": res.cdpPort.map { .int(Int64($0)) } ?? .null,
        "injectedPages": .array(res.injectedPages.map { .string($0) }),
        "preservedExistingConfig": .bool(res.preservedExistingConfig),
        "warnings": .array(res.warnings.map { .string($0) }),
    ]
    let text = MiniJson.stringify(.object(d), pretty: true) + "\n"
    try? text.write(toFile: outFile, atomically: true, encoding: .utf8)
}

func runInstallerMain() -> Int32 {
    let opts = parseInstallerArgs(CommandLine.arguments)

    if opts.statusOnly {
        let rawDir = (opts.installDir?.isEmpty == false) ? opts.installDir! : InstallerCore.getDefaultInstallDir()
        let dir = URL(fileURLWithPath: rawDir).standardizedFileURL.path
        let pluginDir = InstallerCore.resolveNativePluginDir(opts: opts, resolvedInstallDir: dir)
        let ag = InstallerCore.detectAntigravityDesktop()
        let port = CdpHelper.readPort(overridePort: opts.cdpPort)
        let watcherPath = (dir as NSString).appendingPathComponent(InstallerCore.watcherExeName)
        let launcherPath = InstallerCore.resolveLauncherAppPath(opts: opts)
        let fm = FileManager.default
        let st: [String: JsonValue] = [
            "installed": .bool(fm.fileExists(atPath: dir) && fm.fileExists(atPath: watcherPath)),
            "installDir": .string(dir),
            "pluginDir": .string(pluginDir),
            "nativePluginInstalled": .bool(!pluginDir.isEmpty && fm.fileExists(atPath: (pluginDir as NSString).appendingPathComponent("plugin.json"))),
            "nativeDaemonAlive": .bool(!pluginDir.isEmpty && CdpHelper.isNativeDaemonAlive(pluginDir: pluginDir)),
            "launchAgent": .bool(fm.fileExists(atPath: InstallerCore.getLaunchAgentPlistPath())),
            "launcherInstalled": .bool(InstallerCore.isManagedLauncherBundle(at: launcherPath)),
            "launcherPath": .string(launcherPath),
            "antigravityApp": ag.appPath.map { .string($0) } ?? .null,
            "antigravityVersion": ag.version.map { .string($0) } ?? .null,
            "antigravityRunning": .bool(ag.isRunning),
            "cdpPort": port.map { .int(Int64($0)) } ?? .null,
        ]
        let json = MiniJson.stringify(.object(st), pretty: true) + "\n"
        if let outFile = opts.outFile, !outFile.isEmpty {
            try? json.write(toFile: outFile, atomically: true, encoding: .utf8)
        } else {
            print(json, terminator: "")
        }
        return 0
    }

    if opts.silent {
        do {
            let res = opts.uninstall
                ? InstallerCore.runUninstall(opts: opts, progress: nil)
                : try InstallerCore.runInstall(opts: opts, progress: nil)
            writeOperationOutFile(opts.outFile, res: res)
            if opts.popup {
                let app = NSApplication.shared
                app.setActivationPolicy(.accessory)
                let alert = NSAlert()
                alert.messageText = res.headline
                alert.informativeText = res.detail
                alert.runModal()
            }
            return res.ok ? 0 : 1
        } catch {
            if let outFile = opts.outFile, !outFile.isEmpty {
                let errObj: [String: JsonValue] = [
                    "ok": .bool(false),
                    "error": .string(error.localizedDescription),
                    "errorType": .string(String(describing: type(of: error))),
                ]
                let text = MiniJson.stringify(.object(errObj), pretty: true) + "\n"
                try? text.write(toFile: outFile, atomically: true, encoding: .utf8)
            } else {
                _ = fputs("[AGY Prism Studio Installer] Error: \(error.localizedDescription)\n", stderr)
            }
            if opts.popup {
                let app = NSApplication.shared
                app.setActivationPolicy(.accessory)
                let alert = NSAlert()
                alert.alertStyle = .critical
                alert.messageText = InstallerI18n.tr(
                    "Thao tác AGY Prism Studio thất bại",
                    "AGY Prism Studio Operation Failed")
                alert.informativeText = error.localizedDescription
                alert.runModal()
            }
            return 1
        }
    }

    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let delegate = InstallerAppDelegate(opts: opts)
    app.delegate = delegate
    app.run()
    return 0
}

exit(runInstallerMain())
