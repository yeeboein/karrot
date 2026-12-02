import SwiftUI
import WebKit

struct RootView: View {
    @Environment(BrowserModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase

    private var welcomeBinding: Binding<Bool> {
        Binding(get: { !model.settings.value.connectionChosen }, set: { _ in })
    }

    var body: some View {
        let theme = model.theme
        ZStack {
            theme.bg.ignoresSafeArea()
            VStack(spacing: 0) {
                pageArea
                BottomBar()
            }
            ToastView()
        }
        .tint(theme.accent)
        .foregroundStyle(theme.text)
        .preferredColorScheme(theme.dark ? .dark : .light)
        .task { await model.start() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { model.tor.recheck() } }
        .fullScreenCover(isPresented: Bindable(model).showTabs) { TabSwitcher() }
        .fullScreenCover(isPresented: welcomeBinding) { WelcomeView() }
        .sheet(item: Bindable(model).sheet) { sheet in SheetView(sheet: sheet) }
    }

    private var pageArea: some View {
        ZStack(alignment: .top) {
            content
            if let tab = model.current, tab.isLoading, tab.hasPage {
                ProgressView(value: tab.progress)
                    .progressViewStyle(.linear)
                    .tint(model.theme.accent)
            }
            ConnectionOverlay()
        }
    }

    @ViewBuilder
    private var content: some View {
        if !model.ready {
            ProgressView()
        } else if let tab = model.current, tab.hasPage, let view = tab.webView {
            WebHost(webView: view).id(tab.id)
        } else {
            HomeView()
        }
    }
}

/// Puts a tab's web view on screen.
struct WebHost: UIViewRepresentable {
    let webView: WKWebView

    func makeUIView(context: Context) -> UIView {
        let container = UIView()
        attach(to: container)
        return container
    }

    func updateUIView(_ container: UIView, context: Context) {
        if webView.superview !== container { attach(to: container) }
    }

    private func attach(to container: UIView) {
        webView.removeFromSuperview()
        webView.frame = container.bounds
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        container.addSubview(webView)
    }
}

struct SheetView: View {
    let sheet: Sheet

    var body: some View {
        switch sheet {
        case .privacy: PrivacySheet()
        case .settings: SettingsSheet()
        case .downloads: DownloadsSheet()
        case .bookmarks: BookmarksSheet()
        }
    }
}

// MARK: The bar at the bottom

struct BottomBar: View {
    @Environment(BrowserModel.self) private var model
    @State private var text = ""
    @FocusState private var focused: Bool

    private var shown: String {
        guard let tab = model.current, tab.hasPage, let url = tab.url else { return "" }
        return url.host ?? url.absoluteString
    }

    var body: some View {
        let theme = model.theme
        VStack(spacing: 8) {
            addressRow(theme)
            buttonRow(theme)
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .padding(.bottom, 4)
        .background(theme.bg)
        .overlay(alignment: .top) { Rectangle().fill(theme.border).frame(height: 0.5) }
        .onAppear { text = shown }
        .onChange(of: model.current?.url) { _, _ in if !focused { text = shown } }
        .onChange(of: model.currentID) { _, _ in
            focused = false
            text = shown
        }
        .onChange(of: focused) { _, now in text = now ? (model.current?.url?.absoluteString ?? "") : shown }
    }

    private func addressRow(_ theme: Theme) -> some View {
        let secure = model.current?.url?.scheme == "https"
        let isPrivate = model.current?.isPrivate ?? false
        return HStack(spacing: 8) {
            Image(systemName: secure ? "lock.fill" : (model.current?.hasPage == true ? "exclamationmark.triangle.fill" : "magnifyingglass"))
                .font(.footnote)
                .foregroundStyle(model.current?.hasPage == true && !secure ? Color.orange : theme.muted)
            TextField("Search or enter address", text: $text)
                .focused($focused)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.webSearch)
                .submitLabel(.go)
                .onSubmit {
                    model.go(text)
                    focused = false
                }
            trailingButton(theme)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(theme.surface, in: Capsule())
        .overlay(Capsule().stroke(isPrivate ? Color.purple : Color.clear, lineWidth: 1.5))
    }

    @ViewBuilder
    private func trailingButton(_ theme: Theme) -> some View {
        if focused && !text.isEmpty {
            Button { text = "" } label: { Image(systemName: "xmark.circle.fill") }
                .foregroundStyle(theme.muted)
        } else if let tab = model.current, tab.hasPage {
            Button {
                if tab.isLoading { tab.webView?.stopLoading() } else { model.reload() }
            } label: {
                Image(systemName: tab.isLoading ? "xmark" : "arrow.clockwise")
            }
            .foregroundStyle(theme.muted)
        }
    }

    private func buttonRow(_ theme: Theme) -> some View {
        let tab = model.current
        return HStack {
            barButton("chevron.backward", enabled: tab?.canGoBack ?? false) { tab?.webView?.goBack() }
            Spacer()
            barButton("chevron.forward", enabled: tab?.canGoForward ?? false) { tab?.webView?.goForward() }
            Spacer()
            Button { model.sheet = .privacy } label: {
                Image(systemName: shieldIcon)
                    .font(.title3)
                    .foregroundStyle(model.settings.value.hideIP ? theme.accent : theme.text)
            }
            Spacer()
            Button {
                if let current = model.current { model.snapshot(current) }
                model.showTabs = true
            } label: {
                Text("\(model.tabs.count)")
                    .font(.caption.bold())
                    .frame(width: 26, height: 26)
                    .overlay(RoundedRectangle(cornerRadius: 7).stroke(theme.text, lineWidth: 1.6))
            }
            Spacer()
            menu
        }
        .padding(.horizontal, 10)
        .frame(height: 36)
    }

    private var shieldIcon: String {
        guard model.settings.value.hideIP else { return "shield" }
        return model.tor.state == .ready ? "shield.checkered" : "shield.lefthalf.filled"
    }

    private func barButton(_ name: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: name).font(.title3) }
            .disabled(!enabled)
            .opacity(enabled ? 1 : 0.3)
    }

    private var menu: some View {
        Menu {
            Button { model.newTab() } label: { Label("New tab", systemImage: "plus") }
            Button { model.newTab(isPrivate: true) } label: { Label("New private tab", systemImage: "eye.slash") }
            if let tab = model.current, tab.hasPage, let url = tab.url {
                Divider()
                ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up") }
                Button { model.toggleBookmark() } label: {
                    Label(model.isBookmarked(url) ? "Remove bookmark" : "Bookmark", systemImage: "star")
                }
                Button { model.addToHome() } label: { Label("Add to home screen", systemImage: "plus.square") }
                Button { tab.webView?.findInteraction?.presentFindNavigator(showingReplace: false) } label: {
                    Label("Find in page", systemImage: "magnifyingglass")
                }
                Button { model.goHome() } label: { Label("Home", systemImage: "house") }
            }
            Divider()
            Button { model.sheet = .bookmarks } label: { Label("Bookmarks", systemImage: "book") }
            Button { model.sheet = .downloads } label: { Label("Downloads", systemImage: "arrow.down.circle") }
            Button { model.sheet = .settings } label: { Label("Settings", systemImage: "gearshape") }
        } label: {
            Image(systemName: "ellipsis").font(.title3).frame(width: 30, height: 30)
        }
    }
}

// MARK: Tor progress, and small messages

/// Covers the page while Tor is not connected, so nothing can be loaded without it.
struct ConnectionOverlay: View {
    @Environment(BrowserModel.self) private var model
    @State private var showDetails = false

    var body: some View {
        if model.settings.value.hideIP && model.tor.state != .ready {
            let theme = model.theme
            ZStack {
                Rectangle().fill(.ultraThinMaterial).ignoresSafeArea()
                VStack(spacing: 14) {
                    Image(systemName: "shield.lefthalf.filled").font(.system(size: 40)).foregroundStyle(theme.accent)
                    status(theme)
                    details(theme)
                }
                .padding(24)
                .frame(maxWidth: 340)
                .background(theme.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            }
        }
    }

    /// What Tor has been doing, for working out why it will not connect.
    @ViewBuilder
    private func details(_ theme: Theme) -> some View {
        if TorService.isBuiltIn {
            Button(showDetails ? "Hide details" : "Show details") { showDetails.toggle() }.font(.footnote)
            if showDetails {
                ScrollView {
                    Text(model.tor.report)
                        .font(.system(size: 10, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
                .frame(maxHeight: 190)
                Button("Copy") { UIPasteboard.general.string = model.tor.report }.font(.footnote)
            }
        }
    }

    @ViewBuilder
    private func status(_ theme: Theme) -> some View {
        switch model.tor.state {
        case .off:
            ProgressView()
            Text("Starting Tor").font(.headline)
        case let .starting(progress, note):
            ProgressView(value: Double(progress), total: 100).tint(theme.accent)
            Text("Connecting to Tor… \(progress)%").font(.headline)
            Text(note).font(.footnote).foregroundStyle(theme.muted)
            Text("Pages load once Tor is connected.").font(.footnote).foregroundStyle(theme.muted)
            Button("Use a normal connection instead") { model.setHideIP(false) }.font(.footnote)
        case let .failed(message):
            Text("Tor could not connect").font(.headline)
            Text(message).font(.footnote).multilineTextAlignment(.center).foregroundStyle(theme.muted)
            Button("Try again") { model.tor.retry() }.buttonStyle(.borderedProminent)
            Button("Use a normal connection instead") { model.setHideIP(false) }.font(.footnote)
        case .unavailable:
            Text("This build has no Tor").font(.headline)
            Text("Hide my IP needs the version of Karrot with Tor built in.").font(.footnote)
                .multilineTextAlignment(.center).foregroundStyle(theme.muted)
            Button("Use a normal connection") { model.setHideIP(false) }.buttonStyle(.borderedProminent)
        case .ready:
            EmptyView()
        }
    }
}

struct ToastView: View {
    @Environment(BrowserModel.self) private var model

    var body: some View {
        VStack {
            Spacer()
            if let text = model.toast {
                Text(text)
                    .font(.footnote.weight(.semibold))
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(model.theme.surface, in: Capsule())
                    .overlay(Capsule().stroke(model.theme.border, lineWidth: 0.5))
                    .shadow(radius: 8)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .padding(.bottom, 120)
            }
        }
        .animation(.spring(duration: 0.35, bounce: 0.3), value: model.toast)
        .allowsHitTesting(false)
    }
}
