import Foundation
import SwiftUI
import UIKit

// Small helpers: colours, turning typed text into an address, cleaning links.

extension Color {
    init(hex: String) {
        var text = hex.trimmingCharacters(in: CharacterSet(charactersIn: "# "))
        if text.count == 3 { text = text.map { "\($0)\($0)" }.joined() }
        var value: UInt64 = 0
        Scanner(string: text).scanHexInt64(&value)
        self.init(.sRGB,
                  red: Double((value >> 16) & 0xFF) / 255,
                  green: Double((value >> 8) & 0xFF) / 255,
                  blue: Double(value & 0xFF) / 255,
                  opacity: 1)
    }

    /// "#rrggbb" for a colour picked in the app.
    var hexString: String {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        UIColor(self).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        return String(format: "#%02x%02x%02x", Int(red * 255), Int(green * 255), Int(blue * 255))
    }
}

func isDarkColour(hex: String) -> Bool {
    var text = hex.trimmingCharacters(in: CharacterSet(charactersIn: "# "))
    if text.count == 3 { text = text.map { "\($0)\($0)" }.joined() }
    var value: UInt64 = 0
    Scanner(string: text).scanHexInt64(&value)
    let red = Double((value >> 16) & 0xFF), green = Double((value >> 8) & 0xFF), blue = Double(value & 0xFF)
    return (0.299 * red + 0.587 * green + 0.114 * blue) < 140
}

/// Turns what is typed in the address bar into a web address or a search.
enum Address {
    private static let unreserved = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))

    static func encode(_ text: String) -> String {
        text.addingPercentEncoding(withAllowedCharacters: unreserved) ?? text
    }

    /// Addresses that are your own device or network, and onion addresses, which may use plain HTTP.
    static func isLocal(_ host: String?) -> Bool {
        guard let host = host?.lowercased() else { return false }
        return host == "localhost" || host.hasSuffix(".localhost") || host.hasPrefix("127.") ||
            host == "::1" || host == "[::1]" || host.hasSuffix(".onion")
    }

    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    static func resolve(_ input: String, template: String) -> URL? {
        let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty { return nil }
        func search() -> URL? {
            URL(string: template.replacingOccurrences(of: "%s", with: encode(value)))
        }
        let lower = value.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") {
            return URL(string: value) ?? search()
        }
        if value.rangeOfCharacter(from: .whitespacesAndNewlines) != nil { return search() }
        let authority = value.split(whereSeparator: { "/?#".contains($0) }).first.map(String.init) ?? value
        if authority.contains("@") { return search() }
        var host = authority
        if !host.hasPrefix("["), let colon = host.lastIndex(of: ":"),
           host[host.index(after: colon)...].allSatisfy({ $0.isNumber }) {
            host = String(host[..<colon])
        }
        let looksLikeHost = host.lowercased() == "localhost" ||
            matches(host, #"^\[[0-9a-f:]+\]$"#) ||
            matches(host, #"^\d{1,3}(\.\d{1,3}){3}$"#) ||
            matches(host, #"^([\p{L}\p{N}-]+\.)+(\p{L}{2,}|xn--[a-z0-9-]+)$"#)
        guard looksLikeHost else { return search() }
        let plain = host.lowercased() == "localhost" || host.hasPrefix("127.") || host.lowercased().hasSuffix(".onion")
        return URL(string: "\(plain ? "http" : "https")://\(value)") ?? search()
    }
}

/// Removes tracking parameters, such as utm_source and fbclid, from a link.
enum LinkCleaner {
    static func clean(_ url: URL, params: [String]) -> URL {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let items = parts.queryItems, !items.isEmpty else { return url }
        let kept = items.filter { item in
            let name = item.name.lowercased()
            return !params.contains { param in
                let wanted = param.lowercased()
                return wanted.hasSuffix("*") ? name.hasPrefix(String(wanted.dropLast())) : name == wanted
            }
        }
        if kept.count == items.count { return url }
        parts.queryItems = kept.isEmpty ? nil : kept
        return parts.url ?? url
    }
}

/// Links meant for another app, such as mail or a chat app. A page may only ask: the
/// person is always asked first.
enum AppLinks {
    // The browser handles these itself, or they can run things or change settings.
    private static let never: Set<String> = [
        "http", "https", "ws", "wss", "ftp", "file", "about", "data", "blob", "javascript", "vbscript",
        "view-source", "shortcuts", "workflow", "prefs", "app-settings", "itms-services", "karrot-http",
        "x-apple-reminderkit", "x-apple-helpbook", "applewebdata",
    ]

    static func scheme(of url: URL) -> String? {
        let text = url.absoluteString
        guard text.count <= 2000, let scheme = url.scheme?.lowercased(), scheme.count >= 2,
              !never.contains(scheme) else { return nil }
        let forbidden = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\"<>\\^`{|}"))
        return text.rangeOfCharacter(from: forbidden) == nil ? scheme : nil
    }
}
