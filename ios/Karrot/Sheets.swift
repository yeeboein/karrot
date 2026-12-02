import SwiftUI

/// The Privacy Menu: how Karrot connects, and what it blocks.
struct PrivacySheet: View {
    @Environment(BrowserModel.self) private var model

    var body: some View {
        let theme = model.theme
        let settings = model.settings
        NavigationStack {
            Form {
                Section {
                    Toggle("Hide my IP address (Tor)", isOn: hideBinding)
                        .disabled(!TorService.isBuiltIn)
                    Text(connectionNote)
                        .font(.footnote)
                        .foregroundStyle(theme.muted)
                }
                Section("Blocking") {
                    Toggle("Block ads", isOn: settings.binding(\.blockAds))
                    Toggle("Block trackers", isOn: settings.binding(\.blockTrackers))
                    Toggle("Remove tracking from links", isOn: settings.binding(\.stripTrackingParams))
                    Toggle("Block pop-ups", isOn: settings.binding(\.blockPopups))
                }
                Section("Protection") {
                    Toggle("Secure connections only (HTTPS)", isOn: settings.binding(\.httpsOnly))
                    Toggle("Protect against fingerprinting", isOn: settings.binding(\.protectFingerprint))
                    Toggle("JavaScript", isOn: settings.binding(\.javascript))
                    Toggle("Websites may ask to open apps", isOn: settings.binding(\.openApps))
                }
                Section {
                    Button("Clear browsing data", role: .destructive) {
                        Task {
                            let yes = await Dialogs.confirm(title: "Clear browsing data?",
                                                            message: "Removes cookies, site storage and cache. You will be signed out of websites.",
                                                            ok: "Clear")
                            if yes { await model.clearData() }
                        }
                    }
                } footer: {
                    Text("Private tabs and Tor never keep anything.")
                }
            }
            .scrollContentBackground(.hidden)
            .background(theme.bg)
            .navigationTitle("Privacy Menu")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { model.sheet = nil } } }
            .onChange(of: model.settings.value.blockAds) { _, _ in model.applyBlocking() }
            .onChange(of: model.settings.value.blockTrackers) { _, _ in model.applyBlocking() }
        }
        .tint(theme.accent)
        .preferredColorScheme(theme.dark ? .dark : .light)
    }

    private var connectionNote: String {
        if !TorService.isBuiltIn { return "This build of Karrot has no Tor. Websites can see your IP address." }
        if !model.settings.value.hideIP { return "Websites can see your IP address. Turning this on closes your open tabs." }
        switch model.tor.state {
        case .ready: return "Connected through Tor. Websites cannot see your IP address. Apps you open from a page connect on their own."
        case let .starting(progress, _): return "Connecting to Tor… \(progress)%"
        case let .failed(message): return message
        default: return "Starting Tor…"
        }
    }

    private var hideBinding: Binding<Bool> {
        Binding(get: { model.settings.value.hideIP }, set: { on in
            Task {
                let yes = await Dialogs.confirm(
                    title: on ? "Hide your IP address with Tor?" : "Stop hiding your IP address?",
                    message: on ? "Your open tabs are closed. Browsing is slower, you are signed out each time you close Karrot, and some websites block Tor."
                        : "Your open tabs are closed. Websites will see where you connect from.",
                    ok: on ? "Hide my IP" : "Stop hiding")
                if yes { model.setHideIP(on) }
            }
        })
    }
}

struct SettingsSheet: View {
    @Environment(BrowserModel.self) private var model

    var body: some View {
        let theme = model.theme
        let settings = model.settings
        NavigationStack {
            Form {
                Section("Search") {
                    Picker("Search engine", selection: settings.binding(\.searchEngine)) {
                        ForEach(Defaults.shared.engineNames, id: \.self) { Text($0).tag($0) }
                    }
                    if settings.value.hideIP {
                        Text("While Tor is on, searches use DuckDuckGo's onion address.")
                            .font(.footnote).foregroundStyle(theme.muted)
                    }
                }
                Section("Appearance") {
                    Picker("Theme", selection: settings.binding(\.theme)) {
                        ForEach(Defaults.shared.themeNames, id: \.self) { Text($0.capitalized).tag($0) }
                    }
                    ColorPicker("Accent colour", selection: accentBinding, supportsOpacity: false)
                    if !settings.value.accent.isEmpty {
                        Button("Use the theme's colour") { settings.update { $0.accent = "" } }
                    }
                }
                Section("Home screen") {
                    Toggle("Tint home icons to match the theme", isOn: settings.binding(\.tintIcons))
                    Button("Put the starting apps back") {
                        settings.update { $0.apps = SettingsStore.starterApps() }
                    }
                }
                Section("About") {
                    LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
                    LabeledContent("Tor", value: TorService.isBuiltIn ? "Built in" : "Not in this build")
                    Text("Downloads are saved in Karrot's folder in the Files app. Chrome extensions are not available on iPhone, because Apple only allows its own web engine.")
                        .font(.footnote).foregroundStyle(theme.muted)
                }
            }
            .scrollContentBackground(.hidden)
            .background(theme.bg)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { model.sheet = nil } } }
        }
        .tint(theme.accent)
        .preferredColorScheme(theme.dark ? .dark : .light)
    }

    private var accentBinding: Binding<Color> {
        Binding(get: { model.theme.accent }, set: { picked in model.settings.update { $0.accent = picked.hexString } })
    }
}

struct DownloadsSheet: View {
    @Environment(BrowserModel.self) private var model

    var body: some View {
        let theme = model.theme
        NavigationStack {
            List {
                if model.downloads.items.isEmpty {
                    Text("No downloads yet").foregroundStyle(theme.muted)
                }
                ForEach(model.downloads.items) { item in DownloadRow(item: item) }
                    .onDelete { offsets in
                        for index in offsets { model.downloads.remove(model.downloads.items[index]) }
                    }
                if !model.downloads.items.isEmpty {
                    Text("Files are in Karrot's folder in the Files app. Removing one from this list keeps the file.")
                        .font(.footnote).foregroundStyle(theme.muted)
                }
            }
            .scrollContentBackground(.hidden)
            .background(theme.bg)
            .navigationTitle("Downloads")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Clear finished") { model.downloads.clearFinished() } }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { model.sheet = nil } }
            }
        }
        .tint(theme.accent)
        .preferredColorScheme(theme.dark ? .dark : .light)
    }
}

struct DownloadRow: View {
    @Environment(BrowserModel.self) private var model
    let item: DownloadItem

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 4) {
                Text(item.name).lineLimit(1).font(.body.weight(.semibold))
                if item.state == .running {
                    ProgressView(value: item.progress)
                    Text("\(Int(item.progress * 100))% · \(item.host)").font(.caption).foregroundStyle(model.theme.muted)
                } else if item.state == .failed {
                    Text(item.problem).font(.caption).foregroundStyle(.red)
                } else {
                    Text("Done · \(item.host)").font(.caption).foregroundStyle(model.theme.muted)
                }
            }
            Spacer()
            if item.state == .running {
                Button("Stop") { model.downloads.cancel(item) }.buttonStyle(.borderless)
            } else if item.state == .done, let file = item.fileURL {
                ShareLink(item: file) { Image(systemName: "square.and.arrow.up") }
            }
        }
    }
}

struct BookmarksSheet: View {
    @Environment(BrowserModel.self) private var model

    var body: some View {
        let theme = model.theme
        NavigationStack {
            List {
                if model.settings.value.bookmarks.isEmpty {
                    Text("No bookmarks yet. Use the ••• menu on a page.").foregroundStyle(theme.muted)
                }
                ForEach(model.settings.value.bookmarks) { bookmark in
                    Button {
                        model.sheet = nil
                        model.go(bookmark.url)
                    } label: {
                        VStack(alignment: .leading) {
                            Text(bookmark.title).lineLimit(1)
                            Text(bookmark.url).font(.caption).foregroundStyle(theme.muted).lineLimit(1)
                        }
                    }
                }
                .onDelete { offsets in
                    let ids = offsets.map { model.settings.value.bookmarks[$0].id }
                    model.settings.update { $0.bookmarks.removeAll { ids.contains($0.id) } }
                }
            }
            .scrollContentBackground(.hidden)
            .background(theme.bg)
            .navigationTitle("Bookmarks")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { model.sheet = nil } } }
        }
        .tint(theme.accent)
        .preferredColorScheme(theme.dark ? .dark : .light)
    }
}
