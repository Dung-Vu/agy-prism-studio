import Foundation
#if canImport(Darwin)
import Darwin
#endif

struct FrameContextMeta {
    let frameId: String
    let isDefault: Bool
    let contextType: String
}

final class AttachedEntry {
    let session: CdpSession
    var scriptId: String?
    var omniScriptId: String?
    var inlineDiffScriptId: String?
    var runtimeChannelScriptIds: [String: String] = [:]
    let title: String
    private let ctxLock = NSLock()
    var mainFrameId: String = ""
    var hasFrameTree: Bool = false
    var hostVerified: Bool = false
    private var bindingsAdded: Bool = false
    var contextFrames: [Int: FrameContextMeta] = [:]

    init(session: CdpSession, scriptId: String? = nil, omniScriptId: String? = nil, inlineDiffScriptId: String? = nil, title: String) {
        self.session = session; self.scriptId = scriptId; self.omniScriptId = omniScriptId; self.inlineDiffScriptId = inlineDiffScriptId; self.title = title
    }

    func setMainFrame(_ id: String, revokeHost: Bool = false) { guard !id.isEmpty else { return }; ctxLock.lock(); mainFrameId = id; hasFrameTree = true; if revokeHost { hostVerified = false }; ctxLock.unlock() }
    func setHostVerified(_ v: Bool) { ctxLock.lock(); hostVerified = v; ctxLock.unlock() }
    func isHostVerified() -> Bool { ctxLock.lock(); defer { ctxLock.unlock() }; return hostVerified }
    func claimBindingsAdd() -> Bool { ctxLock.lock(); defer { ctxLock.unlock() }; if bindingsAdded { return false }; bindingsAdded = true; return true }
    func resetBindingsAdded() { ctxLock.lock(); bindingsAdded = false; ctxLock.unlock() }
    func recordContext(id: Int, meta: FrameContextMeta) { ctxLock.lock(); contextFrames[id] = meta; ctxLock.unlock() }
    func removeContext(id: Int) {
        ctxLock.lock()
        if let m = contextFrames.removeValue(forKey: id), m.isDefault, m.contextType == "default", !mainFrameId.isEmpty, m.frameId == mainFrameId { hostVerified = false }
        ctxLock.unlock()
    }
    func clearContexts() { ctxLock.lock(); contextFrames.removeAll(); hostVerified = false; ctxLock.unlock() }

    func isTrustedMainFrameBinding(_ params: [String: JsonValue]) -> Bool {
        ctxLock.lock()
        defer { ctxLock.unlock() }
        guard hostVerified, hasFrameTree, !mainFrameId.isEmpty,
              let ctxId = params["executionContextId"]?.intValue,
              let meta = contextFrames[ctxId],
              meta.isDefault, meta.contextType == "default",
              !meta.frameId.isEmpty, meta.frameId == mainFrameId else { return false }
        return true
    }
}

final class WatcherApp {
    private let baseDir: String
    private let pluginDir: String
    private let logFile: String
    private let pidFile: String
    private let lockFile: String
    private let isWatch: Bool
    private let noNativeDaemon: Bool
    private let noRelaunchPrompt: Bool
    private let noAutoRelaunchCliFlag: Bool
    private let logLock = NSLock()
    private let promptedHostsLock = NSLock()
    private var promptedHostKeys: Set<String> = []

    init(baseDir: String, pluginDir: String, isWatch: Bool, noNativeDaemon: Bool = false, noRelaunchPrompt: Bool = false, noAutoRelaunch: Bool = false) {
        self.baseDir = baseDir
        self.pluginDir = pluginDir
        self.logFile = (baseDir as NSString).appendingPathComponent("watch.log")
        self.pidFile = (baseDir as NSString).appendingPathComponent(".watch.pid")
        self.lockFile = (baseDir as NSString).appendingPathComponent(".watch.lock")
        self.isWatch = isWatch
        self.noNativeDaemon = noNativeDaemon || (ProcessInfo.processInfo.environment["AG_PRISM_NO_NATIVE_DAEMON"] == "1")
        self.noRelaunchPrompt = noRelaunchPrompt
        self.noAutoRelaunchCliFlag = noAutoRelaunch
    }

    func log(_ line: String) {
        guard isWatch else { return }
        logLock.lock()
        defer { logLock.unlock() }
        let fm = FileManager.default
        if let attrs = try? fm.attributesOfItem(atPath: logFile),
           let size = attrs[.size] as? NSNumber,
           size.int64Value > 1024 * 1024 {
            try? "".write(toFile: logFile, atomically: false, encoding: .utf8)
        }
        let fmt = ISO8601DateFormatter()
        fmt.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let entry = "[\(fmt.string(from: Date()))] \(line)\n"
        guard let data = entry.data(using: .utf8) else { return }
        if !fm.fileExists(atPath: logFile) {
            fm.createFile(atPath: logFile, contents: data, attributes: nil)
            return
        }
        if let handle = FileHandle(forWritingAtPath: logFile) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: data)
        }
    }

    static func writeResult(outFile: String?, ok: Bool, message: String, pages: [String]?) {
        guard let outFile = outFile, !outFile.isEmpty else { return }
        var obj: [String: JsonValue] = ["ok": .bool(ok), "message": .string(message)]
        if let pages = pages { obj["pages"] = .array(pages.map { .string($0) }) }
        try? (MiniJson.stringify(.object(obj), pretty: true) + "\n").write(toFile: outFile, atomically: true, encoding: .utf8)
    }

    private func readPidFile() -> Int32? {
        guard let t = try? String(contentsOfFile: pidFile, encoding: .utf8),
              let pid = Int32(t.trimmingCharacters(in: .whitespacesAndNewlines)), pid > 0 else { return nil }
        return pid
    }

    private func releasePidFile(selfPid: Int32) {
        if let cur = readPidFile(), cur == selfPid { try? FileManager.default.removeItem(atPath: pidFile) }
    }

    func runOnce(overridePort: Int?, outFile: String?) -> Int32 {
        do {
            let manifest = try PluginManifest.load(baseDir: baseDir)
            guard let port = CdpHelper.readPort(overridePort: overridePort) else {
                Self.writeResult(outFile: outFile, ok: false, message: InstallerI18n.tr("Không tìm thấy tệp cổng gỡ lỗi; Antigravity có thể chưa chạy", "Debug port file not found; Antigravity may not be running"), pages: nil)
                return 1
            }
            let pages = try CdpHelper.listPages(port: port)
            if pages.isEmpty {
                Self.writeResult(outFile: outFile, ok: false, message: InstallerI18n.tr("Không tìm thấy trang cửa sổ Antigravity nào", "No Antigravity window pages found"), pages: nil)
                return 1
            }
            let onceCfg = CdpHelper.readConfig(baseDir: baseDir, manifest: manifest)
            let expr = try CdpHelper.buildInjectExpression(baseDir: baseDir, manifest: manifest)
            let omniExpr = CdpHelper.buildOmniClientExpression(baseDir: baseDir, cfg: onceCfg)
            let inlineDiffExpr = CdpHelper.buildInlineDiffExpression(baseDir: baseDir, cfg: onceCfg)
            let runtimeChannels = RuntimeChannelFallback.loadEnabledExpressions(baseDir: baseDir, cfg: onceCfg)
            var injectedTitles: [String] = []
            for page in pages {
                let session = try CdpSession.connect(wsUrl: page.webSocketDebuggerUrl, timeoutMs: 4000)
                defer { session.close() }
                _ = try session.evaluate(expr, awaitPromise: false)
                if !omniExpr.isEmpty { _ = try? session.evaluate(omniExpr, awaitPromise: false) }
                if !inlineDiffExpr.isEmpty { _ = try? session.evaluate(inlineDiffExpr, awaitPromise: false) }
                RuntimeChannelFallback.evaluateOnce(session, enabledExprs: runtimeChannels)
                injectedTitles.append(CdpHelper.shortTitle(page))
            }
            Self.writeResult(outFile: outFile, ok: true, message: "injected \(injectedTitles.count) page(s)", pages: injectedTitles)
            return 0
        } catch {
            Self.writeResult(outFile: outFile, ok: false, message: error.localizedDescription, pages: nil)
            return 1
        }
    }

    func runRemove(overridePort: Int?, outFile: String?) -> Int32 {
        let manifest = try? PluginManifest.load(baseDir: baseDir)
        stopRunningWatcherInDir()
        var cleaned: [String] = []
        if let port = CdpHelper.readPort(overridePort: overridePort),
           let removeExpr = manifest?.removeExpression,
           !removeExpr.isEmpty,
           let pages = try? CdpHelper.listPages(port: port) {
            for page in pages {
                if let session = try? CdpSession.connect(wsUrl: page.webSocketDebuggerUrl, timeoutMs: 3000) {
                    defer { session.close() }
                    if (try? session.evaluate(removeExpr, awaitPromise: false)) != nil {
                        cleaned.append(CdpHelper.shortTitle(page))
                    }
                }
            }
        }
        Self.writeResult(outFile: outFile, ok: true, message: "removed from \(cleaned.count) page(s)", pages: cleaned)
        return 0
    }

    private func stopRunningWatcherInDir() {
        let selfPid = getpid()
        if let pid = readPidFile(), pid != selfPid {
            if kill(pid, 0) == 0 && CdpHelper.isExpectedDaemonProcess(pid: pid) {
                _ = kill(pid, SIGTERM)
                let deadline = Date().addingTimeInterval(2.0)
                while Date() < deadline {
                    if kill(pid, 0) != 0 { break }
                    Thread.sleep(forTimeInterval: 0.05)
                }
                if kill(pid, 0) == 0 {
                    _ = kill(pid, SIGKILL)
                    Thread.sleep(forTimeInterval: 0.1)
                }
            }
        }
        try? FileManager.default.removeItem(atPath: pidFile)
    }

    private func computeDirStamp() -> [String: String] {
        let fm = FileManager.default
        guard let names = try? fm.contentsOfDirectory(atPath: baseDir) else { return [:] }
        var stamp: [String: String] = [:]
        func rec(_ key: String, _ full: String) {
            if let a = try? fm.attributesOfItem(atPath: full) {
                stamp[key] = "\((a[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0):\((a[.size] as? NSNumber)?.int64Value ?? 0)"
            }
        }
        for name in names where !name.hasPrefix(".") {
            let l = name.lowercased()
            if l.hasSuffix(".css") || l.hasSuffix(".js") || l.hasSuffix(".json") { rec(name, (baseDir as NSString).appendingPathComponent(name)) }
        }
        let rtDir = (baseDir as NSString).appendingPathComponent("src/runtime")
        for name in (try? fm.contentsOfDirectory(atPath: rtDir)) ?? [] where !name.hasPrefix(".") && name.lowercased().hasSuffix(".js") {
            rec("src/runtime/\(name)", (rtDir as NSString).appendingPathComponent(name))
        }
        for rel in ["vendor/omni-viewer/omni-client.js", "vendor/inline-diff/inline-diff-client.js"] + RuntimeChannelFallback.watchedRelPaths {
            rec(rel, (baseDir as NSString).appendingPathComponent(rel))
        }
        return stamp
    }

    private func firstChangedFile(oldStamp: [String: String], newStamp: [String: String]) -> String? {
        for (k, v) in newStamp where oldStamp[k] != v { return k }
        for k in oldStamp.keys where newStamp[k] == nil { return k }
        return nil
    }

    func runWatch(overridePort: Int?) -> Int32 {
        try? FileManager.default.createDirectory(atPath: baseDir, withIntermediateDirectories: true, attributes: nil)
        let lockFd = open(lockFile, O_CREAT | O_RDWR, 0o644)
        if lockFd < 0 { return 1 }
        if flock(lockFd, LOCK_EX | LOCK_NB) != 0 { close(lockFd); return 0 }

        let selfPid = getpid()
        try? String(selfPid).write(toFile: pidFile, atomically: true, encoding: .utf8)
        CdpHelper.writeWatcherStateFile(pluginDir: pluginDir, pidFile: pidFile, installDir: baseDir)
        try? "".write(toFile: logFile, atomically: false, encoding: .utf8)

        var manifest: PluginManifest
        var currentExpr = "", currentOmniExpr = "", currentInlineDiffExpr = ""
        var currentRuntimeChannels: [String: String] = [:]
        var fallbackScriptsLoaded = false
        do { manifest = try PluginManifest.load(baseDir: baseDir) } catch {
            log(InstallerI18n.tr("[!] Khởi tạo thất bại: \(error.localizedDescription)", "[!] Failed to initialize: \(error.localizedDescription)"))
            releasePidFile(selfPid: selfPid); flock(lockFd, LOCK_UN); close(lockFd)
            return 1
        }

        log(InstallerI18n.tr(
            "[*] Watcher AGY Prism Studio (agy-prism-studio) đã khởi chạy (PID \(selfPid)), kiểm tra cửa sổ mỗi 2s",
            "[*] AGY Prism Studio (agy-prism-studio) watcher started (PID \(selfPid)), polling windows every 2s"))

        let stateLock = NSLock()
        var attached: [String: AttachedEntry] = [:]
        var attaching: Set<String> = []
        var lastDirStamp: [String: String] = [:]

        // Lazy-load fallback scripts when native daemon is offline.
        let ensureFallbackScriptsLoaded: () -> Void = {
            stateLock.lock()
            if fallbackScriptsLoaded { stateLock.unlock(); return }
            stateLock.unlock()
            guard let m = try? PluginManifest.load(baseDir: self.baseDir),
                  let expr = try? CdpHelper.buildInjectExpression(baseDir: self.baseDir, manifest: m) else { return }
            let cfg = CdpHelper.readConfig(baseDir: self.baseDir, manifest: m)
            let omni = CdpHelper.buildOmniClientExpression(baseDir: self.baseDir, cfg: cfg)
            let diff = CdpHelper.buildInlineDiffExpression(baseDir: self.baseDir, cfg: cfg)
            let rt = RuntimeChannelFallback.loadEnabledExpressions(baseDir: self.baseDir, cfg: cfg)
            let stamp = self.computeDirStamp()
            stateLock.lock()
            if !fallbackScriptsLoaded {
                manifest = m; currentExpr = expr; currentOmniExpr = omni
                currentInlineDiffExpr = diff
                currentRuntimeChannels = rt; lastDirStamp = stamp; fallbackScriptsLoaded = true
            }
            stateLock.unlock()
        }

        let exitSem = DispatchSemaphore(value: 0)
        var shouldExit = false
        let exitLock = NSLock()
        let requestExit = {
            exitLock.lock()
            let already = shouldExit
            shouldExit = true
            exitLock.unlock()
            if !already {
                exitSem.signal()
            }
        }
        let isExiting: () -> Bool = {
            exitLock.lock()
            let v = shouldExit
            exitLock.unlock()
            return v
        }

        signal(SIGTERM, SIG_IGN)
        signal(SIGINT, SIG_IGN)
        let sigQueue = DispatchQueue(label: "io.github.dung-vu.agy-prism-studio.signals")
        let termSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: sigQueue)
        termSource.setEventHandler(handler: requestExit)
        termSource.resume()
        let intSource = DispatchSource.makeSignalSource(signal: SIGINT, queue: sigQueue)
        intSource.setEventHandler(handler: requestExit)
        intSource.resume()

        let replaceDocScript: (CdpSession, String?, String) -> String? = { sess, oldId, src in
            RuntimeChannelFallback.removeNewDocScript(sess, scriptId: oldId)
            return src.isEmpty ? nil : RuntimeChannelFallback.addNewDocScript(sess, source: src)
        }
        let syncBindings: (AttachedEntry, Bool) -> Void = { entry, enable in
            stateLock.lock(); let bn = manifest.settingBinding; stateLock.unlock()
            let names = bn == "__agClaudeStyleSetting" ? [bn] : [bn, "__agClaudeStyleSetting"]
            if enable {
                guard entry.claimBindingsAdd() else { return }
                var anyAdded = false
                for n in names { if (try? entry.session.send("Runtime.addBinding", params: ["name": .string(n)], timeoutMs: 5000)) != nil { anyAdded = true } }
                if !anyAdded { entry.resetBindingsAdded() }
            } else {
                entry.resetBindingsAdded()
                for n in names { _ = try? entry.session.send("Runtime.removeBinding", params: ["name": .string(n)], timeoutMs: 3000) }
            }
        }
        let applyToEntry: (AttachedEntry, String, String, String, [String: String]) throws -> JsonValue = { entry, exprToUse, omniExprToUse, inlineDiffExprToUse, runtimeChannelsToUse in
            RuntimeChannelFallback.removeNewDocScript(entry.session, scriptId: entry.scriptId)
            let addRes = try entry.session.send("Page.addScriptToEvaluateOnNewDocument", params: ["source": .string(exprToUse)], timeoutMs: 15000)
            if let newId = addRes["identifier"]?.stringValue { entry.scriptId = newId }
            let mainVal = try entry.session.evaluate(exprToUse, awaitPromise: false)
            if mainVal.objectValue?["status"]?.stringValue == "skipped-non-host" {
                entry.setHostVerified(false); syncBindings(entry, false)
                RuntimeChannelFallback.removeNewDocScript(entry.session, scriptId: entry.scriptId); entry.scriptId = nil
                RuntimeChannelFallback.removeNewDocScript(entry.session, scriptId: entry.omniScriptId); entry.omniScriptId = nil
                RuntimeChannelFallback.removeNewDocScript(entry.session, scriptId: entry.inlineDiffScriptId); entry.inlineDiffScriptId = nil
                RuntimeChannelFallback.removeAllScripts(entry.session, scriptIds: &entry.runtimeChannelScriptIds)
                return mainVal
            }
            entry.setHostVerified(true); syncBindings(entry, true)
            let hadOmni = (entry.omniScriptId?.isEmpty == false)
            entry.omniScriptId = replaceDocScript(entry.session, entry.omniScriptId, omniExprToUse)
            if !omniExprToUse.isEmpty { _ = try? entry.session.evaluate(omniExprToUse, awaitPromise: false) }
            else if hadOmni { _ = try? entry.session.evaluate(CdpHelper.omniRemoveExpression, awaitPromise: false) }
            let hadInlineDiff = (entry.inlineDiffScriptId?.isEmpty == false)
            entry.inlineDiffScriptId = replaceDocScript(entry.session, entry.inlineDiffScriptId, inlineDiffExprToUse)
            if !inlineDiffExprToUse.isEmpty { _ = try? entry.session.evaluate(inlineDiffExprToUse, awaitPromise: false) }
            else if hadInlineDiff { _ = try? entry.session.evaluate(CdpHelper.inlineDiffRemoveExpression, awaitPromise: false) }
            let prevRuntimeIds = RuntimeChannelFallback.syncNewDocScripts(entry.session, scriptIds: &entry.runtimeChannelScriptIds, enabledExprs: runtimeChannelsToUse)
            RuntimeChannelFallback.evaluateSynced(entry.session, baseDir: self.baseDir, enabledExprs: runtimeChannelsToUse, previouslyMounted: prevRuntimeIds)
            return mainVal
        }

        let attachPage: (CdpPageInfo) -> Void = { page in
            stateLock.lock()
            if attached[page.id] != nil || attaching.contains(page.id) {
                stateLock.unlock()
                return
            }
            attaching.insert(page.id)
            stateLock.unlock()

            var session: CdpSession?
            do {
                let s = try CdpSession.connect(wsUrl: page.webSocketDebuggerUrl, timeoutMs: 4000)
                session = s
                let title = CdpHelper.shortTitle(page)
                let entry = AttachedEntry(session: s, scriptId: nil, title: title)

                s.onClose = {
                    stateLock.lock()
                    let removed = attached.removeValue(forKey: page.id)
                    stateLock.unlock()
                    if let removed = removed {
                        self.log(InstallerI18n.tr(
                            "[-] Cửa sổ đã đóng: \(removed.title)",
                            "[-] Window closed: \(removed.title)"))
                    }
                }

                s.on("Runtime.executionContextCreated") { cp in
                    guard let ctx = cp["context"]?.objectValue, let cid = ctx["id"]?.intValue else { return }
                    let aux = ctx["auxData"]?.objectValue ?? [:]
                    let isDef = aux["isDefault"]?.boolValue ?? false
                    let cType = aux["type"]?.stringValue ?? (isDef ? "default" : "")
                    entry.recordContext(id: cid, meta: FrameContextMeta(frameId: aux["frameId"]?.stringValue ?? "", isDefault: isDef, contextType: cType))
                }
                s.on("Runtime.executionContextDestroyed") { dp in if let cid = dp["executionContextId"]?.intValue { entry.removeContext(id: cid) } }
                s.on("Runtime.executionContextsCleared") { _ in entry.clearContexts(); DispatchQueue.global(qos: .utility).async { syncBindings(entry, false) } }
                s.on("Page.frameNavigated") { fp in
                    if let frame = fp["frame"]?.objectValue, (frame["parentId"]?.stringValue ?? "").isEmpty, let fid = frame["id"]?.stringValue, !fid.isEmpty {
                        entry.setMainFrame(fid, revokeHost: true); DispatchQueue.global(qos: .utility).async { syncBindings(entry, false) }
                    }
                }
                s.on("Page.loadEventFired") { _ in
                    guard !entry.isHostVerified() else { return }
                    DispatchQueue.global(qos: .utility).async {
                        stateLock.lock(); let e = currentExpr, o = currentOmniExpr, d = currentInlineDiffExpr, r = currentRuntimeChannels; stateLock.unlock()
                        if !e.isEmpty { _ = try? applyToEntry(entry, e, o, d, r) }
                    }
                }

                _ = try s.send("Page.enable", params: nil, timeoutMs: 5000)
                if let ftRes = try? s.send("Page.getFrameTree", params: nil, timeoutMs: 3000),
                   let topId = ftRes["frameTree"]?.objectValue?["frame"]?.objectValue?["id"]?.stringValue,
                   !topId.isEmpty {
                    entry.setMainFrame(topId)
                }
                s.on("Runtime.bindingCalled") { params in
                    guard entry.isTrustedMainFrameBinding(params) else { return }
                    guard let name = params["name"]?.stringValue,
                          let payloadStr = params["payload"]?.stringValue,
                          payloadStr.utf8.count <= 8192 else { return }
                    stateLock.lock()
                    let manifestSnap = manifest
                    stateLock.unlock()
                    guard name == manifestSnap.settingBinding || name == "__agClaudeStyleSetting" else { return }
                    guard let kv = try? MiniJson.parseObject(payloadStr) else { return }

                    if kv["action"]?.stringValue == "patch-batch",
                       let entriesObj = kv["entries"]?.objectValue {
                        if CdpHelper.updateConfigBatch(baseDir: self.baseDir, manifest: manifestSnap, entries: entriesObj) {
                            if !self.pluginDir.isEmpty && FileManager.default.fileExists(atPath: self.pluginDir) {
                                _ = CdpHelper.updateConfigBatch(baseDir: self.pluginDir, manifest: manifestSnap, entries: entriesObj)
                            }
                            self.log(InstallerI18n.tr(
                                "[⚙] Đã lưu cài đặt hàng loạt (\(entriesObj.count) mục)",
                                "[⚙] Batch settings saved (\(entriesObj.count) items)"))
                        }
                        return
                    }

                    if let key = kv["key"]?.stringValue,
                       let value = kv["value"] {
                        if CdpHelper.updateConfigSetting(baseDir: self.baseDir, manifest: manifestSnap, key: key, value: value) {
                            if !self.pluginDir.isEmpty && FileManager.default.fileExists(atPath: self.pluginDir) {
                                _ = CdpHelper.updateConfigSetting(baseDir: self.pluginDir, manifest: manifestSnap, key: key, value: value)
                            }
                            let valStr = MiniJson.stringify(value, pretty: false)
                            self.log(InstallerI18n.tr(
                                "[⚙] Đã lưu cài đặt: \(key) = \(valStr)",
                                "[⚙] Setting saved: \(key) = \(valStr)"))
                        }
                    }
                }

                _ = try s.send("Runtime.enable", params: nil, timeoutMs: 5000)
                ensureFallbackScriptsLoaded()
                stateLock.lock()
                let exprSnap = currentExpr
                let omniSnap = currentOmniExpr
                let inlineDiffSnap = currentInlineDiffExpr
                let runtimeChannelsSnap = currentRuntimeChannels
                attached[page.id] = entry
                attaching.remove(page.id)
                stateLock.unlock()

                let evalVal = try applyToEntry(entry, exprSnap, omniSnap, inlineDiffSnap, runtimeChannelsSnap)
                let status = evalVal.objectValue?["status"]?.stringValue ?? "ok"
                self.log(InstallerI18n.tr(
                    "[✓] Đã nạp agy-prism-studio: \(title) (\(status))",
                    "[✓] Injected agy-prism-studio: \(title) (\(status))"))
            } catch {
                stateLock.lock()
                attaching.remove(page.id)
                let removed = attached.removeValue(forKey: page.id)
                stateLock.unlock()
                removed?.session.close()
                session?.close()
                let pageTitle = CdpHelper.shortTitle(page)
                self.log(InstallerI18n.tr(
                    "[!] Nạp thất bại, sẽ thử lại: \(pageTitle) — \(error.localizedDescription)",
                    "[!] Injection failed, will retry: \(pageTitle) — \(error.localizedDescription)"))
            }
        }

        let reloadQueue = DispatchQueue(label: "io.github.dung-vu.agy-prism-studio.reload")
        var pendingReloadWork: DispatchWorkItem?
        var pendingChangedHint: String?

        let performReload: (String?) -> Void = { hintName in
            pendingReloadWork?.cancel()
            pendingReloadWork = nil
            pendingChangedHint = nil

            let currentStamp = self.computeDirStamp()
            stateLock.lock()
            let detectedChange = self.firstChangedFile(oldStamp: lastDirStamp, newStamp: currentStamp)
            if detectedChange == nil {
                stateLock.unlock()
                return
            }
            lastDirStamp = currentStamp
            stateLock.unlock()

            let changedName = detectedChange ?? hintName ?? "config.json"
            do {
                let nextManifest = try PluginManifest.load(baseDir: self.baseDir)
                let nextCfg = CdpHelper.readConfig(baseDir: self.baseDir, manifest: nextManifest)
                let nextExpr = try CdpHelper.buildInjectExpression(baseDir: self.baseDir, manifest: nextManifest)
                let nextOmniExpr = CdpHelper.buildOmniClientExpression(baseDir: self.baseDir, cfg: nextCfg)
                let nextInlineDiffExpr = CdpHelper.buildInlineDiffExpression(baseDir: self.baseDir, cfg: nextCfg)
                let nextRuntimeChannels = RuntimeChannelFallback.loadEnabledExpressions(baseDir: self.baseDir, cfg: nextCfg)
                let fastCfgExpr: String? = ((changedName as NSString).lastPathComponent.caseInsensitiveCompare("config.json") == .orderedSame)
                    ? CdpHelper.buildConfigRefreshExpression(baseDir: self.baseDir, manifest: nextManifest)
                    : nil
                stateLock.lock()
                let prevOmniExpr = currentOmniExpr
                let prevInlineDiffExpr = currentInlineDiffExpr
                let prevRuntimeChannels = currentRuntimeChannels
                manifest = nextManifest
                currentExpr = nextExpr
                currentOmniExpr = nextOmniExpr
                currentInlineDiffExpr = nextInlineDiffExpr
                currentRuntimeChannels = nextRuntimeChannels
                fallbackScriptsLoaded = true
                let entries = Array(attached.values)
                stateLock.unlock()

                var n = 0
                for entry in entries {
                    if let fastExpr = fastCfgExpr, entry.isHostVerified() {
                        entry.scriptId = replaceDocScript(entry.session, entry.scriptId, nextExpr)
                        let hadOmni = (entry.omniScriptId?.isEmpty == false) || !prevOmniExpr.isEmpty
                        entry.omniScriptId = replaceDocScript(entry.session, entry.omniScriptId, nextOmniExpr)
                        let hadInlineDiff = (entry.inlineDiffScriptId?.isEmpty == false) || !prevInlineDiffExpr.isEmpty
                        entry.inlineDiffScriptId = replaceDocScript(entry.session, entry.inlineDiffScriptId, nextInlineDiffExpr)
                        var prevRuntimeIds = RuntimeChannelFallback.syncNewDocScripts(entry.session, scriptIds: &entry.runtimeChannelScriptIds, enabledExprs: nextRuntimeChannels)
                        for k in prevRuntimeChannels.keys { prevRuntimeIds.insert(k) }
                        let fastRefreshed = (try? entry.session.evaluate(fastExpr, awaitPromise: false))?.objectValue?["refreshed"]?.boolValue == true
                        let mainOk = fastRefreshed || ((try? entry.session.evaluate(nextExpr, awaitPromise: false)) != nil)
                        if mainOk {
                            if !nextOmniExpr.isEmpty { _ = try? entry.session.evaluate(nextOmniExpr, awaitPromise: false) }
                            else if hadOmni { _ = try? entry.session.evaluate(CdpHelper.omniRemoveExpression, awaitPromise: false) }
                            if !nextInlineDiffExpr.isEmpty { _ = try? entry.session.evaluate(nextInlineDiffExpr, awaitPromise: false) }
                            else if hadInlineDiff { _ = try? entry.session.evaluate(CdpHelper.inlineDiffRemoveExpression, awaitPromise: false) }
                            RuntimeChannelFallback.evaluateSynced(entry.session, baseDir: self.baseDir, enabledExprs: nextRuntimeChannels, previouslyMounted: prevRuntimeIds)
                            n += 1
                        }
                    } else if (try? applyToEntry(entry, nextExpr, nextOmniExpr, nextInlineDiffExpr, nextRuntimeChannels)) != nil {
                        n += 1
                    }
                }
                self.log(InstallerI18n.tr(
                    "[↻] \(changedName) đã thay đổi, đã nạp nóng \(n) cửa sổ",
                    "[↻] \(changedName) changed, hot-reloaded \(n) window(s)"))
            } catch {
                self.log(InstallerI18n.tr(
                    "[!] Đọc tệp thất bại: \(error.localizedDescription)",
                    "[!] Failed to read file: \(error.localizedDescription)"))
            }
        }

        let scheduleReload: (String?) -> Void = { hintName in
            reloadQueue.async {
                if let hint = hintName { pendingChangedHint = hint }
                pendingReloadWork?.cancel()
                let work = DispatchWorkItem {
                    let hint = pendingChangedHint
                    pendingChangedHint = nil
                    performReload(hint)
                }
                pendingReloadWork = work
                reloadQueue.asyncAfter(deadline: .now() + .milliseconds(180), execute: work)
            }
        }

        var dirSources: [DispatchSourceFileSystemObject] = []
        for watchDir in [baseDir, (baseDir as NSString).appendingPathComponent("src/runtime"), (baseDir as NSString).appendingPathComponent("runtime-channels"), (baseDir as NSString).appendingPathComponent("vendor/omni-viewer"), (baseDir as NSString).appendingPathComponent("vendor/inline-diff")] {
            let fd = open(watchDir, O_EVTONLY)
            guard fd >= 0 else { continue }
            let src = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .rename, .extend, .delete], queue: reloadQueue)
            src.setEventHandler {
                stateLock.lock()
                let skipStandby = !fallbackScriptsLoaded && attached.isEmpty
                stateLock.unlock()
                if skipStandby { return }
                let currentStamp = self.computeDirStamp()
                stateLock.lock()
                let changed = self.firstChangedFile(oldStamp: lastDirStamp, newStamp: currentStamp)
                stateLock.unlock()
                if let changed = changed { scheduleReload(changed) }
            }
            src.setCancelHandler { close(fd) }
            src.resume()
            dirSources.append(src)
        }

        let syncNewerPluginConfigToBase = {
            guard !self.pluginDir.isEmpty else { return }
            let pluginCfg = (self.pluginDir as NSString).appendingPathComponent("config.json")
            let baseCfg = (self.baseDir as NSString).appendingPathComponent("config.json")
            let fm = FileManager.default
            guard fm.fileExists(atPath: pluginCfg),
                  !CdpHelper.isSymbolicLinkOrUnsafePath(pluginCfg),
                  !CdpHelper.isSymbolicLinkOrUnsafePath(baseCfg) else { return }
            if !fm.fileExists(atPath: baseCfg) {
                try? CdpHelper.atomicCopyRegularFile(from: pluginCfg, to: baseCfg)
                return
            }
            if let pAttrs = try? fm.attributesOfItem(atPath: pluginCfg),
               let bAttrs = try? fm.attributesOfItem(atPath: baseCfg),
               let pMtime = pAttrs[.modificationDate] as? Date,
               let bMtime = bAttrs[.modificationDate] as? Date,
               pMtime.timeIntervalSince(bMtime) > 0.25 {
                try? CdpHelper.atomicCopyRegularFile(from: pluginCfg, to: baseCfg)
            }
        }

        let defaultMacInstallDir = URL(
            fileURLWithPath: (FileManager.default.homeDirectoryForCurrentUser.path as NSString)
                .appendingPathComponent("Library/Application Support/agy-prism-studio")
        ).standardizedFileURL.path
        let isDefaultDir = (self.baseDir == defaultMacInstallDir)

        var lastPort: Int?
        var lastLoggedStalePort: Int?
        var yieldingToDaemon = false
        var hadLiveHost = false
        var exitArchiveInFlight = false
        var manualArchiveInFlight = false
        var autoRelaunchInFlight = false
        var lastDaemonSpawnAttempt = Date.distantPast
        var lastWatcherStateWrite = Date()

        let closeAllAttached: () -> [AttachedEntry] = {
            stateLock.lock()
            let old = Array(attached.values)
            attached.removeAll()
            stateLock.unlock()
            for oldEntry in old { oldEntry.session.close() }
            return old
        }

        let runMainWatchLoop: () -> Void = { [self] in
            while !isExiting() {
            autoreleasepool {
            if Date().timeIntervalSince(lastWatcherStateWrite) >= 30.0 {
                lastWatcherStateWrite = Date()
                CdpHelper.writeWatcherStateFile(pluginDir: pluginDir, pidFile: pidFile, installDir: baseDir)
            }
            stateLock.lock()
            var isManualInFlight = manualArchiveInFlight
            stateLock.unlock()
            if !isManualInFlight, let claimedPath = self.tryClaimPendingArchiveTask() {
                stateLock.lock()
                manualArchiveInFlight = true
                isManualInFlight = true
                stateLock.unlock()
                DispatchQueue.global(qos: .utility).async {
                    defer {
                        if FileManager.default.fileExists(atPath: claimedPath),
                           !CdpHelper.isSymbolicLinkOrUnsafePath(claimedPath) {
                            try? FileManager.default.removeItem(atPath: claimedPath)
                        }
                        stateLock.lock()
                        manualArchiveInFlight = false
                        stateLock.unlock()
                    }
                    self.runClaimedArchiveTask(claimedPath: claimedPath, isExiting: isExiting)
                }
            }
            var nativeAlive = !pluginDir.isEmpty && CdpHelper.isNativeDaemonAlive(pluginDir: pluginDir)
            var rawPort: Int? = nil
            var livePort: Int? = nil
            var livePages: [CdpPageInfo]? = nil
            if !nativeAlive {
                rawPort = CdpHelper.readPort(overridePort: overridePort)
                if let rp = rawPort {
                    if let probed = try? CdpHelper.listPages(port: rp) {
                        livePort = rp
                        livePages = probed
                    }
                }
                if !noNativeDaemon && !pluginDir.isEmpty && !self.shouldSuppressNativeDaemonRespawn(pluginDir: pluginDir, manualInFlight: isManualInFlight) {
                    if livePort != nil,
                       Date().timeIntervalSince(lastDaemonSpawnAttempt) >= 6.0 {
                        lastDaemonSpawnAttempt = Date()
                        // Pass only CLI overridePort, never ephemeral port.
                        if CdpHelper.ensureNativeDaemonRunning(pluginDir: pluginDir, explicitOverridePort: overridePort, log: { msg in
                            self.log("[+] \(msg)")
                        }) {
                            // Wait up to 1.5s for native daemon lock.
                            for _ in 0..<10 where !isExiting() {
                                if CdpHelper.isNativeDaemonAlive(pluginDir: pluginDir) { break }
                                _ = exitSem.wait(timeout: .now() + .milliseconds(150))
                            }
                            nativeAlive = true
                        }
                    }
                }
            }
            if nativeAlive {
                if !hadLiveHost,
                   let rp = CdpHelper.readPort(overridePort: overridePort),
                   (try? CdpHelper.listPages(port: rp)) != nil {
                    hadLiveHost = true
                }
                syncNewerPluginConfigToBase()
                let closedEntries = closeAllAttached()
                if !yieldingToDaemon || !closedEntries.isEmpty {
                    lastPort = nil
                    lastLoggedStalePort = nil
                    if !yieldingToDaemon {
                        yieldingToDaemon = true
                        log(InstallerI18n.tr(
                            "[~] Sidecar Daemon gốc đang hoạt động; Watcher chuyển sang chế độ chờ dự phòng",
                            "[~] Native Sidecar Daemon is active; Watcher entering standby mode"))
                    }
                }
                _ = exitSem.wait(timeout: .now() + .milliseconds(750))
                return
            }
            if yieldingToDaemon {
                yieldingToDaemon = false
                log(InstallerI18n.tr(
                    "[+] Sidecar Daemon gốc đã ngoại tuyến; Watcher tiếp quản nạp trực tiếp",
                    "[+] Native Sidecar Daemon went offline; Watcher taking over live injection"))
            }

            // Fallback scan when dirSources are unavailable.
            if dirSources.isEmpty && fallbackScriptsLoaded {
                reloadQueue.sync { performReload(nil) }
            }

            if let stalePort = rawPort, livePort == nil {
                if lastLoggedStalePort != stalePort {
                    lastLoggedStalePort = stalePort
                    log(InstallerI18n.tr(
                        "[!] Phát hiện cổng gỡ lỗi cũ \(stalePort) (từ chối kết nối/hết thời gian chờ); xem như không hoạt động và kiểm tra khôi phục Host chạy không cờ",
                        "[!] Detected stale debug port \(stalePort) (connection refused/timed out); treating as inactive and checking for bare host recovery"))
                }
                _ = closeAllAttached()
                lastPort = nil
            } else {
                lastLoggedStalePort = nil
            }

            if livePort == nil && hadLiveHost {
                hadLiveHost = false
                if overridePort == nil && !isManualInFlight && !self.hasPendingArchiveTask() && self.isAutoArchiveOnExitAllowed() && self.isAutoArchiveOnExitEnabled() {
                    stateLock.lock()
                    let shouldLaunch = !exitArchiveInFlight
                    if shouldLaunch { exitArchiveInFlight = true }
                    stateLock.unlock()
                    if shouldLaunch {
                        DispatchQueue.global(qos: .utility).async {
                            defer {
                                stateLock.lock()
                                exitArchiveInFlight = false
                                stateLock.unlock()
                            }
                            self.runAutoArchiveOnExitFallback(overridePort: overridePort, isExiting: isExiting)
                        }
                    }
                }
            }

            stateLock.lock()
            let relaunchGuardBusy = autoRelaunchInFlight
            stateLock.unlock()

            if livePort == nil && overridePort == nil && !relaunchGuardBusy && !isManualInFlight && !self.hasPendingArchiveTask() {
                let env = ProcessInfo.processInfo.environment
                #if DEBUG
                let hasMockDec = !(env["AG_PRISM_MOCK_RELAUNCH_DECISION"] ?? "").isEmpty
                #else
                let hasMockDec = false
                #endif
                var allowPrompt = !self.noRelaunchPrompt &&
                    env["PRISM_NO_RELAUNCH_PROMPT"] != "1" &&
                    env["AG_PRISM_NO_RELAUNCH_PROMPT"] != "1" &&
                    (env["NODE_ENV"] ?? "").caseInsensitiveCompare("test") != .orderedSame &&
                    ((env["NODE_TEST_CONTEXT"] ?? "").isEmpty) &&
                    (isDefaultDir || !LaunchGuard.isTempSandboxDir(self.baseDir) || hasMockDec)
                if allowPrompt {
                    stateLock.lock()
                    let mSnap = manifest
                    stateLock.unlock()
                    let curCfg = CdpHelper.readConfig(baseDir: self.baseDir, manifest: mSnap)
                    if let autoVal = curCfg["autoPromptCdpRelaunch"] {
                        if autoVal.boolValue == false { allowPrompt = false }
                        else if let s = autoVal.stringValue?.lowercased(), (s == "off" || s == "false") { allowPrompt = false }
                    }
                }
                if allowPrompt,
                   let bare = CdpHelper.findBareAntigravityMainProcess(),
                   bare.uptimeMs >= 8000 {
                    let hostVersion = self.readHostAppVersion(appPath: bare.appPath)
                    if !self.hasPromptedForHostWithVersion(bare: bare, hostVersion: hostVersion) {
                        self.recordPromptedForHostWithVersion(bare: bare, hostVersion: hostVersion, decision: "prompted")
                        let confirmed = CdpHelper.promptUserForCdpRelaunch()
                        self.recordPromptedForHostWithVersion(bare: bare, hostVersion: hostVersion, decision: confirmed ? "yes" : "no")
                        if confirmed {
                            let verLabel = hostVersion.isEmpty ? "unknown" : hostVersion
                            log(InstallerI18n.tr(
                                "[*] Người dùng đã xác nhận mở lại Antigravity kèm --remote-debugging-port=0 (PID cũ \(bare.pid), ver=\(verLabel))",
                                "[*] User confirmed relaunching Antigravity with --remote-debugging-port=0 (old PID \(bare.pid), ver=\(verLabel))"))
                            _ = CdpHelper.relaunchAntigravityWithCdp(host: bare, waitExitMs: 15000) { m in self.log("[+] \(m)") }
                        }
                    }
                }
            }

            if let port = livePort,
               let pages = livePages {
                ensureFallbackScriptsLoaded()
                hadLiveHost = true
                if lastPort != port {
                    _ = closeAllAttached()
                    log(InstallerI18n.tr(
                        "[+] Đã kết nối tới cổng gỡ lỗi \(port)",
                        "[+] Connected to debug port \(port)"))
                    lastPort = port
                }

                let group = DispatchGroup()
                for page in pages {
                    stateLock.lock()
                    let needsAttach = (attached[page.id] == nil && !attaching.contains(page.id))
                    stateLock.unlock()
                    if needsAttach {
                        group.enter()
                        DispatchQueue.global(qos: .utility).async {
                            attachPage(page)
                            group.leave()
                        }
                    }
                }
                _ = group.wait(timeout: .now() + .seconds(10))
            }

            _ = exitSem.wait(timeout: .now() + .seconds(2))
            }
            }
        }

        LaunchGuard.runWatchWithOptionalObserver(
            baseDir: self.baseDir,
            pluginDir: self.pluginDir,
            overridePort: overridePort,
            noRelaunchPrompt: self.noRelaunchPrompt,
            noAutoRelaunch: self.noAutoRelaunchCliFlag,
            isDefaultDir: isDefaultDir,
            isExiting: isExiting,
            setAutoRelaunchInFlight: { active in
                stateLock.lock()
                autoRelaunchInFlight = active
                stateLock.unlock()
            },
            log: { [weak self] msg in self?.log(msg) },
            runMainWatchLoop: runMainWatchLoop
        )

        for src in dirSources { src.cancel() }
        termSource.cancel()
        intSource.cancel()

        _ = closeAllAttached()

        releasePidFile(selfPid: selfPid)
        flock(lockFd, LOCK_UN)
        close(lockFd)
        return 0
    }

    private func sleepInterruptible(seconds: Double, isExiting: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            if isExiting() { return true }
            let rem = deadline.timeIntervalSinceNow
            if rem <= 0 { break }
            Thread.sleep(forTimeInterval: min(0.25, rem))
        }
        return isExiting()
    }

    private func isAutoArchiveOnExitAllowed() -> Bool {
        let env = ProcessInfo.processInfo.environment
        if (env["NODE_ENV"] ?? "").caseInsensitiveCompare("test") == .orderedSame { return false }
        if !(env["NODE_TEST_CONTEXT"] ?? "").isEmpty { return false }
        if env["AG_PRISM_NO_AUTO_ARCHIVE_ON_EXIT"] == "1" { return false }
        if LaunchGuard.isTempSandboxDir(self.baseDir) { return false }
        return true
    }

    private func candidatePluginDirs() -> [String] {
        var dirs: [String] = []
        if !self.pluginDir.isEmpty { dirs.append(self.pluginDir) }
        if !self.baseDir.isEmpty && self.baseDir != self.pluginDir { dirs.append(self.baseDir) }
        return dirs
    }

    private func isAutoArchiveOnExitEnabled() -> Bool {
        let fm = FileManager.default
        for dir in candidatePluginDirs() {
            let cfgPath = (dir as NSString).appendingPathComponent("config.json")
            guard fm.fileExists(atPath: cfgPath), !CdpHelper.isSymbolicLinkOrUnsafePath(cfgPath),
                  let raw = try? String(contentsOfFile: cfgPath, encoding: .utf8) else { continue }
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, let obj = try? MiniJson.parseObject(trimmed) else { continue }
            if let val = obj["autoArchiveOnExit"] {
                if let b = val.boolValue { return b }
                if let s = val.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() { return s == "true" || s == "on" }
                return false
            }
        }
        return false
    }

    private func resolveConversationArchiveScriptPath() -> String? {
        let fm = FileManager.default
        for dir in candidatePluginDirs() {
            let scriptPath = (dir as NSString).appendingPathComponent("sidecars/daemon/conversation-archive.mjs")
            if fm.fileExists(atPath: scriptPath) && !CdpHelper.isSymbolicLinkOrUnsafePath(scriptPath) { return scriptPath }
        }
        return nil
    }

    private func isAntigravityOrLanguageServerRunning() -> Bool {
        let selfPid = getpid()
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/ps")
        proc.arguments = ["-ax", "-o", "pid=,command="]
        do {
            let data = try CdpHelper.readProcessOutput(proc)
            guard proc.terminationStatus == 0,
                  let out = String(data: data, encoding: .utf8) else {
                return true
            }
            var parsedRows = 0
            for rawLine in out.components(separatedBy: CharacterSet.newlines) {
                let line = rawLine.trimmingCharacters(in: .whitespaces)
                if line.isEmpty { continue }
                let cols = line.split(maxSplits: 1, omittingEmptySubsequences: true, whereSeparator: { $0.isWhitespace })
                guard cols.count == 2, let pid = Int32(cols[0]), pid > 0 else { continue }
                parsedRows += 1
                if pid == selfPid { continue }
                let lowerCmd = String(cols[1]).lowercased()
                if lowerCmd.contains("conversation-archive.mjs") { continue }
                if lowerCmd.contains("language_server") ||
                   lowerCmd.contains(".app/contents/macos/antigravity") {
                    return true
                }
            }
            return parsedRows == 0
        } catch {
            // Fail closed on process query error.
            return true
        }
    }

    private func isProcessIdAlive(_ pid: Int64) -> Bool {
        guard pid > 0, pid <= Int64(Int32.max) else { return false }
        if kill(pid_t(pid), 0) == 0 { return true }
        return errno == EPERM
    }

    private func parseIsoDate(_ str: String) -> Date? {
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = iso.date(from: str) { return d }
        let isoBasic = ISO8601DateFormatter()
        return isoBasic.date(from: str)
    }

    private func getConversationsArchiveDir() -> String {
        let envHome = ProcessInfo.processInfo.environment["HOME"] ?? ""
        let home = envHome.isEmpty ? FileManager.default.homeDirectoryForCurrentUser.path : envHome
        return (home as NSString).appendingPathComponent(".gemini/antigravity/conversations_archive")
    }

    private func hasPendingArchiveTask() -> Bool {
        let fm = FileManager.default
        let archiveDir = getConversationsArchiveDir()
        guard fm.fileExists(atPath: archiveDir) else { return false }
        if CdpHelper.isSymbolicLinkOrUnsafePath(archiveDir) { return true }
        let pendingPath = (archiveDir as NSString).appendingPathComponent(".archive-task-pending.json")
        guard fm.fileExists(atPath: pendingPath) else { return false }
        if CdpHelper.isSymbolicLinkOrUnsafePath(pendingPath) { return true }
        var tsDate: Date? = nil
        if let raw = try? String(contentsOfFile: pendingPath, encoding: .utf8),
           let obj = try? MiniJson.parseObject(raw),
           let reqStr = obj["requestedAt"]?.stringValue {
            tsDate = parseIsoDate(reqStr)
        }
        if tsDate == nil, let attrs = try? fm.attributesOfItem(atPath: pendingPath) {
            tsDate = attrs[.modificationDate] as? Date
        }
        guard let ts = tsDate else { return false }
        let ageSec = Date().timeIntervalSince(ts)
        return ageSec >= -15.0 && ageSec < 120.0
    }

    private func hasSidecarManifest(pluginDir: String) -> Bool {
        guard !pluginDir.isEmpty else { return false }
        let s = (pluginDir as NSString).appendingPathComponent("sidecars"), d = (s as NSString).appendingPathComponent("daemon"), f = (d as NSString).appendingPathComponent("sidecar.json")
        guard ![s, d, f].contains(where: CdpHelper.isSymbolicLinkOrUnsafePath) else { return false }
        var isDir: ObjCBool = false
        return FileManager.default.fileExists(atPath: f, isDirectory: &isDir) && !isDir.boolValue
    }

    private func shouldSuppressNativeDaemonRespawn(pluginDir: String, manualInFlight: Bool) -> Bool {
        hasSidecarManifest(pluginDir: pluginDir) || manualInFlight || hasPendingArchiveTask() || hasActiveArchiveLockOrRecentRestore()
    }

    private func tryClaimPendingArchiveTask() -> String? {
        let fm = FileManager.default
        let archiveDir = getConversationsArchiveDir()
        guard fm.fileExists(atPath: archiveDir), !CdpHelper.isSymbolicLinkOrUnsafePath(archiveDir) else { return nil }
        let pendingPath = (archiveDir as NSString).appendingPathComponent(".archive-task-pending.json")
        guard fm.fileExists(atPath: pendingPath), !CdpHelper.isSymbolicLinkOrUnsafePath(pendingPath) else { return nil }
        if !hasPendingArchiveTask() {
            try? fm.removeItem(atPath: pendingPath)
            return nil
        }
        let claimedPath = (archiveDir as NSString).appendingPathComponent(".archive-task-claimed-\(UUID().uuidString.lowercased()).json")
        if CdpHelper.isSymbolicLinkOrUnsafePath(claimedPath) { return nil }
        do {
            try fm.moveItem(atPath: pendingPath, toPath: claimedPath)
            return claimedPath
        } catch {
            return nil
        }
    }

    private func runConversationArchiveScript(arguments: [String], timeoutSec: Double, isExiting: () -> Bool) -> Int32? {
        let runtime: (executable: String, runAsNode: Bool)?
        if let nodeBin = CdpHelper.findFallbackNodeExecutable() {
            runtime = (nodeBin, false)
        } else if let electronRt = CdpHelper.findAntigravityNodeRuntime() {
            runtime = electronRt
        } else {
            runtime = nil
        }
        guard let rt = runtime, let scriptPath = arguments.first else { return nil }
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: rt.executable)
        proc.arguments = arguments
        proc.currentDirectoryURL = URL(fileURLWithPath: (scriptPath as NSString).deletingLastPathComponent)
        var env = ProcessInfo.processInfo.environment
        if rt.runAsNode { env["ELECTRON_RUN_AS_NODE"] = "1" } else { env.removeValue(forKey: "ELECTRON_RUN_AS_NODE") }
        proc.environment = env
        proc.standardInput = FileHandle.nullDevice
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        do {
            try proc.run()
            let deadline = Date().addingTimeInterval(timeoutSec)
            while proc.isRunning && Date() < deadline {
                if isExiting() { break }
                Thread.sleep(forTimeInterval: 0.25)
            }
            return proc.isRunning ? nil : proc.terminationStatus
        } catch {
            return -1
        }
    }

    private func runClaimedArchiveTask(claimedPath: String, isExiting: () -> Bool) {
        guard let scriptPath = resolveConversationArchiveScriptPath() else { return }
        log(InstallerI18n.tr(
            "[storage-guard] Watcher đã tiếp nhận tác vụ lưu trữ/khôi phục ngoại tuyến",
            "[storage-guard] Watcher claimed offline archive/restore task"))
        if let code = runConversationArchiveScript(arguments: [scriptPath, "--run-task=\(claimedPath)"], timeoutSec: 180.0, isExiting: isExiting) {
            log(InstallerI18n.tr(
                "[storage-guard] Watcher đã hoàn tất tác vụ lưu trữ/khôi phục được bàn giao (exitCode=\(code))",
                "[storage-guard] Watcher archive/restore handoff finished (exitCode=\(code))"))
        }
    }

    private func hasActiveArchiveLockOrRecentRestore() -> Bool {
        let fm = FileManager.default
        let archiveDir = getConversationsArchiveDir()
        guard fm.fileExists(atPath: archiveDir) else { return false }
        if CdpHelper.isSymbolicLinkOrUnsafePath(archiveDir) { return true }
        let lockPath = (archiveDir as NSString).appendingPathComponent(".archive.lock")
        if fm.fileExists(atPath: lockPath) {
            if CdpHelper.isSymbolicLinkOrUnsafePath(lockPath) { return true }
            if let attrs = try? fm.attributesOfItem(atPath: lockPath),
               let mtime = attrs[.modificationDate] as? Date,
               Date().timeIntervalSince(mtime) < 300.0 {
                return true
            }
        }
        let activePath = (archiveDir as NSString).appendingPathComponent(".archive-task-active.json")
        if fm.fileExists(atPath: activePath) {
            if CdpHelper.isSymbolicLinkOrUnsafePath(activePath) { return true }
            if let activeRaw = try? String(contentsOfFile: activePath, encoding: .utf8),
               let activeObj = try? MiniJson.parseObject(activeRaw) {
                let startedDate: Date?
                if let startStr = activeObj["startedAt"]?.stringValue, let parsed = parseIsoDate(startStr) {
                    startedDate = parsed
                } else if let attrs = try? fm.attributesOfItem(atPath: activePath),
                          let mtime = attrs[.modificationDate] as? Date {
                    startedDate = mtime
                } else {
                    startedDate = nil
                }
                if let sd = startedDate {
                    let ageSec = Date().timeIntervalSince(sd)
                    if ageSec >= -10.0 && ageSec < 180.0 {
                        if let taskPid = activeObj["pid"]?.int64Value, taskPid > 0, isProcessIdAlive(taskPid) {
                            return true
                        }
                        let activeAct = activeObj["action"]?.stringValue ?? ""
                        let isHandoff = activeObj["handoff"]?.boolValue == true
                        if (isHandoff || activeAct == "restore-and-restart" || activeAct == "restore") && ageSec < 30.0 {
                            return true
                        }
                    }
                }
            }
        }
        let resPath = (archiveDir as NSString).appendingPathComponent(".last-archive-result.json")
        if fm.fileExists(atPath: resPath) {
            if CdpHelper.isSymbolicLinkOrUnsafePath(resPath) { return true }
            if let raw = try? String(contentsOfFile: resPath, encoding: .utf8),
               let obj = try? MiniJson.parseObject(raw),
               let act = obj["action"]?.stringValue,
               let tsStr = obj["recordedAt"]?.stringValue ?? obj["updatedAt"]?.stringValue,
               let ts = parseIsoDate(tsStr),
               abs(Date().timeIntervalSince(ts)) < 90.0 {
                if act == "restore-and-restart" || act == "restore" { return true }
                if obj["ok"]?.boolValue == true && (act == "archive-and-restart" || act == "auto-exit-archive" || act == "archive") {
                    return true
                }
            }
        }
        return false
    }

    private func runAutoArchiveOnExitFallback(overridePort: Int?, isExiting: () -> Bool) {
        for _ in 0..<15 {
            if !isAntigravityOrLanguageServerRunning() { break }
            if sleepInterruptible(seconds: 1.0, isExiting: isExiting) { return }
            if !self.pluginDir.isEmpty && CdpHelper.isNativeDaemonAlive(pluginDir: self.pluginDir) { return }
            if let pWait = CdpHelper.readPort(overridePort: overridePort), (try? CdpHelper.listPages(port: pWait)) != nil { return }
        }
        if isAntigravityOrLanguageServerRunning() { return }
        if sleepInterruptible(seconds: 4.0, isExiting: isExiting) { return }
        guard isAutoArchiveOnExitEnabled() else { return }
        if !self.pluginDir.isEmpty && CdpHelper.isNativeDaemonAlive(pluginDir: self.pluginDir) { return }
        if let portRecheck = CdpHelper.readPort(overridePort: overridePort), (try? CdpHelper.listPages(port: portRecheck)) != nil { return }
        if isAntigravityOrLanguageServerRunning() { return }
        if hasPendingArchiveTask() || hasActiveArchiveLockOrRecentRestore() { return }
        guard let scriptPath = resolveConversationArchiveScriptPath() else { return }
        if let code = runConversationArchiveScript(arguments: [scriptPath, "--archive", "--subagent-hours=2"], timeoutSec: 60.0, isExiting: isExiting) {
            log(InstallerI18n.tr(
                "[storage-guard] Watcher đã hoàn tất tự động lưu trữ khi thoát (exitCode=\(code))",
                "[storage-guard] Watcher auto-archive on exit finished (exitCode=\(code))"))
        }
    }

    private func readHostAppVersion(appPath: String) -> String {
        #if DEBUG
        if let mockVer = ProcessInfo.processInfo.environment["AG_PRISM_MOCK_HOST_VERSION"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !mockVer.isEmpty {
            return mockVer
        }
        #endif
        guard !appPath.isEmpty else { return "" }
        let plistPath = (appPath as NSString).appendingPathComponent("Contents/Info.plist")
        guard let dict = NSDictionary(contentsOfFile: plistPath) else { return "" }
        let shortVer = (dict["CFBundleShortVersionString"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let buildVer = (dict["CFBundleVersion"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !shortVer.isEmpty && !buildVer.isEmpty && shortVer != buildVer {
            return "\(shortVer)(\(buildVer))"
        }
        return !shortVer.isEmpty ? shortVer : buildVer
    }

    private func stateObjMatchesCurrentHost(_ obj: [String: JsonValue], pid: Int32, startTimeMs: Int64, hostVersion: String) -> Bool {
        // Reset stale "Later" on upgrade.
        let savedVersion = (obj["hostVersion"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !hostVersion.isEmpty && !savedVersion.isEmpty && savedVersion != hostVersion {
            return false
        }

        var savedPid: Int64? = obj["hostPid"]?.int64Value
        var savedStart: Int64 = obj["hostStartMs"]?.int64Value ?? obj["startTimeMs"]?.int64Value ?? 0
        if savedPid == nil {
            let rawKey = obj["hostKey"]?.stringValue ?? obj["key"]?.stringValue ?? ""
            let parts = rawKey.split(separator: ":")
            if parts.count >= 1, let parsedPid = Int64(parts[0]) {
                savedPid = parsedPid
            }
            if savedStart <= 0 && parts.count >= 2, let parsedStart = Int64(parts[1]) {
                savedStart = parsedStart
            }
        }

        guard let recordedPid = savedPid, recordedPid == Int64(pid) else {
            return false
        }
        if savedStart > 0 && startTimeMs > 0 && abs(savedStart - startTimeMs) > 15000 {
            return false
        }
        return true
    }

    private func makePromptHostKey(pid: Int32, startTimeMs: Int64, hostVersion: String) -> String {
        return hostVersion.isEmpty
            ? "\(pid):\(startTimeMs)"
            : "\(pid):\(startTimeMs):\(hostVersion)"
    }

    private func isPromptedInMemory(pid: Int32, startTimeMs: Int64, hostVersion: String) -> Bool {
        let currentKey = makePromptHostKey(pid: pid, startTimeMs: startTimeMs, hostVersion: hostVersion)
        let pidPrefix = "\(pid):"
        promptedHostsLock.lock()
        defer { promptedHostsLock.unlock() }
        if promptedHostKeys.contains(currentKey) {
            return true
        }
        for existing in promptedHostKeys where existing.hasPrefix(pidPrefix) {
            let parts = existing.split(separator: ":", maxSplits: 2, omittingEmptySubsequences: false)
            let savedStart = parts.count >= 2 ? (Int64(parts[1]) ?? 0) : 0
            let savedVer = parts.count >= 3 ? String(parts[2]) : ""
            if !hostVersion.isEmpty && !savedVer.isEmpty && savedVer != hostVersion {
                continue
            }
            if savedStart <= 0 || startTimeMs <= 0 || abs(savedStart - startTimeMs) <= 15000 {
                return true
            }
        }
        return false
    }

    private func rememberPromptedInMemory(pid: Int32, startTimeMs: Int64, hostVersion: String) {
        let hostKey = makePromptHostKey(pid: pid, startTimeMs: startTimeMs, hostVersion: hostVersion)
        promptedHostsLock.lock()
        if promptedHostKeys.count >= 256 {
            promptedHostKeys.removeAll(keepingCapacity: true)
        }
        promptedHostKeys.insert(hostKey)
        promptedHostsLock.unlock()
    }

    private func removePathIncludingDanglingSymlink(_ path: String) {
        #if canImport(Darwin)
        let stPtr = UnsafeMutablePointer<Darwin.stat>.allocate(capacity: 1)
        defer { stPtr.deallocate() }
        if lstat(path, stPtr) == 0 {
            _ = unlink(path)
        }
        #endif
        try? FileManager.default.removeItem(atPath: path)
    }

    private func hasPromptedForHostWithVersion(bare: BareHostAppInfo, hostVersion: String) -> Bool {
        guard bare.pid > 0 else { return true }
        if isPromptedInMemory(pid: bare.pid, startTimeMs: bare.startTimeMs, hostVersion: hostVersion) {
            return true
        }
        let fm = FileManager.default
        var matched = false
        var resetLogged = false
        for dir in candidatePluginDirs() {
            let statePath = (dir as NSString).appendingPathComponent(".relaunch-prompt-state.json")
            guard fm.fileExists(atPath: statePath),
                  let raw = try? String(contentsOfFile: statePath, encoding: .utf8) else {
                continue
            }
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty, let obj = try? MiniJson.parseObject(trimmed) else {
                continue
            }
            if stateObjMatchesCurrentHost(obj, pid: bare.pid, startTimeMs: bare.startTimeMs, hostVersion: hostVersion) {
                matched = true
                rememberPromptedInMemory(pid: bare.pid, startTimeMs: bare.startTimeMs, hostVersion: hostVersion)
            } else {
                // Reset stale skip on new PID/version.
                try? fm.removeItem(atPath: statePath)
                if !resetLogged {
                    resetLogged = true
                    let verLabel = hostVersion.isEmpty ? "unknown" : hostVersion
                    log(InstallerI18n.tr(
                        "[~] Phát hiện tiến trình Antigravity mới hoặc bản cập nhật phiên bản (PID \(bare.pid), ver=\(verLabel)); đã đặt lại trạng thái nhắc mở lại",
                        "[~] Detected new Antigravity process or version update (PID \(bare.pid), ver=\(verLabel)); reset relaunch prompt state"))
                }
            }
        }
        return matched
    }

    private func recordPromptedForHostWithVersion(bare: BareHostAppInfo, hostVersion: String, decision: String) {
        guard bare.pid > 0 else { return }
        // Cache in-memory to avoid repeat prompts.
        rememberPromptedInMemory(pid: bare.pid, startTimeMs: bare.startTimeMs, hostVersion: hostVersion)
        let hostKey = makePromptHostKey(pid: bare.pid, startTimeMs: bare.startTimeMs, hostVersion: hostVersion)
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
        let obj: [String: JsonValue] = [
            "hostPid": .int(Int64(bare.pid)),
            "hostStartMs": .int(bare.startTimeMs),
            "startTimeMs": .int(bare.startTimeMs),
            "hostVersion": .string(hostVersion),
            "hostKey": .string(hostKey),
            "key": .string(hostKey),
            "decision": .string(decision.isEmpty ? "prompted" : decision),
            "updatedAt": .int(nowMs),
        ]
        let payload = MiniJson.stringify(.object(obj), pretty: true) + "\n"
        let fm = FileManager.default
        for dir in candidatePluginDirs() {
            let statePath = (dir as NSString).appendingPathComponent(".relaunch-prompt-state.json")
            let tmpPath = statePath + ".tmp.\(getpid())"
            do {
                try fm.createDirectory(atPath: dir, withIntermediateDirectories: true, attributes: nil)
                try payload.write(toFile: tmpPath, atomically: true, encoding: .utf8)
                // Remove stale path before moveItem
                removePathIncludingDanglingSymlink(statePath)
                try? fm.removeItem(atPath: statePath)
                #if canImport(Darwin)
                if rename(tmpPath, statePath) != 0 {
                    try fm.moveItem(atPath: tmpPath, toPath: statePath)
                }
                #else
                try fm.moveItem(atPath: tmpPath, toPath: statePath)
                #endif
            } catch {
                try? fm.removeItem(atPath: tmpPath)
            }
        }
    }
}

func runWatcherMain() -> Int32 {
    var mode = "watch"
    var customDir: String?
    var customPluginDir: String?
    var overridePort: Int?
    var outFile: String?
    var noNativeDaemon = false
    var noRelaunchPrompt = false
    var noAutoRelaunch = false
    var showHelp = false

    let args = CommandLine.arguments
    var i = 1
    while i < args.count {
        let a = args[i]
        if a == "--help" || a == "-h" { showHelp = true }
        else if a == "--watch" { mode = "watch" }
        else if a == "--once" { mode = "once" }
        else if a == "--remove" { mode = "remove" }
        else if a == "--self-test-launch-guard" { mode = "self-test-launch-guard" }
        else if a == "--no-native-daemon" { noNativeDaemon = true }
        else if a == "--no-relaunch-prompt" { noRelaunchPrompt = true }
        else if a == "--auto-relaunch" { noAutoRelaunch = false }
        else if a == "--no-auto-relaunch" { noAutoRelaunch = true }
        else if a == "--dir" && i + 1 < args.count { i += 1; customDir = args[i] }
        else if a == "--plugin-dir" && i + 1 < args.count { i += 1; customPluginDir = args[i] }
        else if a == "--cdp-port" && i + 1 < args.count {
            i += 1
            if let p = Int(args[i]), p > 0 { overridePort = p }
        }
        else if a == "--out" && i + 1 < args.count { i += 1; outFile = args[i] }
        else if a == "--lang" && i + 1 < args.count {
            i += 1
            InstallerI18n.setExplicitLanguage(args[i])
        }
        else if a.hasPrefix("--lang=") {
            InstallerI18n.setExplicitLanguage(String(a.dropFirst("--lang=".count)))
        }
        i += 1
    }

    if showHelp {
        let helpText = CdpHelper.watcherHelpText()
        if let out = outFile, !out.isEmpty { try? helpText.write(toFile: out, atomically: true, encoding: .utf8) }
        else { print(helpText, terminator: "") }
        return 0
    }

    let rawBase = (customDir?.isEmpty == false)
        ? customDir!
        : ((args[0] as NSString).deletingLastPathComponent)
    let baseDir = URL(fileURLWithPath: rawBase.isEmpty ? "." : rawBase).standardizedFileURL.path

    let defaultInstallDir = URL(
        fileURLWithPath: (FileManager.default.homeDirectoryForCurrentUser.path as NSString)
            .appendingPathComponent("Library/Application Support/agy-prism-studio")
    ).standardizedFileURL.path

    let pluginDir: String
    if let explicitPlugin = customPluginDir, !explicitPlugin.isEmpty {
        pluginDir = URL(fileURLWithPath: explicitPlugin).standardizedFileURL.path
    } else if let envOverride = ProcessInfo.processInfo.environment["AG_PRISM_PLUGIN_DIR"], !envOverride.isEmpty {
        pluginDir = CdpHelper.getDefaultNativePluginDir()
    } else if customDir == nil || baseDir == defaultInstallDir {
        pluginDir = CdpHelper.getDefaultNativePluginDir()
    } else {
        let parentDir = (baseDir as NSString).deletingLastPathComponent
        let baseName = (baseDir as NSString).lastPathComponent
        pluginDir = (parentDir as NSString).appendingPathComponent("\(baseName)-native-plugin")
    }

    if mode == "self-test-launch-guard" {
        return LaunchGuard.runSelfTest()
    }

    let app = WatcherApp(baseDir: baseDir, pluginDir: pluginDir, isWatch: mode == "watch", noNativeDaemon: noNativeDaemon, noRelaunchPrompt: noRelaunchPrompt, noAutoRelaunch: noAutoRelaunch)

    if mode == "once" {
        return app.runOnce(overridePort: overridePort, outFile: outFile)
    }
    if mode == "remove" {
        return app.runRemove(overridePort: overridePort, outFile: outFile)
    }
    return app.runWatch(overridePort: overridePort)
}

exit(runWatcherMain())
