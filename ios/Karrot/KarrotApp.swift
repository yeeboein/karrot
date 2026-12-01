import SwiftUI

@main
struct KarrotApp: App {
    @State private var model = BrowserModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
        }
    }
}
