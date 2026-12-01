import Foundation
import WebKit

/// Ad and tracker blocking, built from the same lists as the desktop app. WebKit applies
/// the rules inside the web engine, so blocked requests are never made.
@MainActor
final class ContentBlocker {
    static let shared = ContentBlocker()
    private var lists: [String: WKContentRuleList] = [:]

    func prepare() async {
        for name in ["adblock", "trackers"] {
            guard let url = Bundle.main.url(forResource: name, withExtension: "json"),
                  let rules = try? String(contentsOf: url, encoding: .utf8) else { continue }
            do {
                if let list = try await WKContentRuleListStore.default()
                    .compileContentRuleList(forIdentifier: "karrot-\(name)", encodedContentRuleList: rules) {
                    lists[name] = list
                }
            } catch {
                print("Could not load the \(name) rules: \(error)")
            }
        }
    }

    func apply(to controller: WKUserContentController, ads: Bool, trackers: Bool) {
        controller.removeAllContentRuleLists()
        if ads, let list = lists["adblock"] { controller.add(list) }
        if trackers, let list = lists["trackers"] { controller.add(list) }
    }
}

/// The page protections that run inside every page, as in the desktop app.
enum UserScripts {
    static func protect(seed: UInt32, tor: Bool) -> String {
        guard let url = Bundle.main.url(forResource: "protect", withExtension: "js"),
              let text = try? String(contentsOf: url, encoding: .utf8) else { return "" }
        return text
            .replacingOccurrences(of: "__SEED__", with: String(seed))
            .replacingOccurrences(of: "__TOR__", with: tor ? "true" : "false")
    }
}
