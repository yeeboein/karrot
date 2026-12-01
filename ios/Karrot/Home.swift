import SwiftUI

// MARK: Home screen

struct HomeView: View {
    @Environment(BrowserModel.self) private var model
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 12), count: 4)

    var body: some View {
        let theme = model.theme
        ScrollView {
            VStack(spacing: 26) {
                clock(theme)
                connectionChip(theme)
                LazyVGrid(columns: columns, spacing: 18) {
                    ForEach(model.settings.value.apps) { app in AppTile(app: app) }
                }
                .padding(.horizontal, 8)
            }
            .padding(.top, 36)
            .padding(.horizontal, 12)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(theme.bg)
    }

    private func clock(_ theme: Theme) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            VStack(spacing: 2) {
                Text(context.date, format: .dateTime.hour().minute())
                    .font(.system(size: 72, weight: .thin, design: .rounded))
                    .foregroundStyle(theme.accent)
                Text(context.date, format: .dateTime.weekday(.wide).month(.wide).day())
                    .font(.subheadline)
                    .foregroundStyle(theme.muted)
            }
        }
    }

    private func connectionChip(_ theme: Theme) -> some View {
        let hidden = model.settings.value.hideIP
        let ready = model.tor.state == .ready
        let text = hidden ? (ready ? "Tor · your IP address is hidden" : "Tor · connecting") : "Direct · websites can see your IP address"
        return Button { model.sheet = .privacy } label: {
            HStack(spacing: 8) {
                Circle().fill(hidden && ready ? Color.green : (hidden ? Color.yellow : theme.muted)).frame(width: 8, height: 8)
                Text(text).font(.footnote.weight(.medium))
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(theme.surface, in: Capsule())
        }
        .buttonStyle(.plain)
    }
}

struct AppTile: View {
    @Environment(BrowserModel.self) private var model
    let app: HomeApp

    var body: some View {
        let theme = model.theme
        Button { model.openApp(app) } label: {
            VStack(spacing: 6) {
                ZStack {
                    RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color(hex: app.color))
                    Text(String(app.title.prefix(1)).uppercased())
                        .font(.title2.bold())
                        .foregroundStyle(.white)
                }
                .frame(width: 60, height: 60)
                Text(app.title)
                    .font(.caption)
                    .lineLimit(1)
                    .foregroundStyle(theme.text)
            }
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Remove", role: .destructive) {
                model.settings.update { $0.apps.removeAll { $0.id == app.id } }
            }
        }
    }
}

// MARK: Tabs

struct TabSwitcher: View {
    @Environment(BrowserModel.self) private var model
    private let columns = [GridItem(.adaptive(minimum: 150), spacing: 14)]

    var body: some View {
        let theme = model.theme
        VStack(spacing: 0) {
            ScrollView {
                LazyVGrid(columns: columns, spacing: 14) {
                    ForEach(model.tabs) { tab in TabCard(tab: tab) }
                }
                .padding(14)
            }
            HStack {
                Button {
                    model.newTab(isPrivate: true)
                    model.showTabs = false
                } label: { Label("Private", systemImage: "eye.slash") }
                Spacer()
                Button {
                    model.newTab()
                    model.showTabs = false
                } label: { Image(systemName: "plus").font(.title2) }
                Spacer()
                Button("Done") { model.showTabs = false }.fontWeight(.semibold)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
            .background(theme.surface)
        }
        .background(theme.bg.ignoresSafeArea())
        .foregroundStyle(theme.text)
        .tint(theme.accent)
        .preferredColorScheme(theme.dark ? .dark : .light)
    }
}

struct TabCard: View {
    @Environment(BrowserModel.self) private var model
    let tab: Tab

    var body: some View {
        let theme = model.theme
        let selected = tab.id == model.currentID
        ZStack(alignment: .topTrailing) {
            Button { model.select(tab) } label: {
                VStack(alignment: .leading, spacing: 6) {
                    picture(theme)
                        .frame(height: 150)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    Text(tab.hasPage ? tab.title : "Home")
                        .font(.footnote.weight(.semibold))
                        .lineLimit(1)
                        .foregroundStyle(theme.text)
                }
                .padding(8)
                .background(theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(selected ? theme.accent : (tab.isPrivate ? Color.purple : theme.border), lineWidth: selected ? 2 : 1)
                )
            }
            .buttonStyle(.plain)
            Button { model.close(tab) } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.title3)
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(.white, Color.black.opacity(0.55))
            }
            .padding(14)
        }
    }

    @ViewBuilder
    private func picture(_ theme: Theme) -> some View {
        if let image = tab.thumbnail, tab.hasPage {
            Image(uiImage: image).resizable().scaledToFill().frame(maxWidth: .infinity, alignment: .top)
        } else {
            ZStack {
                theme.tab
                Image(systemName: tab.isPrivate ? "eye.slash" : (tab.hasPage ? "globe" : "house"))
                    .font(.largeTitle)
                    .foregroundStyle(theme.muted)
            }
        }
    }
}

// MARK: First start

struct WelcomeView: View {
    @Environment(BrowserModel.self) private var model
    @State private var hide: Bool?

    var body: some View {
        let theme = model.theme
        ScrollView {
            VStack(spacing: 18) {
                Text("Welcome to Karrot").font(.largeTitle.bold()).foregroundStyle(theme.accent)
                Text("A private browser you can make your own. How should Karrot connect when it starts? You can change this at any time in the Privacy Menu.")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(theme.muted)
                option(theme, hide: false, title: "Normal connection",
                       note: "Faster. You stay signed in. Websites can see your IP address.")
                option(theme, hide: true, title: "Tor",
                       note: TorService.isBuiltIn
                           ? "Hides your IP address. You are signed out each time you close Karrot, browsing is slower and some websites block it."
                           : "Not in this build of Karrot.")
                    .disabled(!TorService.isBuiltIn)
                    .opacity(TorService.isBuiltIn ? 1 : 0.4)
                Button {
                    if let hide { model.setHideIP(hide) }
                } label: {
                    Text("Start browsing").fontWeight(.semibold).frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                .disabled(hide == nil)
                if hide == nil { Text("Choose one to continue.").font(.footnote).foregroundStyle(theme.muted) }
            }
            .padding(24)
        }
        .background(theme.bg.ignoresSafeArea())
        .foregroundStyle(theme.text)
        .tint(theme.accent)
        .preferredColorScheme(theme.dark ? .dark : .light)
    }

    private func option(_ theme: Theme, hide value: Bool, title: String, note: String) -> some View {
        Button { hide = value } label: {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline)
                Text(note).font(.footnote).foregroundStyle(theme.muted).multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(hide == value ? theme.accent : theme.border, lineWidth: hide == value ? 2 : 1)
            )
        }
        .buttonStyle(.plain)
    }
}
