import Foundation
import Observation
import WebKit
#if KARROT_TOR
import CTor
import Network
#endif

/// Tor. Everything a page loads goes through it while "Hide my IP" is on. If Tor is not
/// connected, pages simply do not load: nothing ever falls back to a normal connection.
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

    private func became(_ next: State) {
        guard state != next else { return }
        state = next
        if next == .ready { onReady?() }
    }

    #if KARROT_TOR
    private var thread: TorThread?
    private var controller: TorController?
    private var observers: [Any] = []
    private var starting = false

    /// Starts Tor, once. It is left running afterwards: Tor cannot be restarted inside the
    /// same app, and it uses almost nothing while idle.
    func start() {
        if state == .ready || starting { return }
        starting = true
        became(.starting(progress: 0, note: "Starting Tor"))

        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("tor", isDirectory: true)
        try? FileManager.default.createDirectory(at: support, withIntermediateDirectories: true,
                                                 attributes: [.posixPermissions: 0o700])
        let conf = TorConfiguration()
        conf.ignoreMissingTorrc = true
        conf.cookieAuthentication = true
        conf.autoControlPort = true
        conf.avoidDiskWrites = true
        conf.clientOnly = true
        conf.dataDirectory = support
        conf.socksPort = UInt(TorService.socksPort)
        conf.options.addEntries(from: ["Log": "err file /dev/null", "SafeLogging": "1"])

        let thread = TorThread(configuration: conf)
        self.thread = thread
        thread.start()

        Task { @MainActor [self] in
            // Tor writes where its control port is a moment after it starts.
            var file: URL?
            for _ in 0..<30 {
                try? await Task.sleep(nanoseconds: 300_000_000)
                if let candidate = conf.controlPortFile, FileManager.default.fileExists(atPath: candidate.path) {
                    file = candidate
                    break
                }
            }
            guard let file else { fail("Tor did not start."); return }
            let controller = TorController(controlPortFile: file)
            do { try controller.connect() } catch { fail("Could not reach Tor: \(error.localizedDescription)"); return }
            guard let cookie = conf.cookie else { fail("Tor did not give its sign-in key."); return }
            self.controller = controller
            controller.authenticate(with: cookie) { [weak self] success, error in
                Task { @MainActor in
                    guard let self else { return }
                    if success { self.watch(controller) } else { self.fail("Could not sign in to Tor.") }
                }
            }
        }
    }

    private func watch(_ controller: TorController) {
        let progress = controller.addObserver(forStatusEvents: { [weak self] (type, _, action, arguments) -> Bool in
            guard type == "STATUS_CLIENT", action == "BOOTSTRAP" else { return false }
            let percent = Int(arguments?["PROGRESS"] ?? "0") ?? 0
            let note = arguments?["SUMMARY"] ?? "Connecting to Tor"
            Task { @MainActor in
                guard let self else { return }
                if percent >= 100 { self.became(.ready) } else { self.became(.starting(progress: percent, note: note)) }
            }
            return true
        })
        let circuits = controller.addObserver(forCircuitEstablished: { [weak self] established in
            if established { Task { @MainActor in self?.became(.ready) } }
        })
        observers = [progress as Any, circuits as Any]
    }

    private func fail(_ message: String) {
        starting = false
        became(.failed(message))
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
    #else
    func start() {
        became(.unavailable)
    }
    #endif

    func retry() {
        #if KARROT_TOR
        starting = false
        thread == nil ? start() : became(.failed("Tor is not responding. Close and reopen Karrot to try again."))
        #else
        became(.unavailable)
        #endif
    }
}
