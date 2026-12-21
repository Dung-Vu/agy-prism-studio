import Foundation
#if canImport(Darwin)
import Darwin
#endif

struct CdpPageInfo {
    let id: String
    let title: String
    let url: String
    let webSocketDebuggerUrl: String
}

struct BareHostAppInfo {
    let pid: Int32
    let appPath: String
    let startTimeMs: Int64
    let uptimeMs: Int64
}

struct CdpError: Error, LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { return message }
}

enum InstallerI18n {
    private static let lock = NSLock()
    private static var cachedLang: String? = nil

    static func normalizeLangCode(_ raw: String?) -> String? {
        guard let s = raw?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !s.isEmpty else { return nil }
        if s == "vi" || s.hasPrefix("vi-") || s.hasPrefix("vi_") || s == "vn" || s == "vietnamese" { return "vi" }
        if s == "en" || s.hasPrefix("en-") || s.hasPrefix("en_") || s == "english" { return "en" }
        return nil
    }

    static func parseCliLang(_ args: [String] = CommandLine.arguments) -> String? {
        var i = 1
        while i < args.count {
            let a = args[i]
            if a == "--lang", i + 1 < args.count {
                if let norm = normalizeLangCode(args[i + 1]) { return norm }
                i += 2; continue
            }
            if a.hasPrefix("--lang="), let norm = normalizeLangCode(String(a.dropFirst(7))) { return norm }
            i += 1
        }
        return nil
    }

    static func detectLanguage(
        args: [String] = CommandLine.arguments,
        environment: [String: String] = ProcessInfo.processInfo.environment,
        preferredLanguages: [String] = Locale.preferredLanguages
    ) -> String {
        if let cli = parseCliLang(args) { return cli }
        if let envVal = normalizeLangCode(environment["AG_PRISM_LANG"]) { return envVal }
        if let first = preferredLanguages.first?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), first.hasPrefix("vi") {
            return "vi"
        }
        return "en"
    }

    static func setExplicitLanguage(_ raw: String?) {
        guard let norm = normalizeLangCode(raw) else { return }
        lock.lock(); cachedLang = norm; lock.unlock()
    }

    static var currentLanguage: String {
        lock.lock()
        if let existing = cachedLang { lock.unlock(); return existing }
        let resolved = detectLanguage()
        cachedLang = resolved
        lock.unlock()
        return resolved
    }

    static var isVietnamese: Bool { return currentLanguage == "vi" }
    static func tr(_ vi: String, _ en: String) -> String { return isVietnamese ? vi : en }
}

final class PluginManifest {
    let version: String
    let styleId: String
    let settingBinding: String
    let parts: [String]
    let defaultConfig: [String: JsonValue]
    let validators: [String: JsonValue]
    let removeExpression: String

    init(
        version: String,
        styleId: String,
        settingBinding: String,
        parts: [String],
        defaultConfig: [String: JsonValue],
        validators: [String: JsonValue],
        removeExpression: String
    ) {
        self.version = version
        self.styleId = styleId
        self.settingBinding = settingBinding
        self.parts = parts
        self.defaultConfig = defaultConfig
        self.validators = validators
        self.removeExpression = removeExpression
    }

    static func load(baseDir: String) throws -> PluginManifest {
        let manifestPath = (baseDir as NSString).appendingPathComponent("manifest.json")
        let text = try String(contentsOfFile: manifestPath, encoding: .utf8)
        let raw = try MiniJson.parseObject(text)
        let version = raw["version"]?.stringValue ?? "1.0.9-beta.2"
        let styleId = raw["styleId"]?.stringValue ?? "ag-prism-css"
        let settingBinding = raw["settingBinding"]?.stringValue ?? "__agPrismSetting"
        let removeExpression = raw["removeExpression"]?.stringValue ?? ""
        var parts: [String] = []
        if let arr = raw["parts"]?.arrayValue {
            for item in arr {
                if let s = item.stringValue, !s.isEmpty {
                    parts.append(s)
                }
            }
        }
        var defaultConfig = CdpHelper.createDefaultConfig()
        if let rawDef = raw["defaultConfig"]?.objectValue {
            for (k, v) in rawDef {
                if case .null = v { continue }
                defaultConfig[k] = v
            }
        }
        var validators = CdpHelper.createDefaultValidators()
        if let rawVal = raw["validators"]?.objectValue {
            for (k, v) in rawVal {
                if case .null = v { continue }
                validators[k] = v
            }
        }
        return PluginManifest(
            version: version,
            styleId: styleId,
            settingBinding: settingBinding,
            parts: parts,
            defaultConfig: defaultConfig,
            validators: validators,
            removeExpression: removeExpression
        )
    }
}

final class CdpSession: NSObject, URLSessionWebSocketDelegate {
    private var urlSession: URLSession!
    private var wsTask: URLSessionWebSocketTask!
    private let lock = NSLock()
    private let sendQueue = DispatchQueue(label: "io.github.dung-vu.agy-prism-studio.cdp.send")
    private var nextId: Int = 0
    private var pending: [Int: (Result<[String: JsonValue], Error>) -> Void] = [:]
    private var listeners: [String: [([String: JsonValue]) -> Void]] = [:]
    private var closed = false
    private var opened = false
    private var openCallback: ((Error?) -> Void)?

    var onClose: (() -> Void)?

    private override init() {
        super.init()
    }

    private static func isLoopbackWsUrl(_ u: URL) -> Bool {
        guard let s = u.scheme?.lowercased(), s == "ws" || s == "wss", u.user == nil, u.password == nil,
              let h = u.host?.trimmingCharacters(in: CharacterSet(charactersIn: "[]")).lowercased() else { return false }
        return h == "127.0.0.1" || h == "localhost" || h == "::1"
    }

    private static func isAllowedCdpMethod(_ m: String) -> Bool {
        if m == "Browser.close" { return true }
        guard let i = m.firstIndex(of: ".") else { return false }
        let d = m[..<i], fn = m[m.index(after: i)...]
        guard (d == "Page" || d == "Runtime" || d == "Target") && !fn.isEmpty else { return false }
        return fn.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
    }

    static func connect(wsUrl: String, timeoutMs: Int = 3000) throws -> CdpSession {
        guard let url = URL(string: wsUrl), isLoopbackWsUrl(url) else {
            throw CdpError("Refused non-loopback CDP WebSocket URL")
        }
        let session = CdpSession()
        let cfg = URLSessionConfiguration.ephemeral
        cfg.connectionProxyDictionary = [:]
        cfg.timeoutIntervalForRequest = max(1.0, Double(timeoutMs) / 1000.0)
        let delegateQueue = OperationQueue()
        delegateQueue.maxConcurrentOperationCount = 1
        delegateQueue.name = "io.github.dung-vu.agy-prism-studio.cdp.ws"

        let sem = DispatchSemaphore(value: 0)
        var connectErr: Error?

        session.lock.lock()
        session.openCallback = { err in
            connectErr = err
            sem.signal()
        }
        session.lock.unlock()

        let urlSession = URLSession(configuration: cfg, delegate: session, delegateQueue: delegateQueue)
        let task = urlSession.webSocketTask(with: url)
        task.maximumMessageSize = 64 * 1024 * 1024
        session.urlSession = urlSession
        session.wsTask = task
        task.resume()

        let waitResult = sem.wait(timeout: .now() + .milliseconds(timeoutMs))
        if waitResult == .timedOut {
            session.lock.lock()
            session.openCallback = nil
            session.lock.unlock()
            session.close()
            throw CdpError("CDP connect timeout")
        }
        if let err = connectErr {
            session.close()
            throw err
        }
        return session
    }

    func on(_ method: String, callback: @escaping ([String: JsonValue]) -> Void) {
        lock.lock()
        var list = listeners[method] ?? []
        list.append(callback)
        listeners[method] = list
        lock.unlock()
    }

    func send(_ method: String, params: [String: JsonValue]? = nil, timeoutMs: Int = 5000) throws -> [String: JsonValue] {
        guard CdpSession.isAllowedCdpMethod(method) else { throw CdpError("Blocked CDP method: \(method)") }
        lock.lock()
        if closed {
            lock.unlock()
            throw CdpError("CDP connection closed")
        }
        nextId += 1
        let id = nextId
        let sem = DispatchSemaphore(value: 0)
        var outcome: Result<[String: JsonValue], Error>?
        pending[id] = { res in
            outcome = res
            sem.signal()
        }
        lock.unlock()

        let payload: JsonValue = .object([
            "id": .int(Int64(id)),
            "method": .string(method),
            "params": .object(params ?? [:])
        ])
        let json = MiniJson.stringify(payload, pretty: false)

        sendQueue.async { [weak self] in
            guard let self = self else { return }
            self.lock.lock()
            let isClosed = self.closed
            let task = self.wsTask
            self.lock.unlock()
            if isClosed || task == nil { return }
            task!.send(.string(json)) { [weak self] err in
                if let err = err {
                    self?.failPending(id: id, error: err)
                }
            }
        }

        let waitRes = sem.wait(timeout: .now() + .milliseconds(timeoutMs))
        if waitRes == .timedOut {
            lock.lock()
            pending.removeValue(forKey: id)
            let wasClosed = closed
            lock.unlock()
            if wasClosed {
                throw CdpError("CDP connection closed")
            }
            throw CdpError("CDP \(method) timeout")
        }

        switch outcome {
        case .success(let val):
            return val
        case .failure(let err):
            throw err
        case .none:
            throw CdpError("CDP \(method) failed")
        }
    }

    func evaluate(_ expression: String, awaitPromise: Bool = false) throws -> JsonValue {
        let res = try send("Runtime.evaluate", params: [
            "expression": .string(expression),
            "returnByValue": .bool(true),
            "awaitPromise": .bool(awaitPromise)
        ], timeoutMs: 15000)

        if let exDetails = res["exceptionDetails"]?.objectValue {
            var msg = exDetails["exception"]?.objectValue?["description"]?.stringValue
            if msg == nil || msg!.isEmpty {
                msg = exDetails["text"]?.stringValue
            }
            throw CdpError(msg ?? "Runtime.evaluate exception")
        }

        if let resultObj = res["result"]?.objectValue, let val = resultObj["value"] {
            return val
        }
        return .null
    }

    func close() {
        markClosed()
        lock.lock()
        let task = wsTask
        let session = urlSession
        lock.unlock()
        task?.cancel(with: .normalClosure, reason: nil)
        session?.invalidateAndCancel()
    }

    private func failPending(id: Int, error: Error) {
        lock.lock()
        let cb = pending.removeValue(forKey: id)
        lock.unlock()
        cb?(.failure(error))
    }

    private func startReceiveLoop() {
        lock.lock()
        let isClosed = closed
        let task = wsTask
        lock.unlock()
        if isClosed || task == nil { return }

        task!.receive { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .success(let message):
                switch message {
                case .string(let text):
                    self.handleMessage(text)
                case .data(let data):
                    if let text = String(data: data, encoding: .utf8) {
                        self.handleMessage(text)
                    }
                @unknown default:
                    break
                }
                self.startReceiveLoop()
            case .failure:
                self.markClosed()
            }
        }
    }

    private func handleMessage(_ text: String) {
        guard let msg = try? MiniJson.parseObject(text) else { return }

        if let method = msg["method"]?.stringValue {
            let params = msg["params"]?.objectValue ?? [:]
            lock.lock()
            let callbacks = listeners[method] ?? []
            lock.unlock()
            for cb in callbacks {
                cb(params)
            }
            return
        }

        if let id = msg["id"]?.intValue {
            lock.lock()
            let cb = pending.removeValue(forKey: id)
            lock.unlock()
            guard let callback = cb else { return }
            if let errVal = msg["error"], case .null = errVal {
            } else if let errVal = msg["error"] {
                let errMsg = errVal.objectValue?["message"]?.stringValue ?? MiniJson.stringify(errVal, pretty: false)
                callback(.failure(CdpError(errMsg)))
                return
            }
            let resDict = msg["result"]?.objectValue ?? [:]
            callback(.success(resDict))
        }
    }

    private func markClosed() {
        lock.lock()
        if closed { lock.unlock(); return }
        closed = true
        let pendingCallbacks = pending
        pending.removeAll()
        let closeHandler = onClose
        let openCb = openCallback
        openCallback = nil
        lock.unlock()

        openCb?(CdpError("CDP connection closed"))
        for (_, cb) in pendingCallbacks { cb(.failure(CdpError("CDP connection closed"))) }
        closeHandler?()
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        lock.lock()
        opened = true
        let cb = openCallback
        openCallback = nil
        lock.unlock()
        startReceiveLoop()
        cb?(nil)
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        markClosed()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        let wasOpened = opened
        let cb = openCallback
        openCallback = nil
        lock.unlock()
        if !wasOpened, let cb = cb {
            cb(error ?? CdpError("CDP connect failed"))
        }
        markClosed()
    }
}

enum CdpHelper {
    static func getPortFilePath() -> String {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return ((home as NSString)
            .appendingPathComponent("Library/Application Support/Antigravity/DevToolsActivePort"))
    }

    static func readPort(overridePort: Int?) -> Int? {
        if let p = overridePort, p > 0 { return p }
        if let envPort = ProcessInfo.processInfo.environment["AG_CDP_PORT"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !envPort.isEmpty,
           let p = Int(envPort), p > 0 {
            return p
        }
        let portFile = getPortFilePath()
        guard let text = try? String(contentsOfFile: portFile, encoding: .utf8) else { return nil }
        let firstLine = text.components(separatedBy: CharacterSet.newlines).first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if let p = Int(firstLine), p > 0 {
            return p
        }
        return nil
    }

    // Shared ephemeral session for /json/list probes.
    private static let listPagesSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.connectionProxyDictionary = [:]
        cfg.urlCache = nil
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.timeoutIntervalForRequest = 2.0
        cfg.timeoutIntervalForResource = 2.0
        return URLSession(configuration: cfg)
    }()

    static func listPages(port: Int) throws -> [CdpPageInfo] {
        guard let url = URL(string: "http://127.0.0.1:\(port)/json/list") else {
            throw CdpError("Invalid CDP HTTP URL")
        }

        let sem = DispatchSemaphore(value: 0)
        var fetchedData: Data?
        var fetchedError: Error?

        let task = listPagesSession.dataTask(with: url) { data, _, err in
            fetchedData = data
            fetchedError = err
            sem.signal()
        }
        task.resume()

        if sem.wait(timeout: .now() + .milliseconds(2500)) == .timedOut {
            task.cancel()
            throw CdpError("CDP /json/list timeout")
        }
        if let err = fetchedError {
            throw err
        }
        guard let data = fetchedData, let jsonText = String(data: data, encoding: .utf8) else {
            throw CdpError("Empty response from /json/list")
        }

        let targets = try MiniJson.parseArray(jsonText)
        var pages: [CdpPageInfo] = []
        for targetVal in targets {
            guard let t = targetVal.objectValue else { continue }
            let type = t["type"]?.stringValue ?? ""
            let wsUrl = t["webSocketDebuggerUrl"]?.stringValue ?? ""
            let pageUrl = t["url"]?.stringValue ?? ""
            let title = t["title"]?.stringValue ?? ""
            if isEligibleTarget(type: type, wsUrl: wsUrl, title: title, pageUrl: pageUrl) {
                let id = t["id"]?.stringValue ?? wsUrl
                pages.append(CdpPageInfo(id: id, title: title, url: pageUrl, webSocketDebuggerUrl: wsUrl))
            }
        }
        return pages
    }

    static func isBareAuxiliaryTarget(title: String, pageUrl: String) -> Bool {
        let ttl = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if ttl.caseInsensitiveCompare("Untitled") == .orderedSame ||
           ttl.caseInsensitiveCompare("launchpad") == .orderedSame {
            return true
        }
        let url = pageUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanEnd = url.firstIndex(where: { $0 == "?" || $0 == "#" }) ?? url.endIndex
        let cleanLower = String(url[..<cleanEnd]).lowercased()
        if cleanLower.hasSuffix("/launchpad") || cleanLower.hasSuffix("/launchpad.html") {
            return true
        }
        return false
    }

    static func isEligibleTarget(type: String, wsUrl: String, title: String, pageUrl: String) -> Bool {
        if type != "page" || wsUrl.isEmpty { return false }
        let url = pageUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        let ttl = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if url.isEmpty { return false }
        let lowerUrl = url.lowercased()
        let blockedPrefixes = ["devtools://", "data:", "about:", "chrome:", "chrome-extension:", "edge:", "blob:", "plugin:", "agy-mcp-app:", "agy-browser-stream:", "agy-favicon:"]
        for pfx in blockedPrefixes {
            if lowerUrl.hasPrefix(pfx) { return false }
        }
        if isBareAuxiliaryTarget(title: ttl, pageUrl: url) { return false }
        if lowerUrl.hasPrefix("vscode-file://") || lowerUrl.hasPrefix("app://") { return true }
        if lowerUrl.hasPrefix("file://") {
            return lowerUrl.contains("workbench") || lowerUrl.contains("antigravity") || ttl.lowercased().contains("antigravity")
        }
        guard let parsed = URL(string: url), let scheme = parsed.scheme?.lowercased(), (scheme == "http" || scheme == "https") else {
            return false
        }
        let host = (parsed.host ?? "").lowercased()
        if host != "127.0.0.1" && host != "localhost" && host != "::1" && host != "[::1]" { return false }
        let lowerPath = parsed.path.lowercased()
        if lowerPath == "/viewer" || lowerPath.hasPrefix("/viewer/") ||
           lowerPath == "/sandbox" || lowerPath.hasPrefix("/sandbox/") ||
           lowerPath == "/stream" || lowerPath.hasPrefix("/stream/") ||
           lowerPath == "/api" || lowerPath.hasPrefix("/api/") {
            return false
        }
        if ttl.lowercased().contains("antigravity") { return true }
        if scheme == "https" && (ttl.isEmpty || ttl.lowercased().hasPrefix("127.0.0.1")) { return true }
        return false
    }

    static func computeHash(_ str: String) -> String {
        var h: UInt32 = 2166136261
        for unit in str.utf16 {
            h ^= UInt32(unit)
            h = h &* 16777619
        }
        return String(h, radix: 36)
    }

    private static let canonicalLangValues = ["auto", "vi", "en"]
    private static let onOffValues = ["on", "off"]
    private static let autoOnOffValues = ["auto", "on", "off"]
    private static let strictOnBoolKeys = ["ignoreReducedMotion", "sidebarCompact", "codeLigatures", "autoArchiveOnExit", "telemetrySpeedCard", "telemetryPassiveQuotaOnly", "prismDockPinned"]
    private static let notOffBoolKeys = ["homeGlow", "smoothCaret", "contextMenu"]

    private static let enumSchemaSpecs: [(String, String, String)] = [
        ("language", "vi", "L"), ("lang", "vi", "L"),
        ("palette", "obsidian", "host,obsidian,warm,claude"), ("lightPreset", "crystal", "crystal,alabaster"),
        ("darkAuraStyle", "prism", "prism,neon"), ("motionLevel", "ultra", "off,subtle,standard,ultra"),
        ("performanceMode", "balanced", "balanced,performance,quality,auto,eco"), ("targetFps", "180", "60,120,180,native"),
        ("telemetryModule", "auto", "A"), ("telemetryQuotaMode", "compact", "compact,both"),
        ("effortSliderModule", "auto", "A"), ("effortMemory", "on", "O"), ("periodicModelPicker", "standard", "standard,keyboard3d,off"),
        ("homeLayout", "studio", "studio,classic,off"), ("homeMode", "studio", "studio,classic,off"),
        ("convRipple", "off", "off,subtle,medium,full"), ("ripple", "on", "O"), ("composer", "on", "O"),
        ("placeholderStyle", "studio", "studio,host"), ("promptStyle", "studio", "studio,host"),
        ("mascot", "crab", "crab,minis,quad,quad-minis,dual,off"), ("logoInk", "accent", "accent,foreground"),
        ("sidebar", "on", "O"), ("sidebarNavFold", "off", "off,on"), ("projectPartitions", "off", "O"),
        ("scrollBottomMotion", "smooth", "smooth,instant"), ("accentTone", "follow", "follow,cobalt,iris,amber,mono"),
        ("cornerStyle", "balanced", "sharp,balanced,soft"), ("ambientIntensity", "100", "0,35,70,100"),
        ("darkAura", "subtle", "subtle,balanced,vivid"),
        ("omniModule", "on", "O"), ("linkTarget", "builtin", "builtin,external"),
        ("sidebarStudio", "off", "O"),
        ("contextGuard", "off", "O"), ("compactThreshold", "80", "off,75,80,85,90"),
        ("composerDrafts", "off", "O"), ("hostPerf", "on", "O"), ("inlineDiffModule", "on", "O"),
    ]
    private static let boolSchemaDefaultTrueKeys = ["homeRipple", "homeGlow", "composerRestyle", "sidebarRestyle", "smoothCaret", "contextMenu"]
    private static let boolSchemaDefaultFalseKeys = ["ignoreReducedMotion", "sidebarCompact", "codeLigatures", "autoArchiveOnExit", "telemetrySpeedCard", "telemetryPassiveQuotaOnly", "prismDockPinned"]
    private static let stringSchemaKeys: [String] = ["telemetryMetrics", "telemetryCardOrder", "hiddenDockTabs"]

    private static func expandEnumSpec(_ spec: String) -> JsonValue {
        let items: [String]
        if spec == "L" { items = canonicalLangValues }
        else if spec == "A" { items = autoOnOffValues }
        else if spec == "O" { items = onOffValues }
        else { items = spec.split(separator: ",").map(String.init) }
        return .array(items.map { .string($0) })
    }

    static func createDefaultConfig() -> [String: JsonValue] {
        var d: [String: JsonValue] = [:]
        for (k, def, _) in enumSchemaSpecs { d[k] = .string(def) }
        for k in boolSchemaDefaultTrueKeys { d[k] = .bool(true) }
        for k in boolSchemaDefaultFalseKeys { d[k] = .bool(false) }
        for k in stringSchemaKeys { d[k] = .string("") }
        d["pollIntervalMs"] = .int(2500)
        return d
    }

    static func createDefaultValidators() -> [String: JsonValue] {
        var v: [String: JsonValue] = [:]
        for (k, _, spec) in enumSchemaSpecs { v[k] = expandEnumSpec(spec) }
        for k in boolSchemaDefaultTrueKeys { v[k] = .string("boolean") }
        for k in boolSchemaDefaultFalseKeys { v[k] = .string("boolean") }
        for k in stringSchemaKeys { v[k] = .string("string") }
        return v
    }

    private static let builtinValidators: [String: JsonValue] = createDefaultValidators()

    static func normalizeMascotConfigValue(_ raw: String?) -> String? {
        guard let s = raw else { return nil }
        if s == "dual" { return "crab" }
        if s == "off" || s == "crab" || s == "minis" || s == "quad" || s == "quad-minis" { return s }
        guard s.hasPrefix("r:"), s.count > 2 else { return nil }
        var body = String(s.dropFirst(2))
        let minis = body.hasSuffix("+m")
        if minis { body = String(body.dropLast(2)) }
        var counts = [0, 0, 0, 0]
        var seen = [false, false, false, false]
        var rawTotal = 0
        var total = 0
        if !body.isEmpty {
            for tok in body.split(separator: ",", omittingEmptySubsequences: false) {
                let chars = Array(tok.unicodeScalars)
                guard chars.count == 2 else { return nil }
                let idx: Int
                switch chars[0] {
                case "c": idx = 0
                case "k": idx = 1
                case "d": idx = 2
                case "w": idx = 3
                default: return nil
                }
                let digit = Int(chars[1].value) - 48
                guard digit >= 0 && digit <= 4 && !seen[idx] else { return nil }
                seen[idx] = true
                rawTotal += digit
                let clamped = digit > 0 ? 1 : 0
                counts[idx] = clamped
                total += clamped
            }
        }
        if rawTotal > 6 || total > 4 { return nil }
        if total == 0 && !minis { return "off" }
        if counts[0] == 1 && counts[1] == 1 && counts[2] == 0 && counts[3] == 0 { return minis ? "minis" : "crab" }
        if counts[0] == 1 && counts[1] == 1 && counts[2] == 1 && counts[3] == 1 { return minis ? "quad-minis" : "quad" }
        let names = ["c", "k", "d", "w"]
        var parts: [String] = []
        for i in 0..<4 where counts[i] > 0 { parts.append("\(names[i])\(counts[i])") }
        return "r:" + parts.joined(separator: ",") + (minis ? "+m" : "")
    }

    private static func extractSchemaInteger(_ value: JsonValue) -> Int64? {
        switch value {
        case .int(let n): return n
        case .double(let d):
            guard d.isFinite, d.rounded(.towardZero) == d,
                  d >= -9007199254740991.0, d <= 9007199254740991.0 else { return nil }
            return Int64(d)
        default: return nil
        }
    }

    private static func toBoolOnOff(_ val: JsonValue?) -> Bool {
        guard let v = val else { return true }
        if case .bool(let b) = v { return b }
        if let s = v.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            return s != "off" && s != "false"
        }
        return true
    }

    private static func toStrictOnBool(_ val: JsonValue?) -> Bool {
        guard let v = val else { return false }
        if case .bool(let b) = v { return b }
        if let s = v.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            return s == "on" || s == "true"
        }
        return false
    }

    static func reconcileConfigAliases(_ raw: [String: JsonValue]) -> [String: JsonValue] {
        var out = raw
        if let lang = out["language"] { out["lang"] = lang }
        else if let lang = out["lang"] { out["language"] = lang }

        if let hl = out["homeLayout"] { out["homeMode"] = hl }
        else if let hm = out["homeMode"] { out["homeLayout"] = hm }

        for (bk, sk) in [("homeRipple", "ripple"), ("composerRestyle", "composer"), ("sidebarRestyle", "sidebar")] {
            if out[bk] != nil || out[sk] != nil {
                let on = toBoolOnOff(out[bk] ?? out[sk])
                out[bk] = .bool(on)
                out[sk] = .string(on ? "on" : "off")
            }
        }
        if let ps = out["placeholderStyle"] { out["promptStyle"] = ps }
        else if let pr = out["promptStyle"] { out["placeholderStyle"] = pr }
        if let cr = out["convRipple"] {
            if case .bool(let b) = cr { out["convRipple"] = .string(b ? "medium" : "off") }
            else if let s = cr.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
                if s == "on" || s == "true" { out["convRipple"] = .string("medium") }
                else if s == "off" || s == "false" { out["convRipple"] = .string("off") }
                else if s == "subtle" || s == "medium" || s == "full" { out["convRipple"] = .string(s) }
            }
        }
        if let pp = out["periodicModelPicker"] {
            if case .bool(let b) = pp { out["periodicModelPicker"] = .string(b ? "standard" : "off") }
            else if let s = pp.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
                if s == "on" || s == "true" || s == "2d" || s == "lowpower" || s == "standard" { out["periodicModelPicker"] = .string("standard") }
                else if s == "3d" || s == "keyboard3d" { out["periodicModelPicker"] = .string("keyboard3d") }
                else if s == "off" || s == "false" { out["periodicModelPicker"] = .string("off") }
            }
        }
        for k in strictOnBoolKeys { if let v = out[k], (v.boolValue != nil || v.stringValue != nil) { out[k] = .bool(toStrictOnBool(v)) } }
        for k in notOffBoolKeys { if let v = out[k], (v.boolValue != nil || v.stringValue != nil) { out[k] = .bool(toBoolOnOff(v)) } }
        for k in ["telemetryModule", "effortSliderModule", "effortMemory", "omniModule", "sidebarStudio", "sidebarNavFold", "projectPartitions", "contextGuard", "composerDrafts", "hostPerf", "inlineDiffModule", "wallpaperModule", "suggesterModule"] {
            if let v = out[k], case .bool(let b) = v { out[k] = .string(b ? "on" : "off") }
        }
        if out["palette"]?.stringValue == "claude" { out["palette"] = .string("warm") }
        if let pm = out["performanceMode"]?.stringValue {
            if pm == "auto" { out["performanceMode"] = .string("balanced") }
            else if pm == "eco" { out["performanceMode"] = .string("performance") }
        }
        if out["mascot"]?.stringValue == "dual" {
            out["mascot"] = .string("crab")
        } else if let ms = out["mascot"]?.stringValue, let normMascot = normalizeMascotConfigValue(ms) {
            out["mascot"] = .string(normMascot)
        }
        if let pv = out["pollIntervalMs"], let iv = extractSchemaInteger(pv) { out["pollIntervalMs"] = .int(iv) }
        if let dw = out["dockWidthPx"], let iv = extractSchemaInteger(dw) { out["dockWidthPx"] = .int(iv) }
        for lk in stringSchemaKeys {
            if let lv = out[lk] {
                var rawStr = ""
                if let arr = lv.arrayValue {
                    rawStr = arr.compactMap { $0.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }.filter { !$0.isEmpty }.joined(separator: ",")
                } else if let s = lv.stringValue {
                    rawStr = s
                }
                let cleaned = String(rawStr.unicodeScalars.filter { $0 != "\0" && $0 != "\r" && $0 != "\n" })
                out[lk] = .string(String(cleaned.prefix(160)))
            }
        }
        return out
    }

    static func readConfig(baseDir: String, manifest: PluginManifest) -> [String: JsonValue] {
        var cfg = createDefaultConfig()
        for (k, v) in manifest.defaultConfig {
            if case .null = v { continue }
            cfg[k] = v
        }
        let cfgPath = (baseDir as NSString).appendingPathComponent("config.json")
        if let text = try? String(contentsOfFile: cfgPath, encoding: .utf8),
           let userCfg = try? MiniJson.parseObject(text) {
            var reconciled = reconcileConfigAliases(userCfg)
            if reconciled["homeGlow"] == nil, reconciled["homeRipple"]?.boolValue == false {
                reconciled["homeGlow"] = .bool(false)
            }
            for (k, v) in reconciled {
                if case .null = v { continue }
                if k == "pollIntervalMs" {
                    if let iv = extractSchemaInteger(v), iv >= 500 && iv <= 60000 { cfg[k] = .int(iv) }
                    continue
                }
                if k == "dockWidthPx" {
                    if let iv = extractSchemaInteger(v), iv >= 380 && iv <= 560 { cfg[k] = .int(iv) }
                    continue
                }
                if k == "autoPromptCdpRelaunch" || k == "autoRelaunchOnBareLaunch" {
                    if v.boolValue != nil { cfg[k] = v }
                    continue
                }
                if k == "wallpaperModule" || k == "suggesterModule" {
                    if let s = v.stringValue, s == "on" || s == "off" { cfg[k] = v }
                    continue
                }
                let isKnown = builtinValidators[k] != nil || manifest.validators[k] != nil
                if !isKnown || validateConfigEntry(manifest: manifest, key: k, value: v) {
                    cfg[k] = v
                }
            }
        }
        return reconcileConfigAliases(cfg)
    }

    static func resolvePerfModeAutoTag(baseDir: String) -> Int {
        let cfgPath = (baseDir as NSString).appendingPathComponent("config.json")
        guard let text = try? String(contentsOfFile: cfgPath, encoding: .utf8),
              let raw = try? MiniJson.parseObject(text),
              let pmStr = raw["performanceMode"]?.stringValue else {
            return 1
        }
        let norm = pmStr.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if norm == "performance" || norm == "eco" || norm == "balanced" || norm == "quality" { return 0 }
        return norm == "auto" ? 2 : 1
    }

    static func validateConfigEntry(manifest: PluginManifest, key: String, value: JsonValue) -> Bool {
        guard !key.isEmpty else { return false }
        if key == "mascot" {
            return normalizeMascotConfigValue(value.stringValue) != nil
        }
        if key == "pollIntervalMs" {
            guard let iv = extractSchemaInteger(value) else { return false }
            return iv >= 500 && iv <= 60000
        }
        if key == "dockWidthPx" {
            guard let iv = extractSchemaInteger(value) else { return false }
            return iv >= 380 && iv <= 560
        }
        if key == "autoPromptCdpRelaunch" || key == "autoRelaunchOnBareLaunch" {
            if case .bool = value { return true }
            return false
        }
        if key == "wallpaperModule" || key == "suggesterModule" {
            return value.stringValue == "on" || value.stringValue == "off"
        }
        guard let rule = manifest.validators[key] ?? builtinValidators[key] else { return false }
        if let ruleStr = rule.stringValue {
            if ruleStr == "boolean" {
                if case .bool = value { return true }
                if let sv = value.stringValue, (sv == "on" || sv == "off") { return true }
                return false
            }
            if ruleStr == "string" {
                guard let sv = value.stringValue, sv.utf16.count <= 160 else { return false }
                return !sv.unicodeScalars.contains { $0 == "\0" || $0 == "\r" || $0 == "\n" }
            }
            return false
        } else if let allowed = rule.arrayValue {
            guard let strVal = value.stringValue else { return false }
            return allowed.contains { $0.stringValue == strVal }
        }
        return false
    }

    static func updateConfigBatch(baseDir: String, manifest: PluginManifest, entries: [String: JsonValue]) -> Bool {
        var validPatch: [String: JsonValue] = [:]
        for (k, v) in entries {
            if validateConfigEntry(manifest: manifest, key: k, value: v) {
                validPatch[k] = v
            }
        }
        if validPatch.isEmpty { return false }

        let reconciledPatch = reconcileConfigAliases(validPatch)
        var next = readConfig(baseDir: baseDir, manifest: manifest)
        for (k, v) in reconciledPatch {
            next[k] = v
        }
        next = reconcileConfigAliases(next)
        let cfgPath = (baseDir as NSString).appendingPathComponent("config.json")
        do {
            try atomicWriteJsonObject(next, toFile: cfgPath)
            return true
        } catch {
            return false
        }
    }

    static func updateConfigSetting(baseDir: String, manifest: PluginManifest, key: String, value: JsonValue) -> Bool {
        return updateConfigBatch(baseDir: baseDir, manifest: manifest, entries: [key: value])
    }

    static func getDefaultNativePluginDir() -> String {
        if let envOverride = ProcessInfo.processInfo.environment["AG_PRISM_PLUGIN_DIR"],
           !envOverride.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return URL(fileURLWithPath: envOverride.trimmingCharacters(in: .whitespacesAndNewlines)).standardizedFileURL.path
        }
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return (((home as NSString).appendingPathComponent(".gemini/config/plugins")) as NSString)
            .appendingPathComponent("agy-prism-studio")
    }

    static func readNativeDaemonPid(pluginDir: String) -> Int32? {
        guard !pluginDir.isEmpty else { return nil }
        let pidPath = (pluginDir as NSString).appendingPathComponent(".daemon.pid")
        guard let raw = try? String(contentsOfFile: pidPath, encoding: .utf8) else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return nil }
        if let plainPid = Int32(trimmed), plainPid > 0 { return plainPid }
        if trimmed.hasPrefix("{"),
           let obj = try? MiniJson.parseObject(trimmed),
           let pidVal = obj["pid"] {
            if case .int(let n) = pidVal, n > 0 && n <= Int64(Int32.max) {
                return Int32(n)
            }
            if case .double(let d) = pidVal, d > 0 && d <= Double(Int32.max) {
                return Int32(d)
            }
        }
        return nil
    }

    static func readProcessOutput(_ process: Process) throws -> Data {
        try autoreleasepool {
            let output = Pipe()
            defer {
                try? output.fileHandleForReading.close()
                try? output.fileHandleForWriting.close()
            }
            process.standardOutput = output
            process.standardError = FileHandle.nullDevice
            try process.run()
            let data = output.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            return data
        }
    }

    private static func runPsQuery(pid: Int32, format: String) -> String {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/ps")
        proc.arguments = ["-p", "\(pid)", "-o", format]
        do {
            let data = try CdpHelper.readProcessOutput(proc)
            return String(data: data, encoding: .utf8) ?? ""
        } catch {
            return ""
        }
    }

    static func isExpectedDaemonProcess(pid: Int32, pluginDir: String = "") -> Bool {
        guard pid > 0 else { return false }
        let comm = runPsQuery(pid: pid, format: "comm=").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if comm.isEmpty { return false }
        let commBase = (comm as NSString).lastPathComponent
        if commBase == "agy-prism-studio-watcher" ||
           commBase == "obsidian-prism-watcher" ||
           comm.contains("agy-prism-studio") ||
           comm.contains("obsidian-prism") ||
           comm.contains("agy-claude-style") {
            return true
        }
        if comm.contains("node") || comm.contains("watcher") {
            let cmd = runPsQuery(pid: pid, format: "command=")
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: "\\", with: "/")
                .lowercased()
            if cmd.isEmpty { return false }
            if ["agy-prism-studio", "obsidian-prism", "antigravity-prism", "agy-claude-style", "sidecars/daemon/main.mjs", "daemon/main.mjs", "watch.js"].contains(where: { cmd.contains($0) }) {
                return true
            }
            if !pluginDir.isEmpty {
                let normPlugin = pluginDir
                    .replacingOccurrences(of: "\\", with: "/")
                    .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                    .lowercased()
                if !normPlugin.isEmpty && cmd.contains(normPlugin) {
                    return true
                }
            }
            return false
        }
        if comm.contains("antigravity") || comm.contains("electron") || comm.hasSuffix("/agy") || comm == "agy" {
            let args = runPsQuery(pid: pid, format: "args=").replacingOccurrences(of: "\\", with: "/").lowercased()
            if args.isEmpty || args.contains("--type=") { return false }
            var hasPrismOwner = args.contains("agy-prism-studio") || args.contains("obsidian-prism") || args.contains("antigravity-prism") || args.contains("agy-claude-style")
            if !hasPrismOwner && !pluginDir.isEmpty {
                let normPlugin = pluginDir.replacingOccurrences(of: "\\", with: "/").lowercased()
                if !normPlugin.isEmpty && args.contains(normPlugin) {
                    hasPrismOwner = true
                }
            }
            let hasDaemonEntry = args.contains("sidecars/daemon/main.mjs") || args.contains("/daemon/main.mjs") || args.contains("/watch.js")
            let matchedLock = (!pluginDir.isEmpty && readNativeDaemonPid(pluginDir: pluginDir) == pid) ||
                              (readNativeDaemonPid(pluginDir: getDefaultNativePluginDir()) == pid)
            if (hasPrismOwner || matchedLock) && hasDaemonEntry { return true }
            if matchedLock && args.contains("sidecar_sdk/register_loader.js") && args.contains("main.mjs") {
                return true
            }
            return false
        }
        return false
    }

    private static let daemonCacheLock = NSLock()
    private static var verifiedDaemonPid: Int32 = 0

    private static func removeStaleDaemonLockIfMatches(pluginDir: String, stalePid: Int32) {
        guard !pluginDir.isEmpty, stalePid > 0 else { return }
        if readNativeDaemonPid(pluginDir: pluginDir) == stalePid {
            let pidPath = (pluginDir as NSString).appendingPathComponent(".daemon.pid")
            try? FileManager.default.removeItem(atPath: pidPath)
        }
    }

    static func isNativeDaemonAlive(pluginDir: String) -> Bool {
        guard let pid = readNativeDaemonPid(pluginDir: pluginDir), pid > 0 else { return false }
        if kill(pid, 0) != 0 {
            daemonCacheLock.lock()
            if verifiedDaemonPid == pid { verifiedDaemonPid = 0 }
            daemonCacheLock.unlock()
            removeStaleDaemonLockIfMatches(pluginDir: pluginDir, stalePid: pid)
            return false
        }
        daemonCacheLock.lock()
        let alreadyVerified = (verifiedDaemonPid == pid)
        daemonCacheLock.unlock()
        if alreadyVerified { return true }

        if isExpectedDaemonProcess(pid: pid, pluginDir: pluginDir) {
            daemonCacheLock.lock()
            verifiedDaemonPid = pid
            daemonCacheLock.unlock()
            return true
        }
        removeStaleDaemonLockIfMatches(pluginDir: pluginDir, stalePid: pid)
        return false
    }

    static func resolveHostGeminiConfigDir(pluginDir: String) -> String? {
        if let envDir = ProcessInfo.processInfo.environment["AG_PRISM_GEMINI_CONFIG_DIR"],
           !envDir.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return URL(fileURLWithPath: envDir.trimmingCharacters(in: .whitespacesAndNewlines)).standardizedFileURL.path
        }
        let defPlugin = URL(fileURLWithPath: getDefaultNativePluginDir()).standardizedFileURL.path
        let resolvedPlugin = pluginDir.isEmpty
            ? defPlugin
            : URL(fileURLWithPath: pluginDir).standardizedFileURL.path
        if resolvedPlugin == defPlugin {
            let home = FileManager.default.homeDirectoryForCurrentUser.path
            return (home as NSString).appendingPathComponent(".gemini/config")
        }
        let parent = (resolvedPlugin as NSString).deletingLastPathComponent
        if (parent as NSString).lastPathComponent.caseInsensitiveCompare("plugins") == .orderedSame {
            return (parent as NSString).deletingLastPathComponent
        }
        return nil
    }

    private static func normalizeHostSystemRootPrefix(_ rawPath: String) -> String {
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

    static func isSymbolicLinkOrUnsafePath(_ path: String) -> Bool {
        guard !path.isEmpty else { return true }
        var st = stat()
        if lstat(path, &st) != 0 { return errno != ENOENT }
        return (st.st_mode & S_IFMT) == S_IFLNK
    }

    static func hasSymbolicLinkInHostConfigChain(_ cfgDir: String) -> Bool {
        let normDir = normalizeHostSystemRootPrefix(cfgDir)
        if normDir.isEmpty { return true }
        let normHome = normalizeHostSystemRootPrefix(FileManager.default.homeDirectoryForCurrentUser.path)
        let defaultGemini = normHome.isEmpty ? "" : (normHome as NSString).appendingPathComponent(".gemini")
        var stopRoot = ""
        if !defaultGemini.isEmpty && (normDir == defaultGemini || normDir.hasPrefix(defaultGemini + "/")) {
            stopRoot = defaultGemini
        } else {
            var scan = normDir
            for _ in 0..<64 {
                if (scan as NSString).lastPathComponent.caseInsensitiveCompare(".gemini") == .orderedSame {
                    stopRoot = scan
                    break
                }
                let up = (scan as NSString).deletingLastPathComponent
                if up.isEmpty || up == scan { break }
                scan = up
            }
        }
        if stopRoot.isEmpty {
            stopRoot = (!normHome.isEmpty && (normDir == normHome || normDir.hasPrefix(normHome + "/"))) ? normHome : "/"
        }
        var cur = normDir
        var reachedStop = false
        for _ in 0..<64 {
            if isSymbolicLinkOrUnsafePath(cur) { return true }
            if cur == stopRoot {
                reachedStop = true
                break
            }
            let parent = (cur as NSString).deletingLastPathComponent
            if parent.isEmpty || parent == cur { break }
            cur = parent
        }
        return !reachedStop
    }

    private static func atomicWriteBytes(_ bytes: [UInt8], toFile path: String, mode: mode_t = 0o600) throws {
        guard !path.isEmpty else {
            throw CdpError(InstallerI18n.tr("Đường dẫn tệp đích bị trống", "Target file path is empty"))
        }
        let parentDir = (path as NSString).deletingLastPathComponent
        if hasSymbolicLinkInHostConfigChain(parentDir) {
            throw CdpError(InstallerI18n.tr(
                "Chuỗi thư mục đích chứa liên kết tượng trưng hoặc không thể xác minh an toàn; từ chối ghi: \(parentDir)",
                "Target directory chain contains a symbolic link or cannot be safely verified; write refused: \(parentDir)"))
        }
        if isSymbolicLinkOrUnsafePath(path) {
            throw CdpError(InstallerI18n.tr(
                "Tệp đích là liên kết tượng trưng hoặc không thể xác minh an toàn; từ chối ghi đè: \(path)",
                "Target file is a symbolic link or cannot be safely verified; overwrite refused: \(path)"))
        }
        let tmpPath = "\(path).tmp.\(getpid()).\(UUID().uuidString)"
        let openFlags: Int32 = O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW
        let fd = open(tmpPath, openFlags, mode)
        if fd < 0 {
            let errCode = errno
            throw CdpError(InstallerI18n.tr(
                "Không thể tạo tệp tạm an toàn \(tmpPath) (errno=\(errCode))",
                "Failed to safely create temporary file \(tmpPath) (errno=\(errCode))"))
        }
        var closed = false
        var committed = false
        defer {
            if !closed {
                _ = close(fd)
            }
            if !committed {
                _ = unlink(tmpPath)
            }
        }
        if !bytes.isEmpty {
            try bytes.withUnsafeBytes { rawBuf in
                guard let baseAddr = rawBuf.baseAddress else { return }
                var totalWritten = 0
                while totalWritten < bytes.count {
                    let remaining = bytes.count - totalWritten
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
        if hasSymbolicLinkInHostConfigChain(parentDir) {
            throw CdpError(InstallerI18n.tr(
                "Chuỗi thư mục đích chứa liên kết tượng trưng hoặc không thể xác minh an toàn; từ chối thay thế: \(parentDir)",
                "Target directory chain contains a symbolic link or cannot be safely verified; replace refused: \(parentDir)"))
        }
        if isSymbolicLinkOrUnsafePath(path) {
            throw CdpError(InstallerI18n.tr(
                "Tệp đích là liên kết tượng trưng hoặc không thể xác minh an toàn; từ chối ghi đè: \(path)",
                "Target file is a symbolic link or cannot be safely verified; overwrite refused: \(path)"))
        }
        if rename(tmpPath, path) != 0 {
            let errCode = errno
            throw CdpError(InstallerI18n.tr(
                "Thay thế nguyên tử tệp đích thất bại \(path) (errno=\(errCode))",
                "Failed to atomically replace target file \(path) (errno=\(errCode))"))
        }
        committed = true
    }

    private static func atomicWriteJsonObject(_ obj: [String: JsonValue], toFile path: String) throws {
        let content = MiniJson.stringify(.object(obj), pretty: true) + "\n"
        try atomicWriteBytes(Array(content.utf8), toFile: path, mode: 0o600)
    }

    static func atomicCopyRegularFile(from srcPath: String, to dstPath: String) throws {
        guard !srcPath.isEmpty, !dstPath.isEmpty else { return }
        let srcDir = (srcPath as NSString).deletingLastPathComponent
        if hasSymbolicLinkInHostConfigChain(srcDir) || isSymbolicLinkOrUnsafePath(srcPath) { return }
        var st = stat()
        guard lstat(srcPath, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG else { return }
        let srcMode = (st.st_mode & 0o666) != 0 ? mode_t(st.st_mode & 0o666) : mode_t(0o600)
        let data = try Data(contentsOf: URL(fileURLWithPath: srcPath))
        try atomicWriteBytes(Array(data), toFile: dstPath, mode: srcMode)
    }

    @discardableResult
    static func syncHostPluginRegistry(pluginDir: String, enable: Bool) -> Bool {
        guard let cfgDir = resolveHostGeminiConfigDir(pluginDir: pluginDir), !cfgDir.isEmpty else {
            return false
        }
        let fm = FileManager.default
        let cfgPath = (cfgDir as NSString).appendingPathComponent("config.json")
        if hasSymbolicLinkInHostConfigChain(cfgDir) || isSymbolicLinkOrUnsafePath(cfgPath) {
            return false
        }
        do {
            if enable {
                try fm.createDirectory(atPath: cfgDir, withIntermediateDirectories: true, attributes: nil)
                if hasSymbolicLinkInHostConfigChain(cfgDir) || isSymbolicLinkOrUnsafePath(cfgPath) {
                    return false
                }
                var rootObj: [String: JsonValue] = [:]
                if fm.fileExists(atPath: cfgPath) {
                    let raw = (try String(contentsOfFile: cfgPath, encoding: .utf8))
                        .replacingOccurrences(of: "\u{FEFF}", with: "")
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    if !raw.isEmpty {
                        rootObj = try MiniJson.parseObject(raw)
                    }
                }
                var pluginsObj = rootObj["plugins"]?.objectValue ?? [:]
                var entryObj = pluginsObj["agy-prism-studio"]?.objectValue ?? [:]
                entryObj["enabled"] = .bool(true)
                pluginsObj["agy-prism-studio"] = .object(entryObj)
                pluginsObj.removeValue(forKey: "obsidian-prism")
                pluginsObj.removeValue(forKey: "antigravity-prism")
                rootObj["plugins"] = .object(pluginsObj)
                if var sidecarsObj = rootObj["sidecars"]?.objectValue {
                    sidecarsObj.removeValue(forKey: "obsidian-prism/daemon")
                    rootObj["sidecars"] = .object(sidecarsObj)
                }
                try atomicWriteJsonObject(rootObj, toFile: cfgPath)
                return true
            }

            if fm.fileExists(atPath: cfgPath) {
                let raw = (try String(contentsOfFile: cfgPath, encoding: .utf8))
                    .replacingOccurrences(of: "\u{FEFF}", with: "")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if !raw.isEmpty, var rootObj = try? MiniJson.parseObject(raw) {
                    var changed = false
                    if var pluginsObj = rootObj["plugins"]?.objectValue {
                        for k in ["agy-prism-studio", "obsidian-prism", "antigravity-prism"] {
                            if pluginsObj.removeValue(forKey: k) != nil { changed = true }
                        }
                        rootObj["plugins"] = .object(pluginsObj)
                    }
                    if var sidecarsObj = rootObj["sidecars"]?.objectValue {
                        for k in ["agy-prism-studio/daemon", "obsidian-prism/daemon"] {
                            if sidecarsObj.removeValue(forKey: k) != nil { changed = true }
                        }
                        rootObj["sidecars"] = .object(sidecarsObj)
                    }
                    if changed {
                        try atomicWriteJsonObject(rootObj, toFile: cfgPath)
                    }
                }
            }
            for cacheName in ["agy-prism-studio-thought-cache.json", "obsidian-prism-thought-cache.json"] {
                let cacheFile = (cfgDir as NSString).appendingPathComponent(cacheName)
                if !isSymbolicLinkOrUnsafePath(cacheFile) && fm.fileExists(atPath: cacheFile) {
                    try? fm.removeItem(atPath: cacheFile)
                }
            }
            return true
        } catch {
            return false
        }
    }

    static func findAntigravityNodeRuntime(preferredApp: String? = nil) -> (executable: String, runAsNode: Bool)? {
        let fm = FileManager.default
        if let envExe = ProcessInfo.processInfo.environment["AG_PRISM_ELECTRON_EXE"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !envExe.isEmpty, fm.isExecutableFile(atPath: envExe) {
            return (envExe, true)
        }
        let home = fm.homeDirectoryForCurrentUser.path
        var appBundles: [String] = []
        if let pref = preferredApp?.trimmingCharacters(in: .whitespacesAndNewlines), !pref.isEmpty {
            appBundles.append(pref)
        }
        appBundles.append("/Applications/Antigravity.app")
        appBundles.append((home as NSString).appendingPathComponent("Applications/Antigravity.app"))

        let relBinaries = [
            "Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper",
            "Contents/Frameworks/Antigravity Helper (Plugin).app/Contents/MacOS/Antigravity Helper (Plugin)",
            "Contents/MacOS/Antigravity",
        ]
        for bundle in appBundles {
            for rel in relBinaries {
                let candidate = (bundle as NSString).appendingPathComponent(rel)
                if fm.isExecutableFile(atPath: candidate) {
                    return (candidate, true)
                }
            }
        }
        return nil
    }

    static func findFallbackNodeExecutable() -> String? {
        let fm = FileManager.default
        let home = fm.homeDirectoryForCurrentUser.path
        var candidates: [String] = []
        if let pathEnv = ProcessInfo.processInfo.environment["PATH"], !pathEnv.isEmpty {
            for seg in pathEnv.split(separator: ":") {
                let dir = String(seg).trimmingCharacters(in: .whitespacesAndNewlines)
                if !dir.isEmpty {
                    candidates.append((dir as NSString).appendingPathComponent("node"))
                }
            }
        }
        candidates.append("/opt/homebrew/bin/node")
        candidates.append("/usr/local/bin/node")
        candidates.append((home as NSString).appendingPathComponent(".volta/bin/node"))
        candidates.append((home as NSString).appendingPathComponent(".local/share/fnm/aliases/default/bin/node"))
        candidates.append((home as NSString).appendingPathComponent("Library/Application Support/fnm/aliases/default/bin/node"))

        for cand in candidates {
            if fm.isExecutableFile(atPath: cand) { return cand }
        }

        let nvmVersions = (home as NSString).appendingPathComponent(".nvm/versions/node")
        if let dirs = try? fm.contentsOfDirectory(atPath: nvmVersions) {
            for ver in dirs.sorted().reversed() {
                let cand = ((nvmVersions as NSString).appendingPathComponent(ver) as NSString)
                    .appendingPathComponent("bin/node")
                if fm.isExecutableFile(atPath: cand) { return cand }
            }
        }
        return nil
    }

    @discardableResult
    // Only pass --port when an explicit user override port (--cdp-port / --port) was supplied;
    // never pass an ephemeral live port discovered from DevToolsActivePort (pins daemon across host restarts).
    static func ensureNativeDaemonRunning(
        pluginDir: String,
        explicitOverridePort: Int? = nil,
        preferredApp: String? = nil,
        log: ((String) -> Void)? = nil
    ) -> Bool {
        if ProcessInfo.processInfo.environment["AG_PRISM_NO_NATIVE_DAEMON"] == "1" {
            return false
        }
        guard !pluginDir.isEmpty else { return false }
        if isNativeDaemonAlive(pluginDir: pluginDir) { return true }

        let daemonEntry = (pluginDir as NSString).appendingPathComponent("sidecars/daemon/main.mjs")
        guard FileManager.default.fileExists(atPath: daemonEntry) else { return false }

        let runtime: (executable: String, runAsNode: Bool)?
        if let electronRt = findAntigravityNodeRuntime(preferredApp: preferredApp) {
            runtime = electronRt
        } else if let nodeBin = findFallbackNodeExecutable() {
            runtime = (nodeBin, false)
        } else {
            runtime = nil
        }
        guard let rt = runtime else { return false }

        var args = ["--max-old-space-size=768", daemonEntry, "--root", pluginDir]
        if let port = explicitOverridePort, port > 0 {
            args.append("--port")
            args.append(String(port))
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: rt.executable)
        proc.arguments = args
        proc.currentDirectoryURL = URL(fileURLWithPath: pluginDir)
        var env = ProcessInfo.processInfo.environment
        if rt.runAsNode {
            env["ELECTRON_RUN_AS_NODE"] = "1"
        } else {
            env.removeValue(forKey: "ELECTRON_RUN_AS_NODE")
        }
        proc.environment = env
        proc.standardInput = FileHandle.nullDevice
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice

        do {
            try proc.run()
            let rtLabel = rt.runAsNode ? "Electron RunAsNode" : "Node.js"
            let deadline = Date().addingTimeInterval(3.0)
            while Date() < deadline {
                if isNativeDaemonAlive(pluginDir: pluginDir) {
                    log?(InstallerI18n.tr(
                        "Đã khởi chạy Sidecar Daemon AGY Prism Studio (\(rtLabel))",
                        "Bootstrapped AGY Prism Studio Sidecar Daemon (\(rtLabel))"))
                    return true
                }
                if !proc.isRunning { break }
                Thread.sleep(forTimeInterval: 0.1)
            }
            return isNativeDaemonAlive(pluginDir: pluginDir)
        } catch {
            return false
        }
    }

    static let cdpOptInFlag = "--remote-debugging-port=0"

    private static func nowEpochMs() -> Int64 {
        return Int64(Date().timeIntervalSince1970 * 1000.0)
    }

    static func parseBsdElapsedSeconds(_ raw: String) -> Int64 {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return 0 }
        var days: Int64 = 0
        var timePart = s
        if let dashIdx = s.firstIndex(of: "-") {
            days = Int64(s[..<dashIdx]) ?? 0
            timePart = String(s[s.index(after: dashIdx)...])
        }
        let parts = timePart.split(separator: ":").compactMap { Int64($0) }
        if parts.count == 3 {
            return days * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2]
        }
        if parts.count == 2 {
            return days * 86400 + parts[0] * 60 + parts[1]
        }
        return Int64(timePart) ?? 0
    }

    static func findBareAntigravityMainProcess() -> BareHostAppInfo? {
        #if DEBUG
        let env = ProcessInfo.processInfo.environment
        if let mockPidStr = env["AG_PRISM_MOCK_BARE_HOST_PID"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           let mockPid = Int32(mockPidStr), mockPid > 0, kill(mockPid, 0) == 0 {
            let forcedUptime = Int64(env["AG_PRISM_MOCK_BARE_HOST_UPTIME_MS"] ?? "") ?? 10000
            let nowMs = nowEpochMs()
            let appPath = env["AG_PRISM_MOCK_BARE_HOST_APP"] ?? "/Applications/Antigravity.app"
            return BareHostAppInfo(pid: mockPid, appPath: appPath, startTimeMs: nowMs - forcedUptime, uptimeMs: forcedUptime)
        }
        #endif

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/ps")
        proc.arguments = ["-ax", "-o", "pid=,etime=,command="]
        do {
            let data = try CdpHelper.readProcessOutput(proc)
            guard let out = String(data: data, encoding: .utf8) else { return nil }
            let nowMs = nowEpochMs()
            var candidate: BareHostAppInfo?
            for rawLine in out.components(separatedBy: CharacterSet.newlines) {
                let line = rawLine.trimmingCharacters(in: .whitespaces)
                if line.isEmpty { continue }
                let cols = line.split(maxSplits: 2, omittingEmptySubsequences: true, whereSeparator: { $0.isWhitespace })
                guard cols.count == 3, let pid = Int32(cols[0]), pid > 0 else { continue }
                let elapsedSec = parseBsdElapsedSeconds(String(cols[1]))
                let cmd = String(cols[2])
                let lowerCmd = cmd.lowercased()
                guard let appRange = lowerCmd.range(of: ".app/contents/macos/antigravity") else { continue }
                let afterSuffix = lowerCmd[appRange.upperBound...]
                if !afterSuffix.isEmpty && afterSuffix.first != " " && afterSuffix.first != "\"" { continue }
                if lowerCmd.contains("--type=") ||
                   lowerCmd.contains("sidecar_sdk") ||
                   lowerCmd.contains("main.mjs") ||
                   lowerCmd.contains("watch.js") {
                    continue
                }
                if lowerCmd.contains("--remote-debugging-port") {
                    return nil
                }
                if candidate == nil {
                    let prefixUpToApp = String(cmd[..<appRange.lowerBound]) + ".app"
                    let appPath = normalizeAntigravityAppPath(prefixUpToApp)
                    let uptimeMs = max(0, elapsedSec * 1000)
                    let startMs = nowMs - uptimeMs
                    candidate = BareHostAppInfo(pid: pid, appPath: appPath, startTimeMs: startMs, uptimeMs: uptimeMs)
                }
            }
            return candidate
        } catch {
            return nil
        }
    }

    static func writeWatcherStateFile(pluginDir: String, pidFile: String, installDir: String) {
        guard !pluginDir.isEmpty, !pidFile.isEmpty else { return }
        let fm = FileManager.default
        guard fm.fileExists(atPath: pluginDir), !isSymbolicLinkOrUnsafePath(pluginDir) else { return }
        let statePath = (pluginDir as NSString).appendingPathComponent(".watcher-state.json")
        guard !isSymbolicLinkOrUnsafePath(statePath) else { return }
        let fullPid = URL(fileURLWithPath: pidFile).standardizedFileURL.path
        let fullInst = installDir.isEmpty
            ? (fullPid as NSString).deletingLastPathComponent
            : URL(fileURLWithPath: installDir).standardizedFileURL.path
        let payload: [String: JsonValue] = ["pidFile": .string(fullPid), "installDir": .string(fullInst)]
        try? atomicWriteJsonObject(payload, toFile: statePath)
    }

    static func watcherHelpText() -> String {
        return InstallerI18n.tr(
            "Watcher nền AGY Prism Studio (agy-prism-studio-watcher)\n" +
            "Cách dùng: agy-prism-studio-watcher [tùy chọn]\n\n" +
            "Tùy chọn:\n" +
            "  --watch               Theo dõi liên tục và nạp vào cửa sổ Antigravity (mặc định)\n" +
            "  --once                Nạp một lần rồi thoát\n" +
            "  --remove              Gỡ giao diện đã nạp và dừng Watcher đang chạy\n" +
            "  --dir <dir>           Chỉ định thư mục Watcher\n" +
            "  --plugin-dir <dir>    Chỉ định thư mục plugin gốc\n" +
            "  --cdp-port <port>     Chỉ định cổng gỡ lỗi CDP\n" +
            "  --no-native-daemon    Không tự động khởi chạy daemon nền cục bộ\n" +
            "  --no-relaunch-prompt  Tắt hộp thoại nhắc mở lại khi khởi chạy thiếu cờ CDP\n" +
            "  --no-auto-relaunch    Tắt tự động mở lại khi phát hiện khởi chạy thiếu cờ CDP\n" +
            "  --lang <vi|en>        Đặt ngôn ngữ giao diện/log (ghi đè AG_PRISM_LANG và hệ thống)\n" +
            "  --out <file>          Ghi kết quả ra tệp chỉ định\n" +
            "  --help, -h            Hiển thị thông báo trợ giúp này\n",
            "AGY Prism Studio Background Watcher (agy-prism-studio-watcher)\n" +
            "Usage: agy-prism-studio-watcher [options]\n\n" +
            "Options:\n" +
            "  --watch               Continuously monitor and inject Antigravity windows (default)\n" +
            "  --once                Inject once and exit\n" +
            "  --remove              Remove injected UI and stop running watcher\n" +
            "  --dir <dir>           Specify watcher directory\n" +
            "  --plugin-dir <dir>    Specify native plugin directory\n" +
            "  --cdp-port <port>     Specify CDP debug port\n" +
            "  --no-native-daemon    Do not auto-start local background daemon\n" +
            "  --no-relaunch-prompt  Disable bare-launch relaunch prompt\n" +
            "  --no-auto-relaunch    Disable automatic bare-launch relaunch\n" +
            "  --lang <vi|en>        Set UI/log language (overrides AG_PRISM_LANG and OS locale)\n" +
            "  --out <file>          Write result to the specified file\n" +
            "  --help, -h            Show this help message\n"
        )
    }

    static func recordPromptedForHost(pid: Int32, startTimeMs: Int64, decision: String, installDir: String, pluginDir: String) {
        guard pid > 0 else { return }
        let hostKey = "\(pid):\(startTimeMs)"
        let obj: [String: JsonValue] = [
            "hostPid": .int(Int64(pid)),
            "hostStartMs": .int(startTimeMs),
            "startTimeMs": .int(startTimeMs),
            "hostKey": .string(hostKey),
            "key": .string(hostKey),
            "decision": .string(decision.isEmpty ? "prompted" : decision),
            "updatedAt": .int(nowEpochMs()),
        ]
        for dir in [pluginDir, installDir] where !dir.isEmpty {
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true, attributes: nil)
            let path = (dir as NSString).appendingPathComponent(".relaunch-prompt-state.json")
            try? atomicWriteJsonObject(obj, toFile: path)
        }
    }

    static func escapeAppleScriptString(_ s: String) -> String {
        return s
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\r", with: "\\r")
            .replacingOccurrences(of: "\n", with: "\\n")
    }

    static func normalizeAntigravityAppPath(_ rawPath: String) -> String {
        let fm = FileManager.default
        let fallbackSystem = "/Applications/Antigravity.app"
        let fallbackUser = (fm.homeDirectoryForCurrentUser.path as NSString).appendingPathComponent("Applications/Antigravity.app")
        let defaultFallback = (!fm.fileExists(atPath: fallbackSystem) && fm.fileExists(atPath: fallbackUser))
            ? fallbackUser
            : fallbackSystem

        let trimmed = rawPath.trimmingCharacters(in: CharacterSet(charactersIn: " \t\r\n\"'"))
        if trimmed.isEmpty {
            return defaultFallback
        }
        let std = URL(fileURLWithPath: trimmed).standardizedFileURL.path
        let clean = (std.count > 1 && std.hasSuffix("/")) ? String(std.dropLast()) : std

        var normalized = clean
        if let innerRange = clean.range(of: ".app/contents/", options: .caseInsensitive) {
            let cutEnd = clean.index(innerRange.lowerBound, offsetBy: 4)
            normalized = String(clean[..<cutEnd])
        } else if let slashRange = clean.range(of: ".app/", options: .caseInsensitive) {
            let cutEnd = clean.index(slashRange.lowerBound, offsetBy: 4)
            normalized = String(clean[..<cutEnd])
        }

        if normalized.lowercased().hasSuffix(".app") {
            if fm.fileExists(atPath: normalized) {
                return normalized
            }
            return defaultFallback
        }
        return defaultFallback
    }

    static func getAntigravitySingletonLockPath() -> String {
        if let overridePath = ProcessInfo.processInfo.environment["AG_PRISM_SINGLETON_LOCK_PATH"]?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !overridePath.isEmpty {
            return URL(fileURLWithPath: overridePath).standardizedFileURL.path
        }
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return (home as NSString).appendingPathComponent("Library/Application Support/Antigravity/SingletonLock")
    }

    static func isSingletonLockHeld(lockPath: String = getAntigravitySingletonLockPath()) -> Bool {
        guard !lockPath.isEmpty else { return false }
        var st = stat()
        if lstat(lockPath, &st) != 0 {
            return false
        }
        if (st.st_mode & S_IFMT) == S_IFLNK {
            if let dest = try? FileManager.default.destinationOfSymbolicLink(atPath: lockPath),
               let dashIdx = dest.lastIndex(of: "-") {
                let pidText = String(dest[dest.index(after: dashIdx)...]).trimmingCharacters(in: .whitespacesAndNewlines)
                if let lockPid = Int32(pidText), lockPid > 0 {
                    return kill(lockPid, 0) == 0
                }
            }
            return true
        }
        return true
    }

    private static func isSidecarOrWatcherCommand(_ lowerCmd: String) -> Bool {
        return ["sidecars/daemon/main.mjs", "/daemon/main.mjs", "sidecar_sdk", "agy-prism-studio", "obsidian-prism", "antigravity-prism", "agy-claude-style", "/watch.js"].contains { lowerCmd.contains($0) }
    }

    static func listRunningAppFamilyPids(appPath: String, mainPid: Int32 = 0) -> [Int32] {
        let normalizedApp = normalizeAntigravityAppPath(appPath)
        let selfPid = getpid()
        let parentPid = getppid()

        var prefixes: [String] = []
        let appVariants = [normalizedApp, normalizeHostSystemRootPrefix(normalizedApp)]
        for variant in appVariants where !variant.isEmpty {
            let lower = variant.lowercased()
            let macosPfx = lower + "/contents/macos/"
            let fwPfx = lower + "/contents/frameworks/"
            if !prefixes.contains(macosPfx) { prefixes.append(macosPfx) }
            if !prefixes.contains(fwPfx) { prefixes.append(fwPfx) }
        }

        var pids = Set<Int32>()
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/ps")
        proc.arguments = ["-ax", "-o", "pid=,command="]
        do {
            let data = try CdpHelper.readProcessOutput(proc)
            if let out = String(data: data, encoding: .utf8) {
                for rawLine in out.components(separatedBy: CharacterSet.newlines) {
                    let line = rawLine.trimmingCharacters(in: .whitespaces)
                    if line.isEmpty { continue }
                    let cols = line.split(maxSplits: 1, omittingEmptySubsequences: true, whereSeparator: { $0.isWhitespace })
                    guard cols.count == 2,
                          let pid = Int32(cols[0]),
                          pid > 0,
                          pid != selfPid,
                          pid != parentPid else { continue }
                    let lowerCmd = String(cols[1]).replacingOccurrences(of: "\\", with: "/").lowercased()
                    if isSidecarOrWatcherCommand(lowerCmd) { continue }
                    if prefixes.contains(where: { lowerCmd.contains($0) }) {
                        pids.insert(pid)
                    }
                }
            }
        } catch {}

        if mainPid > 0 && mainPid != selfPid && mainPid != parentPid && kill(mainPid, 0) == 0 {
            pids.insert(mainPid)
        }
        return pids.sorted()
    }

    static func findRunningAntigravityWithCdp(appPath: String) -> Int32? {
        let normalizedApp = normalizeAntigravityAppPath(appPath)
        let macosPfx = normalizedApp.lowercased() + "/contents/macos/"
        let sysMacosPfx = normalizeHostSystemRootPrefix(normalizedApp).lowercased() + "/contents/macos/"
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/ps")
        proc.arguments = ["-ax", "-o", "pid=,command="]
        do {
            let data = try CdpHelper.readProcessOutput(proc)
            guard let out = String(data: data, encoding: .utf8) else { return nil }
            for rawLine in out.components(separatedBy: CharacterSet.newlines) {
                let line = rawLine.trimmingCharacters(in: .whitespaces)
                if line.isEmpty { continue }
                let cols = line.split(maxSplits: 1, omittingEmptySubsequences: true, whereSeparator: { $0.isWhitespace })
                guard cols.count == 2, let pid = Int32(cols[0]), pid > 0 else { continue }
                let lowerCmd = String(cols[1]).replacingOccurrences(of: "\\", with: "/").lowercased()
                if isSidecarOrWatcherCommand(lowerCmd) || lowerCmd.contains("--type=") { continue }
                let matchesApp = lowerCmd.contains(macosPfx) || (!sysMacosPfx.isEmpty && lowerCmd.contains(sysMacosPfx))
                if matchesApp && lowerCmd.contains("--remote-debugging-port") {
                    return pid
                }
            }
        } catch {}
        return nil
    }

    static func promptUserForCdpRelaunch() -> Bool {
        #if DEBUG
        if let mockDec = ProcessInfo.processInfo.environment["AG_PRISM_MOCK_RELAUNCH_DECISION"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !mockDec.isEmpty {
            return mockDec.caseInsensitiveCompare("yes") == .orderedSame || mockDec == "1"
        }
        #endif
        let laterBtn = InstallerI18n.tr("Để sau", "Later")
        let relaunchBtn = InstallerI18n.tr("Mở lại ngay", "Relaunch Now")
        let dialogTitle = InstallerI18n.tr(
            "AGY Prism Studio · Khôi phục kết nối giao diện",
            "AGY Prism Studio · Restore UI Connection")
        let dialogMessage = InstallerI18n.tr(
            "Antigravity có vẻ vừa cập nhật hoặc khởi chạy chưa có cờ cổng cầu nối CDP cục bộ (--remote-debugging-port=0).\n\nMở lại Antigravity ngay để khôi phục giao diện AGY Prism Studio?",
            "Antigravity appears to have updated or launched without the local optical bridge flag (--remote-debugging-port=0).\n\nRelaunch Antigravity now to restore the AGY Prism Studio interface?")
        let escMsg = escapeAppleScriptString(dialogMessage)
        let escTitle = escapeAppleScriptString(dialogTitle)
        let escLater = escapeAppleScriptString(laterBtn)
        let escRelaunch = escapeAppleScriptString(relaunchBtn)
        let script = "display dialog \"\(escMsg)\" with title \"\(escTitle)\" buttons {\"\(escLater)\", \"\(escRelaunch)\"} default button \"\(escRelaunch)\""
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        proc.arguments = ["-e", script]
        do {
            let data = try CdpHelper.readProcessOutput(proc)
            if proc.terminationStatus != 0 { return false }
            let out = String(data: data, encoding: .utf8) ?? ""
            return out.contains(relaunchBtn)
        } catch {
            return false
        }
    }

    @discardableResult
    static func relaunchAntigravityWithCdp(host: BareHostAppInfo, waitExitMs: Int = 15000, abortIfStillAlive: Bool = false, log: ((String) -> Void)? = nil) -> Bool {
        guard host.pid > 0 else { return false }
        let normalizedAppPath = normalizeAntigravityAppPath(host.appPath)
        let appBaseName = (normalizedAppPath as NSString).lastPathComponent

        var quitSent = requestNativeGracefulQuit(pid: host.pid)
        if !quitSent {
            let quitScript: String
            if normalizedAppPath == "/Applications/Antigravity.app" ||
               appBaseName.caseInsensitiveCompare("Antigravity.app") == .orderedSame {
                quitScript = "tell application \"Antigravity\" to quit"
            } else {
                let escapedPath = escapeAppleScriptString(normalizedAppPath)
                quitScript = "tell application (POSIX file \"\(escapedPath)\" as text) to quit"
            }
            let quitProc = Process()
            quitProc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
            quitProc.arguments = ["-e", quitScript]
            quitProc.standardOutput = FileHandle.nullDevice
            quitProc.standardError = FileHandle.nullDevice
            do {
                try quitProc.run()
                quitProc.waitUntilExit()
                quitSent = (quitProc.terminationStatus == 0)
            } catch {}
        }
        if !quitSent && kill(host.pid, 0) == 0 {
            _ = kill(host.pid, SIGTERM)
        }

        let lockPath = getAntigravitySingletonLockPath()
        let softDeadline = Date().addingTimeInterval(Double(min(10000, max(1500, waitExitMs))) / 1000.0)
        var aliveFamilyPids = listRunningAppFamilyPids(appPath: normalizedAppPath, mainPid: host.pid)
        var lockHeld = isSingletonLockHeld(lockPath: lockPath)
        while Date() < softDeadline {
            if aliveFamilyPids.isEmpty && !lockHeld { break }
            Thread.sleep(forTimeInterval: 0.12)
            aliveFamilyPids = listRunningAppFamilyPids(appPath: normalizedAppPath, mainPid: host.pid)
            lockHeld = isSingletonLockHeld(lockPath: lockPath)
        }

        if !aliveFamilyPids.isEmpty {
            for pid in aliveFamilyPids {
                if pid > 0 && pid != getpid() && pid != getppid() && kill(pid, 0) == 0 {
                    _ = kill(pid, SIGTERM)
                }
            }
            let hardDeadline = Date().addingTimeInterval(4.0)
            while Date() < hardDeadline {
                aliveFamilyPids = listRunningAppFamilyPids(appPath: normalizedAppPath, mainPid: host.pid)
                lockHeld = isSingletonLockHeld(lockPath: lockPath)
                if aliveFamilyPids.isEmpty && !lockHeld { break }
                Thread.sleep(forTimeInterval: 0.1)
            }
        } else if lockHeld {
            let lockDeadline = Date().addingTimeInterval(2.0)
            while Date() < lockDeadline {
                lockHeld = isSingletonLockHeld(lockPath: lockPath)
                if !lockHeld { break }
                Thread.sleep(forTimeInterval: 0.1)
            }
        }

        if !aliveFamilyPids.isEmpty || lockHeld {
            if abortIfStillAlive {
                log?(InstallerI18n.tr(
                    "Hết thời gian chờ Antigravity thoát hoàn toàn (còn lại=\(aliveFamilyPids.count), SingletonLockHeld=\(lockHeld)); hủy tự động mở lại an toàn",
                    "Timed out waiting for Antigravity to exit (remaining=\(aliveFamilyPids.count), SingletonLockHeld=\(lockHeld)); aborting auto-relaunch safely"))
                return false
            }
            log?(InstallerI18n.tr(
                "Hết thời gian chờ Antigravity thoát hoàn toàn (còn lại=\(aliveFamilyPids.count), SingletonLockHeld=\(lockHeld)); vẫn tiếp tục khởi chạy instance mới",
                "Timed out waiting for Antigravity to fully exit (remaining=\(aliveFamilyPids.count), SingletonLockHeld=\(lockHeld)); proceeding with new instance launch"))
        }

        Thread.sleep(forTimeInterval: 0.5)

        let launchStartedAt = Date()
        let openProc = Process()
        openProc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        openProc.arguments = ["-na", normalizedAppPath, "--args", cdpOptInFlag]
        var cleanEnv = ProcessInfo.processInfo.environment
        cleanEnv.removeValue(forKey: "ELECTRON_RUN_AS_NODE")
        openProc.environment = cleanEnv
        openProc.standardOutput = FileHandle.nullDevice
        openProc.standardError = FileHandle.nullDevice
        do {
            try openProc.run()
            openProc.waitUntilExit()
            guard openProc.terminationStatus == 0 else {
                log?(InstallerI18n.tr(
                    "Mở lại \(normalizedAppPath) thất bại (lệnh open thoát với mã \(openProc.terminationStatus))",
                    "Failed to relaunch \(normalizedAppPath) (open exited with code \(openProc.terminationStatus))"))
                return false
            }

            var confirmedPort: Int? = nil
            var confirmedPid: Int32? = nil
            let verifyDeadline = Date().addingTimeInterval(3.0)
            let portFile = getPortFilePath()
            while Date() < verifyDeadline {
                if let p = readPort(overridePort: nil) {
                    let attrs = try? FileManager.default.attributesOfItem(atPath: portFile)
                    let mtime = attrs?[.modificationDate] as? Date
                    let isFresh = (mtime != nil && mtime!.timeIntervalSince(launchStartedAt) >= -0.5)
                    if isFresh || (try? listPages(port: p)) != nil {
                        confirmedPort = p
                        break
                    }
                }
                if let cdpPid = findRunningAntigravityWithCdp(appPath: normalizedAppPath) {
                    confirmedPid = cdpPid
                    break
                }
                Thread.sleep(forTimeInterval: 0.15)
            }

            if let p = confirmedPort {
                log?(InstallerI18n.tr(
                    "Đã mở lại instance mới của \(normalizedAppPath) kèm \(cdpOptInFlag) (DevToolsActivePort=\(p) đã sẵn sàng)",
                    "Relaunched new instance of \(normalizedAppPath) with \(cdpOptInFlag) (DevToolsActivePort=\(p) ready)"))
            } else if let cdpPid = confirmedPid {
                log?(InstallerI18n.tr(
                    "Đã mở lại instance mới của \(normalizedAppPath) kèm \(cdpOptInFlag) (tiến trình mới PID \(cdpPid) đang chạy)",
                    "Relaunched new instance of \(normalizedAppPath) with \(cdpOptInFlag) (new process PID \(cdpPid) alive)"))
            } else {
                log?(InstallerI18n.tr(
                    "Đã gửi lệnh khởi chạy instance mới cho \(normalizedAppPath) kèm \(cdpOptInFlag); đang chờ DevToolsActivePort",
                    "Dispatched new instance launch for \(normalizedAppPath) with \(cdpOptInFlag); waiting for DevToolsActivePort"))
            }
            return true
        } catch {
            log?(InstallerI18n.tr(
                "Lỗi ngoại lệ khi mở lại \(normalizedAppPath): \(error.localizedDescription)",
                "Exception while relaunching \(normalizedAppPath): \(error.localizedDescription)"))
            return false
        }
    }

    static func readRuntimeBundle(baseDir: String, manifest: PluginManifest) throws -> String {
        var partsContent: [String] = []
        partsContent.reserveCapacity(manifest.parts.count)
        for part in manifest.parts {
            let p = (baseDir as NSString).appendingPathComponent(part)
            partsContent.append(try String(contentsOfFile: p, encoding: .utf8))
        }
        return partsContent.joined(separator: "\n")
    }

    private static let ch1UiSliceKeys: [JsonValue] = ["optHost", "optLightAlabaster", "optLightCrystal", "optMotionOff", "optMotionStandard", "optMotionSubtle", "optMotionUltra", "optObsidian", "optWarm", "studioPlaceholder"].map { .string($0) }
    private static let ch1UiSliceVi: [JsonValue] = ["Theo Host", "Warm Alabaster", "Daylight Crystal", "Tắt", "Tiêu chuẩn", "Nhẹ", "Đầy đủ", "Obsidian", "Alabaster Warm", "Mô tả tác vụ hoặc đặt câu hỏi"].map { .string($0) }
    private static let ch1UiSliceEn: [JsonValue] = ["Follow Host", "Warm Alabaster", "Daylight Crystal", "Off", "Standard", "Subtle", "Ultra", "Obsidian", "Alabaster Warm", "How can I help you today?"].map { .string($0) }

    private static func isConfigOffValue(_ cfg: [String: JsonValue]?, _ key: String) -> Bool {
        guard let v = cfg?[key] else { return false }
        if let b = v.boolValue { return !b }
        if let s = v.stringValue { let t = s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(); return t == "off" || t == "false" }
        return false
    }

    private static func buildCh1RuntimeUiSlice(_ cfg: [String: JsonValue], pmAuto: Int) -> JsonValue {
        let rawLang = (cfg["language"]?.stringValue ?? cfg["lang"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let isAuto = rawLang.isEmpty || rawLang == "auto"
        let primary: String
        if isAuto {
            let pref = (Locale.preferredLanguages.first ?? Locale.current.identifier).lowercased()
            primary = (pref == "vi" || pref.hasPrefix("vi-") || pref.hasPrefix("vi_")) ? "vi" : "en"
        } else { primary = (rawLang == "vi" || rawLang.hasPrefix("vi-")) ? "vi" : "en" }
        var vals: [String: JsonValue] = [:]
        if isAuto { vals["vi"] = .array(ch1UiSliceVi); vals["en"] = .array(ch1UiSliceEn) }
        else { vals[primary] = .array(primary == "vi" ? ch1UiSliceVi : ch1UiSliceEn) }
        var slice: [String: JsonValue] = ["active": .string(primary), "keys": .array(ch1UiSliceKeys), "vals": .object(vals)]
        if pmAuto > 0 { slice["pmAuto"] = .int(Int64(pmAuto)) }
        return .object(slice)
    }

    static func buildConfigRefreshExpression(baseDir: String, manifest: PluginManifest) -> String {
        var nextCfg = readConfig(baseDir: baseDir, manifest: manifest)
        let codeHash = (try? readRuntimeBundle(baseDir: baseDir, manifest: manifest)).map { computeHash($0) } ?? ""
        nextCfg["binding"] = .string(manifest.settingBinding)
        if !codeHash.isEmpty { nextCfg["codeHash"] = .string(codeHash) }
        nextCfg["__fromFile"] = .bool(true)
        let pmAuto = resolvePerfModeAutoTag(baseDir: baseDir)
        if pmAuto > 0 { nextCfg["__pmAuto"] = .int(Int64(pmAuto)) }
        nextCfg["__uiSlice"] = buildCh1RuntimeUiSlice(nextCfg, pmAuto: pmAuto)
        let cfgJson = MiniJson.stringify(.object(nextCfg), pretty: false)
        let verJson = MiniJson.stringifyString(manifest.version)
        let hashJson = MiniJson.stringifyString(codeHash)
        var sb = ""
        sb.reserveCapacity(cfgJson.count + 2560)
        sb.append("(() => {\nconst nextCfg=\(cfgJson),w=window,D=document,G=globalThis,api=w.__agPrism||w.__agClaudeStyle;\n" +
            "if(!api||api.version!==\(verJson)||typeof api.refreshConfig!=='function')return{ok:false,refreshed:false};\n" +
            "if(\(hashJson)&&api.codeHash&&api.codeHash!==\(hashJson))return{ok:false,refreshed:false};\n" +
            "const off=(v)=>v==='off'||v===false,T=(f)=>{try{f();}catch{}};\n" +
            "if(nextCfg.__pmAuto)T(()=>(window.__agDomBus || globalThis.__agDomBus)?.resolveAutoBootPerfMode?.(nextCfg, window));\n" +
            "if(api.refreshConfig(nextCfg)===false)return{ok:true,refreshed:true,skippedStale:true,version:api.version};\n" +
            "const liveState=typeof api.getState==='function'?api.getState():null,e=(liveState&&liveState.cfg)||nextCfg,de=D.documentElement;\n" +
            "const qa=(s)=>D.querySelectorAll?.(s)||[],rm=(s)=>qa(s).forEach((n)=>n.remove?.()),ra=(s)=>de&&s.split(',').forEach((a)=>de.removeAttribute?.(a));\n" +
            "const P=(k)=>w['__agPrism'+k],dw=(s,p='')=>s.split(',').forEach((k)=>{T(()=>delete w[p+k]);T(()=>delete G[p+k]);});\n" +
            "T(()=>(off(e?.telemetryModule)?(api.detachTelemetry?.(),P('Telemetry')?.destroy?.(),dw('__agPrismCapsuleSkin,__agCsPulseBridgeInst')):(P('Telemetry')?.sync?.(e),api.syncTelemetry?.())));\n" +
            "T(()=>(off(e?.effortSliderModule)?(P('EffortSlider')?.destroy?.(),dw('__agOrchCrystalPanel,__agPrismModelSync,__agEffortSliderI18n')):P('EffortSlider')?.sync?.(e)));\n" +
            "if(off(e?.contextMenu))T(()=>P('ContextMenu')?.destroy?.());\n" +
            "T(()=>(off(e?.inlineDiffModule)?P('InlineDiff')?.destroy?.():P('InlineDiff')?.sync?.(e)));\n" +
            "T(()=>(e?.omniModule==='off'?P('Omni')?.destroy?.():P('Omni')?.sync?.(e,P('OmniServerMeta')||null)));\n" +
            "if(e?.sidebarStudio!=='on'){T(()=>{P('Sidebar')?.sync?.(e,P('SidebarMeta')||null);P('Sidebar')?.destroy?.();dw('__agPrismSidebar,__agPrismSidebarModals');});T(()=>ra('data-ag-prism-mode,data-ag-prism-chat-kind,data-ag-prism-chat-telemetry,data-ag-cs-space,data-ag-cs-space-palette,data-ag-cs-space-accent'));}\n" +
            "else T(()=>P('Sidebar')?.sync?.(e,P('SidebarMeta')||null));\n" +
            "if(off(e?.mascot)){T(()=>(w.__agPrismMascotHop||G.__agPrismMascotHop)?.dispose?.());T(()=>w.__agDualMascotRig?.dispose?.());T(()=>api.sync?.());T(()=>D.getElementById?.('ag-prism-mascot-hop-style')?.remove?.());T(()=>qa('.ag-cs-crab,.ag-cs-dual-stage,.ag-cs-crab-stage,.ag-cs-mascot-stage,.ag-v2-mascot-stage,.ag-v2-habitat-prop,.ag-prism-mascot-hop-layer').forEach((n)=>{T(()=>n.__agMascotApi?.dispose?.());n.remove?.();}));T(()=>qa('[data-ag-cs-crab-anchor]').forEach((n)=>n.removeAttribute?.('data-ag-cs-crab-anchor')));ra('data-ag-cs-has-crab,data-ag-cs-mascot-drag');dw('__agDualMascotRig,__agPrismMascotArt,__agPrismMascotHop,__agPrismMascotRigCore');}\n" +
            "if(e?.homeLayout&&e.homeLayout!=='studio')T(()=>{api.detachHomeStudio?.();D.getElementById?.('ag-prism-studio-v101-css')?.remove?.();rm('.ag-cs-home-panel-seat,.ag-cs-home-panel');ra('data-ag-prism-scope');dw('__agPrismHomeStudioPanel,__agHomeStudioPanel,__agPrismHomeStorage,__agCsUsageCore');});\n" +
            "if(!(e?.homeLayout!=='off'&&(e?.homeRipple!==!1||e?.homeGlow!==!1))&&!(e?.convRipple&&e.convRipple!=='off')&&(off(e?.ambientIntensity)||e?.ambientIntensity==='0'||e?.ambientIntensity===0))T(()=>{api.detachRippleEngine?.();P('RippleWorker')?.disposeAll?.();rm('.ag-cs-ripple-host,.ag-cs-ripple-layer');dw('PrismRippleEngine,PrismRippleWorker,CsRippleCore,PrismHomeRippleHost','__ag');});\n" +
            "if(off(e?.periodicModelPicker))T(()=>{P('PeriodicStub')?.destroy?.();P('PeriodicPicker')?.destroy?.();ra('data-ag-prism-periodic-picker,data-ag-pp-open,data-ag-pp-holding');rm('#ag-prism-periodic-stub-css,#ag-prism-periodic-picker-css,#ag-prism-periodic-picker-root,.ag-pp-hold-ring,.ag-pp-mini-keycap');dw('PeriodicStub,PeriodicStubFactory,PeriodicPicker,PeriodicPickerFactory,Keyboard3D,PeriodicKeyboard3D,OledScreen,GrainAssets','__agPrism');dw('PendingOpen,FullLoaded,StubHash,AudioFx,ModelCatalog,HostBridge,OrchLiveBadge,MockHost,BentoUi,PbrGrainAssets,OledScreen,Keyboard3D,Keyboard3DMath,Keyboard3DChassis,Keyboard3DTextures,PickerDeck,2dStyle,2dView,2dPicker','__agPeriodic');dw('__prismPickerMode');});\n" +
            "T(()=>P('ProjectPartitions')?.[e?.projectPartitions==='on'||e?.projectPartitions===true?'sync':'destroy']?.(e));\n" +
            "T(()=>P('ContextGuard')?.[e?.contextGuard==='on'||e?.contextGuard===true?'sync':'destroy']?.(e));T(()=>P('ComposerDrafts')?.[e?.composerDrafts==='on'||e?.composerDrafts===true?'sync':'destroy']?.(e));T(()=>(off(e?.hostPerf)?(P('HostPerf')?.destroy?.(),P('HostMediaReclaim')?.destroy?.()):P('HostPerf')?.sync?.(e)));\n" +
            "if(de){de.setAttribute('data-ag-prism-sidebar-studio',e&&e.sidebarStudio==='on'?'on':'off');}\n" +
            "T(()=>{const pm=e&&e.performanceMode,bus=P('DomBus')||w.__agDomBus||G.__agDomBus;if(bus?.applyPerformanceMode)bus.applyPerformanceMode(pm,D,w);else if(de&&pm)de.setAttribute('data-ag-cs-perf-mode',pm==='eco'?'performance':pm==='auto'?'balanced':pm);P('ApplyIgnoreReducedMotion')?.(!!e?.ignoreReducedMotion);});\n" +
            "return{ok:true,refreshed:true,state:liveState};})()")
        return sb
    }

    static let omniRemoveExpression: String =
        "(()=>{const d=document,w=window,g=globalThis,T=(f)=>{try{f();}catch{}};T(()=>w.__agPrismOmni?.destroy?.());T(()=>w.__agPrismOmniBridge?.dispose?.());T(()=>d.getElementById?.('ag-prism-omni-css')?.remove?.());T(()=>d.getElementById?.('ag-prism-artifact-polish-css')?.remove?.());T(()=>d.querySelectorAll?.('[data-ag-artifact-fm-target=\"1\"]')?.forEach?.((e)=>{e.hidden=false;e.removeAttribute?.('data-ag-artifact-fm-target');}));T(()=>d.querySelectorAll?.('[data-ag-artifact-polished]')?.forEach?.((e)=>e.removeAttribute?.('data-ag-artifact-polished')));T(()=>d.querySelectorAll?.('.ag-omni-dock,.ag-omni-menu,.ag-omni-toast,.ag-prism-omni-menu,.ag-prism-omni-pane,[data-ag-prism-omni-owned=\"1\"],[data-ag-prism-artifact-polish=\"1\"],[data-ag-artifact-owned=\"1\"],#ag-prism-aux-portal')?.forEach?.((n)=>n.remove()));for(const k of['__agPrismOmni','__agPrismOmniBridge','__agPrismOmniResolve','__agPrismOmniServerMeta','__agPrismOmniBootCfg','__agPrismOmniDisableAutoBoot','__agPrismOmniArtifactPolish','__agPrismOmniUrlPath','__agPrismOmniAuxOverlay']){T(()=>delete w[k]);T(()=>delete g[k]);}return{ok:true,status:'off'};})()"

    private static func readPluginConcatSource(baseDir: String, dirPrefix: String, names: [String], requiredName: String) -> String {
        guard resolveSafePluginFile(baseDir: baseDir, relPath: dirPrefix + requiredName) != nil else { return "" }
        var parts: [String] = []
        for n in names {
            guard let fp = resolveSafePluginFile(baseDir: baseDir, relPath: dirPrefix + n) else { continue }
            guard let src = try? String(contentsOfFile: fp, encoding: .utf8), !src.isEmpty else { if n == requiredName { return "" }; continue }
            parts.append(src)
        }
        return parts.joined(separator: ";\n")
    }

    static func buildOmniClientExpression(baseDir: String, manifest: PluginManifest) -> String { buildOmniClientExpression(baseDir: baseDir, cfg: readConfig(baseDir: baseDir, manifest: manifest)) }

    static func buildOmniClientExpression(baseDir: String, cfg: [String: JsonValue]?) -> String {
        let config = reconcileConfigAliases(cfg ?? [:])
        if isConfigOffValue(config, "omniModule") { return "" }
        let clientSource = readPluginConcatSource(baseDir: baseDir, dirPrefix: "vendor/omni-viewer/", names: ["omni-url-path.js", "omni-aux-overlay.js", "omni-artifact-polish.js", "omni-client.js"], requiredName: "omni-client.js")
        guard !clientSource.isEmpty else { return "" }
        let cfgJson = MiniJson.stringify(.object(config), pretty: false)
        let hashJson = MiniJson.stringifyString(computeHash(clientSource))
        return "(() => {\nconst h=String((typeof location!=='undefined'&&location&&location.href)||''),t=String((typeof document!=='undefined'&&document&&document.title)||'').trim();\nif(/^(?:untitled|launchpad)$/i.test(t)||/\\/launchpad(?:\\.html)?(?:[?#]|$)/i.test(h)||/^(?:devtools|chrome(?:-extension)?|edge|about|data|blob|plugin|agy-mcp-app|agy-browser-stream|agy-favicon):/i.test(h)||/^https?:\\/\\/(127\\.0\\.0\\.1|localhost|\\[::1\\])(?::\\d+)?\\/(?:viewer|sandbox|stream|api)(?:[/?#]|$)/i.test(h))return{ok:false,skipped:true};\nconst bootCfg=\(cfgJson),nextHash=\(hashJson);\nconst liveCfg=(window.__agPrism&&typeof window.__agPrism.getState==='function'&&window.__agPrism.getState()?.cfg)||bootCfg;\nconst serverMeta = window.__agPrismOmniServerMeta || null,prev=window.__agPrismOmni,reused=Boolean(prev&&prev.codeHash===nextHash&&typeof prev.sync==='function');\nif(!reused){try{prev?.destroy?.();}catch{}\n\(clientSource)\nif(window.__agPrismOmni&&typeof window.__agPrismOmni==='object'){try{window.__agPrismOmni.codeHash=nextHash;}catch{}}}\ntry{window.__agPrismOmni?.sync?.(liveCfg,serverMeta);}catch{}\nif(liveCfg&&liveCfg.omniModule==='off')return{ok:true,status:'disabled'};\nreturn{ok:true,status:reused?'synced':(window.__agPrismOmni?'mounted':'ready')};})()"
    }

    static func resolveSafePluginFile(baseDir: String, relPath: String) -> String? {
        let trimmedBase = baseDir.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedBase.isEmpty, !relPath.isEmpty else { return nil }
        let rootUrl = URL(fileURLWithPath: trimmedBase).resolvingSymlinksInPath().standardizedFileURL
        let rootPrefix = rootUrl.path.hasSuffix("/") ? rootUrl.path : (rootUrl.path + "/")
        let targetUrl = rootUrl.appendingPathComponent(relPath).resolvingSymlinksInPath().standardizedFileURL
        guard targetUrl.path.hasPrefix(rootPrefix) else { return nil }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: targetUrl.path, isDirectory: &isDir), !isDir.boolValue else { return nil }
        return targetUrl.path
    }

    private static let subchannelHostGuardPrefix: String =
        "(() => {\ntry{if(window.self!==window.top)return{ok:false,status:'skipped-subframe'};}catch{return{ok:false,status:'skipped-subframe'};}\n" +
        "const hasDomMarker=()=>{try{const c=document.body?.classList;if(c&&(c.contains('theme-standalone')||c.contains('monaco-workbench')))return true;return Boolean(typeof document.querySelector==='function'&&document.querySelector('.agy-shell,.agy-home,[data-testid=\"aux-pane-split\"],[data-testid=\"conversation-view\"],[data-testid=\"agent-input-box\"],[data-testid=\"model-selector-trigger\"],.monaco-workbench'));}catch{return false;}};\n" +
        "let needDomMarkerOnReady=false,isPlainHttpLocalhost=false;\n" +
        "try{const href=(typeof window!=='undefined'&&window.location&&typeof window.location.href==='string')?window.location.href:'';if(href){const low=href.toLowerCase();\n" +
        "if(/^(?:devtools:\\/\\/|(?:data|chrome(?:-extension)?|edge|blob|plugin|agy-mcp-app|agy-browser-stream|agy-favicon):)/.test(low))return{ok:false,status:'skipped-non-host'};\n" +
        "if(/^(?:vscode-file|app):\\/\\/|^about:/.test(low)&&(/^(?:untitled|launchpad)$/i.test(String(document.title||'').trim())||/\\/launchpad(?:\\.html)?(?:[?#]|$)/i.test(low)))return{ok:false,status:'skipped-non-host'};\n" +
        "if(/^https?:/.test(low)){const m=/^(https?):\\/\\/(127\\.0\\.0\\.1|localhost|\\[::1\\])(?::\\d+)?(\\/[^?#]*)?(?:[?#]|$)/i.exec(href);if(!m||/^\\/(?:viewer|sandbox|stream|api)(?:\\/|$)/i.test(m[3]||'/'))return{ok:false,status:'skipped-non-host'};\n" +
        "if(!hasDomMarker()){isPlainHttpLocalhost=m[1].length<5;const rs=String(document.readyState||'');if(isPlainHttpLocalhost||!/\\bantigravity\\b/i.test(String(document.title||''))){if(rs==='loading')needDomMarkerOnReady=true;else return{ok:false,status:'skipped-non-host'};}}}}}catch{}\n"

    private static let inlineDiffCleanupBody: String =
        "try{(window.__agPrismInlineDiff||globalThis.__agPrismInlineDiff)?.destroy?.();}catch{}" +
        "try{document.getElementById?.('ag-prism-inline-diff-css')?.remove?.();}catch{}" +
        "try{document.querySelectorAll?.('.ag-cs-inline-diff-box,.ag-cs-diff-ctx-menu')?.forEach?.((e)=>e.remove());}catch{}" +
        "try{const b=window.__agPrismAnnotationBasket||globalThis.__agPrismAnnotationBasket;if(b&&typeof b.getOwnerCount==='function'&&b.getOwnerCount()===0){document.getElementById?.('ag-prism-annotation-basket-css')?.remove?.();document.querySelectorAll?.('.ag-ab-dock,.ag-ab-toast')?.forEach?.((e)=>e.remove());delete window.__agPrismAnnotationBasket;delete globalThis.__agPrismAnnotationBasket;delete window.__agPrismAnnotationBasketFactory;delete globalThis.__agPrismAnnotationBasketFactory;}}catch{}" +
        "for(const k of['__agPrismInlineDiff','__agPrismInlineDiffFactory','__agPrismInlineDiffI18n','__agPrismInlineDiffCss','__agPrismInlineDiffSyntax','__agPrismInlineDiffRenderer','__agPrismInlineDiffResolve','__agPrismResolveInlineDiff']){try{delete window[k];delete globalThis[k];}catch{}}"

    static let inlineDiffRemoveExpression: String = "(()=>{" + inlineDiffCleanupBody + "return{ok:true,status:'off'};})()"

    static func buildInlineDiffExpression(baseDir: String, manifest: PluginManifest) -> String { buildInlineDiffExpression(baseDir: baseDir, cfg: readConfig(baseDir: baseDir, manifest: manifest)) }

    static func buildInlineDiffExpression(baseDir: String, cfg: [String: JsonValue]?) -> String {
        let bootCfg = reconcileConfigAliases(cfg ?? [:])
        if isConfigOffValue(bootCfg, "inlineDiffModule") { return "" }
        let clientSource = readPluginConcatSource(baseDir: baseDir, dirPrefix: "vendor/inline-diff/", names: ["inline-diff-ls-bridge.js", "inline-diff-annotations.js", "inline-diff-i18n.js", "inline-diff-styles.js", "inline-diff-syntax.js", "inline-diff-renderer.js", "inline-diff-client.js"], requiredName: "inline-diff-client.js")
        guard !clientSource.isEmpty else { return "" }
        let bootCfgJson = MiniJson.stringify(.object(bootCfg), pretty: false)
        let hashJson = MiniJson.stringifyString(computeHash(clientSource))
        return "\(subchannelHostGuardPrefix)const cleanupInlineDiff=()=>{\(inlineDiffCleanupBody)};\nconst getLiveCfg=()=>{try{const st=window.__agPrism?.getState?.();return st&&st.cfg&&typeof st.cfg==='object'?st.cfg:null;}catch{return null;}};\nconst bootCfg=\(bootCfgJson);\nconst targetHash = \(hashJson);\nconst mountOrReuse=()=>{\nif(needDomMarkerOnReady&&!hasDomMarker()&&(isPlainHttpLocalhost||!/\\bantigravity\\b/i.test(String(document.title||''))))return{ok:false,status:'skipped-non-host'};\nconst effectiveCfg=getLiveCfg()||bootCfg,existing=window.__agPrismInlineDiff||globalThis.__agPrismInlineDiff;\nif(existing&&!existing.getDebugState?.()?.destroyed&&existing.__prismCodeHash===targetHash&&typeof existing.sync==='function'){try{existing.sync(effectiveCfg);}catch{}return{ok:true,reused:true,codeHash:targetHash};}\ncleanupInlineDiff();\n;\(clientSource);\nlet mounted=window.__agPrismInlineDiff||globalThis.__agPrismInlineDiff;const factory=window.__agPrismInlineDiffFactory||globalThis.__agPrismInlineDiffFactory;\nif(!mounted&&typeof factory==='function'){try{mounted=factory({window,document});}catch{}}\nif(mounted&&typeof mounted==='object'){mounted.__prismCodeHash=targetHash;try{window.__agPrismInlineDiff=mounted;globalThis.__agPrismInlineDiff=mounted;}catch{}}\nif(typeof factory==='function'){try{window.__agPrismInlineDiffFactory=factory;globalThis.__agPrismInlineDiffFactory=factory;}catch{}}\ntry{mounted?.sync?.(effectiveCfg);}catch{}return{ok:true,status:'mounted',codeHash:targetHash};};\nif((needDomMarkerOnReady||!document.documentElement)&&typeof document.addEventListener==='function'){document.addEventListener('DOMContentLoaded',()=>{try{mountOrReuse();}catch{}},{once:true});return{ok:true,status:'deferred',codeHash:targetHash};}\nreturn mountOrReuse();})()"
    }

    static func buildInjectExpression(baseDir: String, manifest: PluginManifest) throws -> String {
        let config = readConfig(baseDir: baseDir, manifest: manifest)
        let cssPath = (baseDir as NSString).appendingPathComponent("style.css")
        let css = try String(contentsOfFile: cssPath, encoding: .utf8)
        let bundle = try readRuntimeBundle(baseDir: baseDir, manifest: manifest)
        let codeHash = computeHash(bundle)
        let cssHash = computeHash(css)

        var initCfg = config
        initCfg["binding"] = .string(manifest.settingBinding)
        initCfg["codeHash"] = .string(codeHash)
        initCfg["__fromFile"] = .bool(true)
        let pmAuto = resolvePerfModeAutoTag(baseDir: baseDir)
        if pmAuto > 0 { initCfg["__pmAuto"] = .int(Int64(pmAuto)) }
        initCfg["__uiSlice"] = buildCh1RuntimeUiSlice(initCfg, pmAuto: pmAuto)

        let styleIdJson = MiniJson.stringifyString(manifest.styleId)
        let verJson = MiniJson.stringifyString(manifest.version)
        let cssHashJson = MiniJson.stringifyString(cssHash)
        let codeHashJson = MiniJson.stringifyString(codeHash)
        var sb = ""
        sb.reserveCapacity(css.count + bundle.count + 6144)
        sb.append("(() => {\nconst W=window,D=document,G=globalThis,css=")
        sb.append(MiniJson.stringifyString(css))
        sb.append(",I=\(styleIdJson),V=\(verJson),KH=\(cssHashJson),L='ag-claude-style-css',U='Sidecar daemon offline';\n" +
        "const f=(v)=>typeof v==='function',S=(v)=>typeof v==='string',O=(v)=>!!(v&&typeof v==='object'),T=(x)=>{try{return x();}catch{}};\n" +
        "const p=(s)=>s.split(','),j=(s,h)=>p(s).map(h),g=(i)=>D.getElementById?.(i),Q=(s)=>D.querySelectorAll?.(s)||[],q=(s)=>T(()=>D.querySelector(s)),M=()=>W.__agPrismCssMgr;\n" +
        "const mig=()=>T(()=>{if(typeof localStorage==='undefined'||!localStorage)return;const a=localStorage.getItem('ag-claude-style:config'),b=localStorage.getItem('agClaudeStyle.settings.v3'),c=localStorage.getItem('ag-prism:config');if(!c&&(a||b))localStorage.setItem('ag-prism:config',a||b);if(!b&&(c||a))localStorage.setItem('agClaudeStyle.settings.v3',c||a);});\n" +
        "const clr=()=>{T(()=>g(L)?.remove());T(()=>{const o=W.__agClaudeStyle;if(o&&(!W.__agPrism||Number(o.version)<=2)){f(o.destroy)&&o.destroy();delete W.__agClaudeStyle;}});};\n" +
        "const stripForeignMount = () => {\n" +
        "T(()=>W.__agPrismRippleWorker?.disposeAll?.());T(()=>window.__agPrismTelemetry?.destroy?.());T(()=>window.__agPrismEffortSlider?.destroy?.());T(()=>window.__agPrismThought?.destroy?.());T(()=>window.__agPrismOmni?.destroy?.());T(()=>window.__agPrismContextMenu?.destroy?.());j('__agPrismInlineDiff,__agPrismHostI18n,__agPrismSwarmI18n,__agPrismPeriodicStub,__agPrismPeriodicPicker,__agPrismProjectPartitions,__agPrismContextGuard,__agPrismComposerDrafts,__agPrismHostPerf,__agPrismHostMediaReclaim,__agPrismCssMgr',(k)=>T(()=>W[k]?.destroy?.()));T(()=>window.__agPrism?.destroy?.());T(()=>{const de=D.documentElement;j('data-ag-prism,data-ag-prism-host-i18n,data-ag-prism-swarm-i18n,data-ag-prism-thought-view,data-ag-prism-periodic-picker,data-ag-pp-open,data-ag-cs-model-menu',(a)=>de?.removeAttribute?.(a));j('data-ag-cs-aux-dual,data-ag-cs-model-overlay',(a)=>Q('['+a+']').forEach((n)=>n.removeAttribute(a)));Q('[data-testid=\"prism-thought-ai-config\"],[data-testid=\"prism-thought-general-config\"],.ag-cs-ctx-menu,.ag-cs-ctx-toast,.ag-cs-inline-diff-box,.ag-cs-diff-ctx-menu,.ag-pp-hold-ring,.ag-pp-mini-keycap').forEach((n)=>n.remove());});j('__agPrismRepoBridge,__agPrismUsageBridge,__agPrismOmniBridge',(k)=>T(()=>W[k]?.dispose?.()));[I,L,...p('ag-prism-settings-v101-css,ag-prism-studio-v101-css,ag-prism-omni-css,ag-prism-inline-diff-css,ag-prism-periodic-stub-css,ag-prism-periodic-picker-css')].map((id)=>T(()=>g(id)?.remove()));j('__agPrismCssMgr,__agPrismPeriodicStub,__agPrismPeriodicStubFactory,__agPeriodicPendingOpen,__agPeriodicFullLoaded,__agPeriodicStubHash,__agPrismHostI18n,__agPrismSwarmI18n,__agPrismSwarmI18nFactory,__agPrismThought,__agPrismToolStepVerbs,__agPrismThoughtSettingsUi,__agPrismInlineDiff,__agPrismInlineDiffFactory,__agPrismInlineDiffResolve,__agPrismResolveInlineDiff,__agPrismContextMenu,__agClaudeStyle',(k)=>{T(()=>delete W[k]);T(()=>delete G[k]);});j(',Factory,Ui,Host',(x)=>{const k='__agPrismProjectPartitions'+x;T(()=>delete W[k]);T(()=>delete G[k]);});T(()=>{delete window.__agPrismOmni;delete globalThis.__agPrismOmni;delete window.__agPrism;delete globalThis.__agPrism;});\n")
        sb.append("    };\n")
        sb.append(
        "const eCss=()=>{const v=M();if(v&&v.cssHash===KH&&!v._disposed)return v;T(()=>v?.destroy?.());const C=W.CSSStyleSheet||(f(G.CSSStyleSheet)?G.CSSStyleSheet:null),BA='data-ag-cs-adopted',u=()=>f(D.adoptedStyleSheets?.[Symbol.iterator]),canA=()=>!!T(()=>C&&f(C.prototype?.replaceSync)&&u()),ls=()=>Array.from(D.adoptedStyleSheets);let sh=null;const det=()=>{sh&&u()&&T(()=>{D.adoptedStyleSheets=ls().filter((s)=>s!==sh);});},put=(t,ad)=>{const r=D.head||D.documentElement;if(!r)return;let style=g(I);if(!style){style=D.createElement('style');style.id=I;}const sa=(x,y)=>{style.getAttribute?.(x)!==y&&style.setAttribute?.(x,y);};if(ad){style.textContent&&(style.textContent='');sa(BA,'1');}else{style.hasAttribute?.(BA)&&style.removeAttribute?.(BA);if(style.textContent!==t){style.textContent=t;style.removeAttribute?.('data-ag-cs-flat');}}sa('data-ag-cs-css-hash',KH);sa('data-ag-cs-flat',KH+':'+(ad?0:t.length));(style.parentNode!==r||(!ad&&r.lastElementChild!==style))&&r.appendChild(style);},m={cssHash:KH,singlePack:!0,_disposed:!1,sync(){if(m._disposed)return m;const ad=canA();m.mode=ad?'adopted':'style';m.activeKeys=['all'];m.activeBytes=css.length;if(ad){if(!sh){sh=new C();sh.replaceSync(css);}const xs=ls();xs.includes(sh)||(D.adoptedStyleSheets=xs.concat(sh));put('',!0);}else{det();put(css,!1);}return m;},destroy(o){if(m._disposed)return;m._disposed=!0;det();sh=null;m.activeKeys=[];m.activeBytes=0;T(()=>{const s=g(I);s&&(o?.keepStyleNode?(s.textContent=''):s.remove?.());});}};return(W.__agPrismCssMgr=G.__agPrismCssMgr=m);};\n" +
        "const applyStyle=()=>{(D.head||D.documentElement)&&(clr(),eCss().sync(),T(()=>{M()?.mode!=='adopted'&&W.__agPrism?.flattenCss?.();}));};\n" +
        "const hCss=(a)=>{if(!a||a.__agCssMgrHooked)return;a.__agCssMgrHooked=!0;const o=M(),d=f(a.destroy)&&a.destroy.bind(a);if(d)a.destroy=(...x)=>{T(()=>{const m=M();m&&!m._hold&&(!o||m===o)&&m.destroy?.();});return d(...x);};};\n" +
        "const F=(x)=>({ok:!1,...x}),PR=(v)=>Promise.resolve(v),ZD=F({disposed:!0}),YE=(e)=>F({error:e});\n" +
        "const R=(k,n,t,e=YE,z=ZD)=>{const d=new Map();let i=0;const s=(m,w,x,b)=>new Promise((r)=>{if(!b&&d.size>=n)return r(e('busy',1));const c=++i,v=x?{r,t:null,...x}:{r,t:null};v.a=(u=w)=>{clearTimeout(v.t);v.t=setTimeout(()=>{d.delete(c);r(t());},u);};v.a();d.set(c,v);try{W[k](JSON.stringify(m(c)));}catch(u){clearTimeout(v.t);d.delete(c);r(e(String(u?.message||u),0));}}),resolve=(c,r)=>{const v=d.get(c);if(v){clearTimeout(v.t);d.delete(c);v.r(r);}},dispose=()=>{for(const v of d.values()){clearTimeout(v.t);v.r(z);}d.clear();};return{d,s,resolve,b:{__prismBridgeReady:!0,resolve,dispose}};};\n" +
        "const eBr=()=>{const wb=(x,b,r)=>{W['__agPrism'+x+'Bridge']=b;W['__agPrism'+x+'Resolve']=r;};" +
        "T(()=>{if(W.__agPrismRepoBridge?.__prismBridgeReady)return;const k='__agPrismRepoCall',t='status',c=R(k,8,()=>F({timeout:!0,noRemote:!0,hasRemote:!1})),n=(v)=>{const o=S(v)?{action:v}:O(v)?{...v}:{action:t},a=o.action||t;return f(W[k])?c.s((i)=>({id:i,action:a,input:o}),a==='archive-and-restart'||a==='restore-archive'?30000:16000).then((r)=>(r&&!r.action?{...r,action:a}:r)):PR(F({offline:!0,action:a,isGitRepo:!1,noRemote:!0,hasRemote:!1,branch:'local',commit:V,shortHash:V,remoteUrl:'',hasUpdates:!1,upToDate:!0,updated:!1,message:U}));},l=()=>n({action:'pull'});Object.assign(n,c.b,{call:n,request:n,status:()=>n({action:t}),pull:l,sync:l});wb('Repo',n,c.resolve);});" +
        "T(()=>{const u=W.__agPrismUsageBridge;if(u?.__prismBridgeReady&&f(u.listSummaries))return;T(()=>u?.dispose?.());const k='__agPrismUsageCall',z=(x)=>F({records:[],summaries:[],...x}),c=R(k,12,()=>z({timeout:!0}),(e,b)=>z(b?{busy:!0}:{error:e}),z({disposed:!0})),r=(o,d=18000)=>(f(W[k])?c.s((i)=>({id:i,...o}),d):PR(z({offline:!0}))),y=Array.isArray,b={...c.b,isOnline:()=>f(W[k]),fetchBatch:(o,d=18000)=>{const qo=O(o)&&!y(o),a=qo?o.items:o;return r({action:(qo&&o.action)||'fetch-batch',items:y(a)?a:[],...(qo?{includeSummaries:!!o.includeSummaries}:{})},d);},listSummaries:(d=12000)=>r({action:'list-summaries',items:[],includeSummaries:!0},d)};wb('Usage',b,c.resolve);});};\n" +
        "const hasDom=()=>Boolean(T(()=>{const c=D.body?.classList;return(c&&(c.contains('theme-standalone')||c.contains('monaco-workbench')))||q('.agy-shell,.agy-home,[data-testid=\"aux-pane-split\"],[data-testid=\"conversation-view\"],[data-testid=\"agent-input-box\"],[data-testid=\"model-selector-trigger\"],.monaco-workbench');}));\n" +
        "const checkHostIdentity=()=>T(()=>{const a=S(W.location?.href)?W.location.href:'';if(!a)return'ok';const l=a.toLowerCase(),t=String(D.title||''),x='reject',k='ok';if(/^(?:devtools:\\/\\/|(?:data|chrome(?:-extension)?|edge|blob|plugin|agy-mcp-app|agy-browser-stream|agy-favicon):)/.test(l))return x;const bare=/^(?:untitled|launchpad)$/i.test(t.trim())||/(?:^|\\/)launchpad(?:\\.html)?(?:[?#]|$)/.test(l);if(/^(?:vscode-file|app):\\/\\/|^about:/.test(l))return bare?x:k;if(bare)return x;const z=/^(https?):\\/\\/(127\\.0\\.0\\.1|localhost|\\[::1\\])(?::\\d+)?(\\/[^?#]*)?(?:[?#]|$)/.exec(l);if(!z)return /^https?:/.test(l)?x:k;if(/^\\/(?:viewer|sandbox|stream|api)(?:\\/|$)/.test(z[3]||'/'))return x;if(hasDom())return k;const y=String(D.readyState||'');return z[1].length<5?(y==='loading'?'defer':x):(/\\bantigravity\\b/i.test(t)||y!=='complete'?k:x);})||'ok';\n" +
        "let status='ok',mounted=!1;\n" +
        "const mount=()=>{if(mounted||!D.documentElement)return;const hv=checkHostIdentity();if(hv==='reject'){status='skipped-non-host';stripForeignMount();return;}if(hv==='defer'){status='deferred';D.addEventListener('DOMContentLoaded',mount,{once:!0});return;}mounted=!0;status='ok';String(D.readyState||'')!=='complete'&&W.addEventListener?.('load',()=>{checkHostIdentity()==='reject'&&stripForeignMount();},{once:!0});try{clr();eBr();if(D.head)applyStyle();else D.addEventListener('DOMContentLoaded',applyStyle,{once:!0});\nconst bootCfg=")
        sb.append(MiniJson.stringify(.object(initCfg), pretty: false))
        sb.append(";\nconst existingPrism=W.__agPrism||W.__agClaudeStyle,autoPm=()=>{try{(window.__agDomBus || globalThis.__agDomBus)?.resolveAutoBootPerfMode?.(bootCfg, window);}catch{}};\n" +
        "const bundleUnchanged = Boolean(existingPrism && existingPrism.version === V && existingPrism.codeHash === bootCfg.codeHash && typeof existingPrism.refreshConfig === 'function');\n" +
        "if (bundleUnchanged) { autoPm(); existingPrism.refreshConfig(bootCfg); } else {const cm=M();if(cm)cm._hold=1;try{T(()=>W.__agPrismRippleWorker?.disposeAll?.());try{existingPrism?.destroy?.();}catch{}j('__agPrismTelemetry,__agPrismEffortSlider,__agPrismThought,__agPrismHostI18n,__agPrismOmni,__agPrismContextMenu',(k)=>T(()=>W[k]?.destroy?.()));T(()=>Q('[data-ag-prism-fallback=\"1\"]').forEach((n)=>n.remove()));\n")
        sb.append(bundle)
        sb.append("\nautoPm();if(typeof globalThis.__agCsUiMain==='function'){globalThis.__agCsUiMain(bootCfg);}}finally{if(cm)cm._hold=0;}const ci=M();(ci?._disposed||(D.head&&!ci))&&applyStyle();}\n" +
        "mig();let z=W.__agPrism;z?(W.__agClaudeStyle=z):W.__agClaudeStyle&&(z=W.__agPrism=W.__agClaudeStyle);hCss(z);const liveState=z&&f(z.getState)?z.getState():null,effectiveCfg=(liveState&&liveState.cfg)||bootCfg;T(()=>M()?.sync?.());T(()=>W.__agPrismTelemetry?.sync?.(effectiveCfg));T(()=>W.__agPrismEffortSlider?.sync?.(effectiveCfg));T(()=>(effectiveCfg.omniModule==='off'?W.__agPrismOmni?.destroy?.():W.__agPrismOmni?.sync?.(effectiveCfg,W.__agPrismOmniServerMeta||null)));const de=D.documentElement;if(de){de.hasAttribute('data-ag-prism')||de.setAttribute('data-ag-prism',V);de.removeAttribute('data-ag-prism-thought-view');de.removeAttribute('data-ag-prism-host-i18n');}}catch(e){status='error: '+(e&&e.message?e.message:String(e));T(()=>console.error('[agy-prism-studio] init error:',e));}};\n" +
        "if(D.documentElement)mount();else{status='deferred';const onR=()=>{if(D.documentElement){D.removeEventListener('readystatechange',onR);D.removeEventListener('DOMContentLoaded',onR);mount();}};D.addEventListener('readystatechange',onR);D.addEventListener('DOMContentLoaded',onR);}\n" +
        "const api=W.__agPrism||W.__agClaudeStyle,st=api&&f(api.getState)?api.getState():null;return{version:V,status,codeHash:api?.codeHash||\(codeHashJson),state:st};})()")
        return sb
    }

    static func shortTitle(_ page: CdpPageInfo) -> String {
        let t = !page.title.isEmpty ? page.title : page.url
        if t.count > 60 {
            return String(t.prefix(57)) + "..."
        }
        return t
    }
}
