import Foundation
import Observation
import SwiftUI

/// What Karrot starts with: the home screen apps, themes and search engines, which come
/// from the desktop app's own lists.
struct Defaults: Decodable {
    struct App: Decodable { let title: String; let url: String; let color: String }
    struct ThemeColours: Decodable {
        let bg: String
        let surface: String
        let tab: String
        let text: String
        let muted: String
        let accent: String
        let border: String
        let background: String
    }

    let apps: [App]
    let engines: [String: String]
    let themes: [String: ThemeColours]
    let trackingParams: [String]
    let onionEngine: String

    static let shared: Defaults = {
        guard let url = Bundle.main.url(forResource: "defaults", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let value = try? JSONDecoder().decode(Defaults.self, from: data) else {
            fatalError("defaults.json is missing from the app")
        }
        return value
    }()

    var engineNames: [String] { engines.keys.sorted() }
    var themeNames: [String] {
        let first = ["karrot"]
        return first + themes.keys.filter { !first.contains($0) }.sorted()
    }
}

struct HomeApp: Codable, Identifiable, Hashable {
    var id = UUID()
    var title: String
    var url: String
    var color: String
}

struct Bookmark: Codable, Identifiable, Hashable {
    var id = UUID()
    var title: String
    var url: String
}

struct KarrotSettings: Codable {
    var searchEngine = "Brave Search"
    var theme = "karrot"
    var accent = ""
    var blockAds = true
    var blockTrackers = true
    var stripTrackingParams = true
    var httpsOnly = true
    var protectFingerprint = true
    var javascript = true
    var blockPopups = true
    var openApps = true
    var connectionChosen = false
    var hideIP = false
    var tintIcons = true
    /// Which starting set of apps the saved list came from, so a new starting set replaces an unchanged old one.
    var homeVersion = 0
    var apps: [HomeApp] = []
    var bookmarks: [Bookmark] = []

    init() {}

    enum CodingKeys: String, CodingKey {
        case searchEngine, theme, accent, blockAds, blockTrackers, stripTrackingParams, httpsOnly
        case protectFingerprint, javascript, blockPopups, openApps, connectionChosen, hideIP, tintIcons, homeVersion, apps, bookmarks
    }

    // Settings saved by an older version may lack newer options, which keep their starting value.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        searchEngine = try c.decodeIfPresent(String.self, forKey: .searchEngine) ?? searchEngine
        theme = try c.decodeIfPresent(String.self, forKey: .theme) ?? theme
        accent = try c.decodeIfPresent(String.self, forKey: .accent) ?? accent
        blockAds = try c.decodeIfPresent(Bool.self, forKey: .blockAds) ?? blockAds
        blockTrackers = try c.decodeIfPresent(Bool.self, forKey: .blockTrackers) ?? blockTrackers
        stripTrackingParams = try c.decodeIfPresent(Bool.self, forKey: .stripTrackingParams) ?? stripTrackingParams
        httpsOnly = try c.decodeIfPresent(Bool.self, forKey: .httpsOnly) ?? httpsOnly
        protectFingerprint = try c.decodeIfPresent(Bool.self, forKey: .protectFingerprint) ?? protectFingerprint
        javascript = try c.decodeIfPresent(Bool.self, forKey: .javascript) ?? javascript
        blockPopups = try c.decodeIfPresent(Bool.self, forKey: .blockPopups) ?? blockPopups
        openApps = try c.decodeIfPresent(Bool.self, forKey: .openApps) ?? openApps
        connectionChosen = try c.decodeIfPresent(Bool.self, forKey: .connectionChosen) ?? connectionChosen
        hideIP = try c.decodeIfPresent(Bool.self, forKey: .hideIP) ?? hideIP
        tintIcons = try c.decodeIfPresent(Bool.self, forKey: .tintIcons) ?? tintIcons
        homeVersion = try c.decodeIfPresent(Int.self, forKey: .homeVersion) ?? homeVersion
        apps = try c.decodeIfPresent([HomeApp].self, forKey: .apps) ?? apps
        bookmarks = try c.decodeIfPresent([Bookmark].self, forKey: .bookmarks) ?? bookmarks
    }
}

@MainActor
@Observable
final class SettingsStore {
    private(set) var value: KarrotSettings
    private let key = "karrot.settings.v1"

    init() {
        var loaded = KarrotSettings()
        if let data = UserDefaults.standard.data(forKey: "karrot.settings.v1"),
           let saved = try? JSONDecoder().decode(KarrotSettings.self, from: data) {
            loaded = saved
        }
        // The first version of the app had a different set of starting apps and nobody had edited them yet.
        if loaded.apps.isEmpty || loaded.homeVersion < 2 {
            loaded.apps = SettingsStore.starterApps()
            loaded.homeVersion = 2
        }
        value = loaded
    }

    static func starterApps() -> [HomeApp] {
        Defaults.shared.apps.map { HomeApp(title: $0.title, url: $0.url, color: $0.color) }
    }

    /// Changes settings and saves them.
    func update(_ change: (inout KarrotSettings) -> Void) {
        var next = value
        change(&next)
        value = next
        if let data = try? JSONEncoder().encode(next) {
            UserDefaults.standard.set(data, forKey: key)
        }
    }

    func binding<T>(_ keyPath: WritableKeyPath<KarrotSettings, T>) -> Binding<T> {
        Binding(get: { self.value[keyPath: keyPath] }, set: { new in self.update { $0[keyPath: keyPath] = new } })
    }
}

struct Theme {
    let bg: Color
    let surface: Color
    let tab: Color
    let text: Color
    let muted: Color
    let accent: Color
    let border: Color
    let dark: Bool

    init(_ colours: Defaults.ThemeColours, accent override: String) {
        bg = Color(hex: colours.bg)
        surface = Color(hex: colours.surface)
        tab = Color(hex: colours.tab)
        text = Color(hex: colours.text)
        muted = Color(hex: colours.muted)
        accent = Color(hex: override.isEmpty ? colours.accent : override)
        border = Color(hex: colours.border)
        dark = isDarkColour(hex: colours.bg)
    }
}
