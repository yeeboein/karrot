import Foundation
import Observation
import SwiftUI
import UIKit
import WebKit

enum Sheet: Identifiable {
    case privacy, settings, downloads, bookmarks
    var id: Self { self }
}

@MainActor
@Observable
final class Tab: Identifiable {
    let id = UUID()
    let isPrivate: Bool
    var title = "New Tab"
    var url: URL?
    var isLoading = false
    var progress = 0.0
    var canGoBack = false
    var canGoForward = false
    /// True once something has been loaded, so the home screen is no longer shown.
    var hasPage = false
    var thumbnail: UIImage?
    var webView: WKWebView?
    /// What to load once Tor is ready.
    var pendingURL: URL?
    /// The page that failed to load, so Reload can try it again.
    var errorURL: URL?
    var upgradedHost: String?
    var refusedApps = false
    var observers: [NSKeyValueObservation] = []
    var delegate: TabDelegate?

    init(isPrivate: Bool) {
        self.isPrivate = isPrivate
    }
}

@MainActor
@Observable
final class BrowserModel {
    let settings = SettingsStore()
    let tor = TorService()
    let downloads = DownloadManager()

    var tabs: [Tab] = []
    var currentID: UUID?
    var ready = false
    var showTabs = false
    var sheet: Sheet?
    var toast: String?
    /// Hosts you chose to open over plain HTTP, until Karrot closes.
    var httpAllowed: Set<String> = []

    @ObservationIgnored private var toastTask: Task<Void, Never>?
    @ObservationIgnored private var askingApp = false
    private let seed = UInt32.random(in: 1...UInt32.max)
    private let privateStore = WKWebsiteDataStore.nonPersistent()
    @ObservationIgnored private var torStore: WKWebsiteDataStore?

    init() {
        tor.onReady = { [weak self] in self?.loadPending() }
    }

    var current: Tab? { tabs.first { $0.id == currentID } }

    var theme: Theme {
        let all = Defaults.shared.themes
        let colours = all[settings.value.theme] ?? all["karrot"]!
        return Theme(colours, accent: settings.value.accent)
    }

    func start() async {
        guard !ready else { return }
        await ContentBlocker.shared.prepare()
        if settings.value.hideIP { tor.start() }
        ready = true
        if tabs.isEmpty { newTab() }
    }

    // MARK: Tabs

    @discardableResult
    func newTab(url: URL? = nil, isPrivate: Bool = false, select: Bool = true) -> Tab {
        let tab = Tab(isPrivate: isPrivate)
        tabs.append(tab)
        if select || currentID == nil { currentID = tab.id }
        if let url { load(url, in: tab) }
        return tab
    }

    func select(_ tab: Tab) {
        if let old = current, old.id != tab.id { snapshot(old) }
        currentID = tab.id
        showTabs = false
    }

    func close(_ tab: Tab) {
        guard let index = tabs.firstIndex(where: { $0.id == tab.id }) else { return }
        tab.webView?.stopLoading()
        tab.observers.removeAll()
        tabs.remove(at: index)
        if tabs.isEmpty {
            newTab()
        } else if currentID == tab.id {
            currentID = tabs[min(index, tabs.count - 1)].id
        }
    }

    func closeAll() {
        for tab in tabs {
            tab.webView?.stopLoading()
            tab.observers.removeAll()
        }
        tabs.removeAll()
        currentID = nil
    }

    func snapshot(_ tab: Tab) {
        guard let view = tab.webView else { return }
        view.takeSnapshot(with: nil) { image, _ in
            if let image { Task { @MainActor in tab.thumbnail = image } }
        }
    }

    // MARK: Loading

    private func searchTemplate() -> String {
        let engines = Defaults.shared.engines
        if settings.value.hideIP { return Defaults.shared.onionEngine }
        return engines[settings.value.searchEngine] ?? engines["DuckDuckGo"] ?? "https://duckduckgo.com/?q=%s"
    }

    func go(_ text: String) {
        guard let url = Address.resolve(text, template: searchTemplate()) else { return }
        let tab = current ?? newTab()
        load(url, in: tab)
    }

    func load(_ url: URL, in tab: Tab) {
        tab.hasPage = true
        tab.url = url
        tab.errorURL = nil
        if settings.value.hideIP && tor.state != .ready {
            // Waits for Tor. Nothing is loaded without it.
            tab.pendingURL = url
            if case .off = tor.state { tor.start() }
            return
        }
        guard let view = ensureWebView(tab) else { return }
        view.load(URLRequest(url: url))
    }

    func loadPending() {
        for tab in tabs {
            guard let url = tab.pendingURL else { continue }
            tab.pendingURL = nil
            load(url, in: tab)
        }
    }

    func reload() {
        guard let tab = current else { return }
        if let failed = tab.errorURL { load(failed, in: tab) } else { tab.webView?.reload() }
    }

    func goHome() {
        guard let tab = current else { return }
        tab.webView?.stopLoading()
        tab.hasPage = false
        tab.url = nil
        tab.errorURL = nil
        tab.pendingURL = nil
        tab.title = "New Tab"
    }

    func openApp(_ app: HomeApp) {
        if let url = URL(string: app.url) { go(url.absoluteString) }
    }

    // MARK: Web views

    private func store(for tab: Tab) -> WKWebsiteDataStore? {
        if settings.value.hideIP {
            #if KARROT_TOR
            if torStore == nil { torStore = TorService.makeStore() }
            return torStore
            #else
            return nil
            #endif
        }
        return tab.isPrivate ? privateStore : WKWebsiteDataStore.default()
    }

    func ensureWebView(_ tab: Tab) -> WKWebView? {
        if let existing = tab.webView { return existing }
        guard let store = store(for: tab) else {
            say("This build of Karrot has no Tor. Turn off Hide my IP to browse.")
            return nil
        }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = store
        configuration.allowsInlineMediaPlayback = true
        let controller = configuration.userContentController
        ContentBlocker.shared.apply(to: controller, ads: settings.value.blockAds, trackers: settings.value.blockTrackers)
        if settings.value.protectFingerprint {
            controller.addUserScript(WKUserScript(source: UserScripts.protect(seed: seed, tor: settings.value.hideIP),
                                                  injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        let delegate = TabDelegate(model: self, tab: tab)
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = delegate
        view.uiDelegate = delegate
        view.allowsBackForwardNavigationGestures = true
        view.isFindInteractionEnabled = true
        tab.delegate = delegate
        tab.webView = view
        tab.observers = [
            view.observe(\.estimatedProgress) { [weak tab] view, _ in
                let value = view.estimatedProgress
                Task { @MainActor in tab?.progress = value }
            },
            view.observe(\.isLoading) { [weak tab] view, _ in
                let value = view.isLoading
                Task { @MainActor in tab?.isLoading = value }
            },
            view.observe(\.canGoBack) { [weak tab] view, _ in
                let value = view.canGoBack
                Task { @MainActor in tab?.canGoBack = value }
            },
            view.observe(\.canGoForward) { [weak tab] view, _ in
                let value = view.canGoForward
                Task { @MainActor in tab?.canGoForward = value }
            },
            view.observe(\.title) { [weak tab] view, _ in
                let value = view.title
                Task { @MainActor in
                    if let value, !value.isEmpty { tab?.title = value }
                }
            },
            view.observe(\.url) { [weak tab] view, _ in
                let value = view.url
                Task { @MainActor in
                    // The page's own address, but not the one a page that failed to load gets.
                    if let value, tab?.errorURL == nil { tab?.url = value }
                }
            },
        ]
        return view
    }

    /// Blocking switches take effect on pages that are already open.
    func applyBlocking() {
        for tab in tabs {
            guard let controller = tab.webView?.configuration.userContentController else { continue }
            ContentBlocker.shared.apply(to: controller, ads: settings.value.blockAds, trackers: settings.value.blockTrackers)
        }
    }

    // MARK: Connection

    func setHideIP(_ on: Bool) {
        settings.update {
            $0.hideIP = on
            $0.connectionChosen = true
        }
        // Open pages were loaded the other way, so they are closed.
        closeAll()
        if on { tor.start() }
        newTab()
    }

    // MARK: Data

    func clearData() async {
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        await WKWebsiteDataStore.default().removeData(ofTypes: types, modifiedSince: .distantPast)
        say("Browsing data cleared")
    }

    // MARK: Bookmarks and home

    func isBookmarked(_ url: URL?) -> Bool {
        guard let url else { return false }
        return settings.value.bookmarks.contains { $0.url == url.absoluteString }
    }

    func toggleBookmark() {
        guard let tab = current, let url = tab.url else { return }
        let text = url.absoluteString
        if isBookmarked(url) {
            settings.update { $0.bookmarks.removeAll { $0.url == text } }
            say("Bookmark removed")
        } else {
            settings.update { $0.bookmarks.append(Bookmark(title: tab.title, url: text)) }
            say("Bookmarked")
        }
    }

    func addToHome() {
        guard let tab = current, let url = tab.url, url.scheme?.hasPrefix("http") == true else { return }
        let text = url.absoluteString
        if settings.value.apps.contains(where: { $0.url == text }) {
            say("Already on the home screen")
            return
        }
        let title = String((tab.title.isEmpty ? (url.host ?? "Page") : tab.title).prefix(24))
        settings.update { $0.apps.append(HomeApp(title: title, url: text, color: "#3a3a3c")) }
        say("Added to the home screen")
    }

    // MARK: Messages

    func say(_ text: String) {
        toast = text
        toastTask?.cancel()
        toastTask = Task { @MainActor [self] in
            try? await Task.sleep(nanoseconds: 2_800_000_000)
            if !Task.isCancelled { toast = nil }
        }
    }

    /// A page asked to open another app. It is only opened if you say yes.
    func askToOpenApp(_ url: URL, from page: URL?, tab: Tab) {
        guard settings.value.openApps, let scheme = AppLinks.scheme(of: url), !askingApp, !tab.refusedApps else { return }
        askingApp = true
        Task { @MainActor [self] in
            defer { askingApp = false }
            let site = page?.host ?? "A page"
            var detail = String(url.absoluteString.prefix(300))
            detail += "\n\nOnly open it if you expected this."
            if settings.value.hideIP {
                detail += "\n\nYour IP address is hidden in Karrot only. The other app connects on its own, so it can see your real address."
            }
            let yes = await Dialogs.confirm(title: "\(site) wants to open an app", message: detail, ok: "Open app", careful: true)
            if !yes {
                tab.refusedApps = true
                return
            }
            UIApplication.shared.open(url) { opened in
                if !opened { Task { @MainActor in self.say("No app on this iPhone opens \(scheme) links") } }
            }
        }
    }
}
