import Foundation
import Observation
import WebKit
#if KARROT_TOR
import CFNetwork
import CTor
import Network
#endif

/// Tor. Everything a page loads goes through it while "Hide my IP" is on. If Tor is not
/// connected, pages simply do not load: nothing ever falls back to a normal connection.
///
/// Tor counts as connected only when a real request, sent through it, comes back from the
/// Tor Project's checking page and says it arrived through Tor. What Tor reports about its
/// own progress is shown, but it is not what decides.
@MainActor
@Observable
final class TorService {
    enum State: Equatable {
        case off
        case starting(progress: Int, note: String)
        case ready
        case failed(String)
        /// This build of the app was made without Tor.
        case unavailable
    }

    private(set) var state: State = .off
    /// What has happened so far, in plain words, for working out why Tor will not connect.
    private(set) var details: [String] = []
    /// The local address Tor listens on. Only this app can reach it.
    static let socksPort: UInt16 = 39050
    @ObservationIgnored var onReady: (() -> Void)?

    static let isBuiltIn: Bool = {
        #if KARROT_TOR
        return true
        #else
        return false
        #endif
    }()

    private static let clock: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        return formatter
    }()

    func note(_ text: String) {
        details.append("\(TorService.clock.string(from: Date()))  \(text)")
        if details.count > 80 { details.removeFirst(details.count - 80) }
    }

    private func became(_ next: State) {
        guard state != next else { return }
        state = next
        if next == .ready { onReady?() }
    }

    /// Everything that is known about how Tor is getting on, to copy and send for help.
    var report: String {
        var lines = ["Karrot Tor report", "State: \(state)"]
        lines += details
        let tail = logTail()
        if !tail.isEmpty { lines += ["", "Tor's own log:", tail] }
        return lines.joined(separator: "\n")
    }

    #if KARROT_TOR
    private var thread: TorThread?
    private var controller: TorController?
    private var configuration: TorConfiguration?
    private var observers: [Any] = []
    private var connecting = false
    private var verifying = false
    private var startedAt = Date()
    private var logPath: String { NSTemporaryDirectory() + "tor.log" }

    /// Starts Tor, once. It is left running afterwards: Tor cannot be restarted inside the
    /// same app, and it uses almost nothing while idle.
    func start() {
        if thread != nil {
            if case .failed = state { retry() }
            return
        }
        startedAt = Date()
        became(.starting(progress: 0, note: "Starting Tor"))
        note("Starting Tor")

        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("tor", isDirectory: true)
        try? FileManager.default.createDirectory(at: support, withIntermediateDirectories: true,
                                                 attributes: [.posixPermissions: 0o700])
        try? FileManager.default.removeItem(atPath: logPath)
        let conf = TorConfiguration()
        conf.ignoreMissingTorrc = true
        conf.cookieAuthentication = true
        conf.autoControlPort = true
        conf.avoidDiskWrites = true
        conf.clientOnly = true
        conf.dataDirectory = support
        conf.socksPort = UInt(TorService.socksPort)
        conf.options.addEntries(from: ["Log": "notice file \(logPath)", "SafeLogging": "1"])
        configuration = conf

        let thread = TorThread(configuration: conf)
        self.thread = thread
        thread.start()
        note("Tor is running inside the app, listening on port \(TorService.socksPort)")
        connectToControl()
        verify()
    }

    /// Asks Tor how far it has got, so a progress bar can move. It does not decide anything.
    private func connectToControl() {
        guard !connecting, let conf = configuration else { return }
        connecting = true
        Task { @MainActor [self] in
            defer { connecting = false }
            // Tor writes where its control port is a moment after it starts.
            var file: URL?
            for _ in 0..<30 {
                try? await Task.sleep(nanoseconds: 300_000_000)
                if let candidate = conf.controlPortFile, FileManager.default.fileExists(atPath: candidate.path) {
                    file = candidate
                    break
                }
            }
            guard let file else { note("Tor did not write its control port file"); return }
            let controller = TorController(controlPortFile: file)
            do { try controller.connect() } catch { note("Control connection failed: \(error.localizedDescription)"); return }
            note("Connected to Tor's control port")
            var cookie: Data?
            for _ in 0..<10 {
                cookie = conf.cookie
                if cookie != nil { break }
                try? await Task.sleep(nanoseconds: 300_000_000)
            }
            guard let cookie else { note("Tor's sign-in key was not found"); return }
            self.controller = controller
            controller.authenticate(with: cookie) { [weak self] success, error in
                Task { @MainActor in
                    guard let self else { return }
                    if success {
                        self.note("Signed in to Tor")
                        self.watch(controller)
                    } else {
                        self.note("Could not sign in to Tor: \(error?.localizedDescription ?? "no reason given")")
                    }
                }
            }
        }
    }

    private func watch(_ controller: TorController) {
        let progress = controller.addObserver(forStatusEvents: { [weak self] (type, _, action, arguments) -> Bool in
            guard type == "STATUS_CLIENT", action == "BOOTSTRAP" else { return false }
            let percent = Int(arguments?["PROGRESS"] ?? "0") ?? 0
            let summary = arguments?["SUMMARY"] ?? "Connecting to Tor"
            Task { @MainActor in
                guard let self else { return }
                self.note("Tor says \(percent)%: \(summary)")
                if self.state != .ready { self.became(.starting(progress: min(percent, 99), note: summary)) }
            }
            return true
        })
        observers = [progress as Any]
    }

    /// Sends a real request through Tor, to the Tor Project's checking page. It is
    /// repeated until it comes back saying the request came through Tor.
    private func verify() {
        guard !verifying else { return }
        verifying = true
        Task { @MainActor [self] in
            defer { verifying = false }
            var attempt = 0
            while state != .ready {
                attempt += 1
                let result = await TorService.askThroughTor()
                if case .success(let address) = result {
                    note("Confirmed: a request went out through Tor (exit address \(address))")
                    became(.ready)
                    return
                }
                if case .failure(let error) = result, attempt % 3 == 1 { note("Not through Tor yet: \(error.reason)") }
                if Date().timeIntervalSince(startedAt) > 180 {
                    became(.failed("Tor started, but a request could not be sent through it after three minutes. Tap Show details, then Copy, and send it to get this fixed."))
                    return
                }
                if case .starting(let progress, let words) = state {
                    became(.starting(progress: progress, note: attempt < 3 ? words : "Waiting for a Tor circuit (\(Int(Date().timeIntervalSince(startedAt))) s)"))
                }
                try? await Task.sleep(nanoseconds: 3_000_000_000)
            }
        }
    }

    struct CheckFailure: Error { let reason: String }

    nonisolated static func askThroughTor() async -> Result<String, CheckFailure> {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.connectionProxyDictionary = [
            kCFStreamPropertySOCKSProxyHost as String: "127.0.0.1",
            kCFStreamPropertySOCKSProxyPort as String: Int(socksPort),
            kCFStreamPropertySOCKSVersion as String: kCFStreamSocketSOCKSVersion5,
        ]
        configuration.timeoutIntervalForRequest = 25
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        let session = URLSession(configuration: configuration)
        guard let url = URL(string: "https://check.torproject.org/api/ip") else { return .failure(CheckFailure(reason: "bad address")) }
        do {
            let (data, _) = try await session.data(from: url)
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return .failure(CheckFailure(reason: "the checking page gave an unexpected answer"))
            }
            if (json["IsTor"] as? Bool) == true { return .success(json["IP"] as? String ?? "unknown") }
            return .failure(CheckFailure(reason: "the checking page says the request did not come through Tor"))
        } catch {
            return .failure(CheckFailure(reason: String(error.localizedDescription.prefix(120))))
        }
    }

    /// Tor can stop while the app is in the background. When you come back, it is checked again.
    func recheck() {
        guard state == .ready else { return }
        Task { @MainActor [self] in
            if case .failure(let error) = await TorService.askThroughTor() {
                note("Tor stopped answering: \(error.reason)")
                startedAt = Date()
                became(.starting(progress: 0, note: "Reconnecting to Tor"))
                verify()
            }
        }
    }

    func logTail() -> String {
        guard let text = try? String(contentsOfFile: logPath, encoding: .utf8) else { return "" }
        return text.split(separator: "\n").suffix(14).joined(separator: "\n")
    }

    /// A place for web pages to keep their data that sends everything through Tor.
    static func makeStore() -> WKWebsiteDataStore {
        let store = WKWebsiteDataStore.nonPersistent()
        let endpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: socksPort)!)
        var proxy = ProxyConfiguration(socksv5Proxy: endpoint)
        // If Tor is not there, loads fail. They are never sent without it.
        proxy.allowFailover = false
        store.proxyConfigurations = [proxy]
        return store
    }

    func retry() {
        if thread == nil {
            start()
            return
        }
        startedAt = Date()
        note("Trying again")
        became(.starting(progress: 0, note: "Trying again"))
        connectToControl()
        verify()
    }
    #else
    func start() {
        became(.unavailable)
    }

    func recheck() {}

    func logTail() -> String { "" }

    func retry() {
        became(.unavailable)
    }
    #endif
}
