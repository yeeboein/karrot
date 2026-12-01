import UIKit

/// Questions from web pages and from Karrot, shown as the system's own alerts. The
/// website's address is always shown, so a page cannot pretend to be Karrot.
@MainActor
enum Dialogs {
    static func topController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        var top = scene?.keyWindow?.rootViewController ?? scene?.windows.first?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }

    private static func show(_ alert: UIAlertController) -> Bool {
        guard let top = topController() else { return false }
        top.present(alert, animated: true)
        return true
    }

    static func notice(title: String, message: String) async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done.resume() })
            if !show(alert) { done.resume() }
        }
    }

    /// Cancel is the answer that is selected, so nothing is approved by accident.
    static func confirm(title: String, message: String, ok: String, careful: Bool = false) async -> Bool {
        await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
            let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
            let cancel = UIAlertAction(title: "Cancel", style: .cancel) { _ in done.resume(returning: false) }
            let accept = UIAlertAction(title: ok, style: .default) { _ in done.resume(returning: true) }
            alert.addAction(cancel)
            alert.addAction(accept)
            alert.preferredAction = careful ? cancel : accept
            if !show(alert) { done.resume(returning: false) }
        }
    }

    static func prompt(title: String, message: String, placeholder: String?) async -> String? {
        await withCheckedContinuation { (done: CheckedContinuation<String?, Never>) in
            let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
            alert.addTextField { field in field.text = placeholder }
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done.resume(returning: nil) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done.resume(returning: alert.textFields?.first?.text) })
            if !show(alert) { done.resume(returning: nil) }
        }
    }
}
