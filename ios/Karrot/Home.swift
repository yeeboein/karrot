import SwiftUI

// MARK: Home screen
// The same look as the desktop app's home screen: a graphite background, a big serif name,
// a cream search box, a clock card, the apps with icons tinted to the theme, and three cards.

enum Serif {
    static func bold(_ size: CGFloat) -> Font { .custom("Georgia-Bold", size: size) }
    static func regular(_ size: CGFloat) -> Font { .custom("Georgia", size: size) }
}

/// The picture behind the home screen.
struct Wallpaper: View {
    @Environment(BrowserModel.self) private var model

    var body: some View {
        let theme = model.theme
        if model.settings.value.theme == "karrot" {
            // The desktop app's graphite.
            LinearGradient(stops: [.init(color: Color(hex: "#3a3d44"), location: 0), .init(color: Color(hex: "#16171a"), location: 0.7)],
                           startPoint: UnitPoint(x: 0.4, y: 0), endPoint: UnitPoint(x: 0.6, y: 1))
                .ignoresSafeArea()
        } else {
            LinearGradient(colors: [theme.tab, theme.bg], startPoint: .top, endPoint: .bottom).ignoresSafeArea()
        }
    }
}

/// The next big holiday, for the countdown card.
enum Holiday {
    static func next(from date: Date = Date()) -> (name: String, emoji: String, days: Int) {
        let calendar = Calendar.current
        let year = calendar.component(.year, from: date)
        func day(_ y: Int, _ m: Int, _ d: Int) -> Date { calendar.date(from: DateComponents(year: y, month: m, day: d)) ?? date }
        var all: [(String, String, Date)] = []
        for y in [year, year + 1] {
            all.append(("New Year", "🎆", day(y, 1, 1)))
            all.append(("Valentine's Day", "💝", day(y, 2, 14)))
            all.append(("Easter", "🐣", easter(y)))
            all.append(("Halloween", "🎃", day(y, 10, 31)))
            all.append(("Christmas", "🎄", day(y, 12, 25)))
        }
        let today = calendar.startOfDay(for: date)
        let upcoming = all.filter { $0.2 >= today }.min { $0.2 < $1.2 } ?? all[0]
        let days = calendar.dateComponents([.day], from: today, to: upcoming.2).day ?? 0
        return (upcoming.0, upcoming.1, days)
    }

    /// Easter Sunday, by the usual calendar rule.
    static func easter(_ year: Int) -> Date {
        let a = year % 19, b = year / 100, c = year % 100
        let d = b / 4, e = b % 4, f = (b + 8) / 25, g = (b - f + 1) / 3
        let h = (19 * a + b - d - g + 15) % 30
        let i = c / 4, k = c % 4
        let l = (32 + 2 * e + 2 * i - h - k) % 7
        let m = (a + 11 * h + 22 * l) / 451
        let month = (h + l - 7 * m + 114) / 31
        let day = ((h + l - 7 * m + 114) % 31) + 1
        return Calendar.current.date(from: DateComponents(year: year, month: month, day: day)) ?? Date()
    }
}

struct HomeView: View {
    @Environment(BrowserModel.self) private var model
    @State private var query = ""
    @FocusState private var focused: Bool
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 8), count: 4)

    var body: some View {
        let theme = model.theme
        ZStack(alignment: .topTrailing) {
            Wallpaper()
            ScrollView {
                VStack(spacing: 14) {
                    Text("karrot")
                        .font(Serif.bold(76))
                        .foregroundStyle(theme.text)
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                        .padding(.top, 34)
                        .padding(.bottom, 6)
                    searchBox
                    clockCard(theme)
                    LazyVGrid(columns: columns, spacing: 16) {
                        ForEach(model.settings.value.apps) { app in AppTile(app: app) }
                    }
                    .padding(.vertical, 6)
                    widgets(theme)
                }
                .padding(.horizontal, 18)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            Button { model.sheet = .settings } label: {
                Text("Edit").font(Serif.bold(14)).foregroundStyle(theme.text)
                    .padding(.horizontal, 16).padding(.vertical, 8)
                    .background(Color.black.opacity(0.35), in: Capsule())
                    .overlay(Capsule().stroke(Color.white.opacity(0.18), lineWidth: 1))
            }
            .padding(.trailing, 14)
            .padding(.top, 6)
        }
    }

    // MARK: Search

    private var searchBox: some View {
        let theme = model.theme
        return HStack(spacing: 8) {
            Menu {
                Picker("Search engine", selection: model.settings.binding(\.searchEngine)) {
                    ForEach(Defaults.shared.engineNames, id: \.self) { Text($0).tag($0) }
                }
            } label: {
                HStack(spacing: 2) {
                    Text(model.settings.value.hideIP ? "Tor" : model.settings.value.searchEngine)
                        .font(Serif.regular(14))
                        .lineLimit(1)
                    Image(systemName: "chevron.down").font(.system(size: 10, weight: .bold))
                }
                .foregroundStyle(Color(hex: "#2b2620"))
                .padding(.horizontal, 12).padding(.vertical, 9)
                .background(Color(hex: "#e4dccb"), in: Capsule())
                .frame(maxWidth: 130)
            }
            TextField("", text: $query, prompt: Text("karrot search").foregroundStyle(Color(hex: "#8a8274")))
                .font(Serif.regular(17))
                .foregroundStyle(Color(hex: "#2b2620"))
                .focused($focused)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.webSearch)
                .submitLabel(.go)
                .onSubmit(search)
            Button(action: search) {
                Image(systemName: "arrow.right")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 36, height: 36)
                    .background(theme.accent, in: Circle())
            }
        }
        .padding(.leading, 8).padding(.trailing, 8).padding(.vertical, 6)
        .background(Color(hex: "#f6efe0"), in: Capsule())
        .overlay(Capsule().stroke(Color.white.opacity(0.5), lineWidth: 1))
    }

    private func search() {
        let text = query
        query = ""
        focused = false
        model.go(text)
    }

    // MARK: Cards

    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .frame(maxWidth: .infinity)
            .background(
                RoundedRectangle(cornerRadius: 26, style: .continuous)
                    .fill(LinearGradient(colors: [Color(hex: "#3b3b40").opacity(0.9), Color(hex: "#2a2a2e").opacity(0.9)],
                                         startPoint: .topLeading, endPoint: .bottomTrailing))
            )
            .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).stroke(Color.white.opacity(0.22), lineWidth: 1))
    }

    private func clockCard(_ theme: Theme) -> some View {
        card {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                VStack(spacing: 4) {
                    Text(context.date, format: .dateTime.hour().minute())
                        .font(Serif.bold(50))
                        .foregroundStyle(Color(hex: "#ff6a00"))
                    Text(context.date, format: .dateTime.weekday(.wide).day().month(.wide))
                        .font(Serif.regular(14))
                        .foregroundStyle(Color(hex: "#ff6a00").opacity(0.9))
                }
                .padding(.vertical, 22)
            }
        }
    }

    private func widgets(_ theme: Theme) -> some View {
        let settings = model.settings.value
        let shielded = settings.blockAds || settings.blockTrackers
        let ready = model.tor.state == .ready
        let holiday = Holiday.next()
        return HStack(alignment: .top, spacing: 8) {
            Button { model.sheet = .privacy } label: {
                widget("🛡️", "Shields", shielded ? "On" : "Off",
                       shielded ? "ads and trackers are blocked" : "blocking is switched off")
            }
            Button { model.sheet = .privacy } label: {
                widget("🌐", "Connection", settings.hideIP ? "Tor" : "Direct",
                       settings.hideIP ? (ready ? "your IP address is hidden" : "connecting…") : "websites can see your IP address")
            }
            widget(holiday.emoji, "\(holiday.name) countdown", holiday.days == 0 ? "Today" : "\(holiday.days)",
                   holiday.days == 0 ? "enjoy it" : (holiday.days == 1 ? "day to go" : "days to go"))
        }
        .buttonStyle(.plain)
    }

    private func widget(_ icon: String, _ title: String, _ value: String, _ note: String) -> some View {
        let accent = Color(hex: "#ff6a00")
        return card {
            VStack(spacing: 5) {
                Text("\(icon) \(title.uppercased())")
                    .font(Serif.bold(9))
                    .tracking(0.5)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(accent.opacity(0.9))
                    .frame(minHeight: 24)
                Text(value)
                    .font(Serif.bold(28))
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
                    .foregroundStyle(accent)
                Text(note)
                    .font(Serif.regular(11))
                    .multilineTextAlignment(.center)
                    .foregroundStyle(accent.opacity(0.85))
            }
            .padding(.horizontal, 6).padding(.vertical, 12)
            .frame(minHeight: 130, alignment: .top)
        }
    }
}

/// The pictures for the starting apps, taken from the desktop app.
enum TileIcon {
    static func image(for title: String) -> UIImage? {
        let name = "icon-" + title.lowercased().filter { $0.isLetter || $0.isNumber }
        guard let path = Bundle.main.path(forResource: name, ofType: "png") else { return nil }
        return UIImage(contentsOfFile: path)
    }
}

struct AppTile: View {
    @Environment(BrowserModel.self) private var model
    let app: HomeApp

    var body: some View {
        let accent = model.theme.accent
        let tint = model.settings.value.tintIcons
        Button { model.openApp(app) } label: {
            VStack(spacing: 7) {
                ZStack {
                    if let picture = TileIcon.image(for: app.title) {
                        // Tinted to the theme, like the desktop app: one colour in light and dark shades.
                        Image(uiImage: picture)
                            .resizable()
                            .scaledToFill()
                            .saturation(tint ? 0 : 1)
                            .contrast(tint ? 1.15 : 1)
                            .colorMultiply(tint ? accent : .white)
                    } else {
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .fill(tint ? accent.opacity(0.3) : Color(hex: app.color))
                        Text(String(app.title.prefix(1)).uppercased())
                            .font(Serif.bold(28))
                            .foregroundStyle(tint ? accent : .white)
                    }
                }
                .frame(width: 62, height: 62)
                .clipShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
                .shadow(color: .black.opacity(0.35), radius: 6, y: 3)
                Text(app.title)
                    .font(Serif.bold(12))
                    .lineLimit(1)
                    .foregroundStyle(model.theme.text)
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
