import Foundation
import UIKit
import WebKit

/// Decides what each page may do: where it may go, whether it may open windows, ask for
/// things or download files. One of these belongs to each tab.
@MainActor
final class TabDelegate: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private weak var model: BrowserModel?
    private weak var tab: Tab?

    init(model: BrowserModel, tab: Tab) {
        self.model = model
        self.tab = tab
    }

    // MARK: Where a page may go

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 preferences: WKWebpagePreferences) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        guard let model, let tab, let url = navigationAction.request.url else { return (.allow, preferences) }
        let settings = model.settings.value
        preferences.allowsContentJavaScript = settings.javascript
        let scheme = url.scheme?.lowercased() ?? ""
        let isMain = navigationAction.targetFrame?.isMainFrame ?? true

        // "Continue without HTTPS", from the page shown when a secure connection fails.
        if scheme == "karrot-http" {
            var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
            parts?.scheme = "http"
            if let host = parts?.host, let plain = parts?.url {
                model.httpAllowed.insert(host)
                webView.load(URLRequest(url: plain))
            }
            return (.cancel, preferences)
        }

        if !["http", "https"].contains(scheme) {
            // Pages inside pages, and the browser's own pages, are fine. Links for other apps are asked about.
            if ["about", "blob", "data", "javascript"].contains(scheme) { return (.allow, preferences) }
            if isMain { model.askToOpenApp(url, from: webView.url, tab: tab) }
            return (.cancel, preferences)
        }
        guard isMain, navigationAction.request.httpMethod == "GET" else { return (.allow, preferences) }

        // Secure connections only, unless this is your own device or you said otherwise.
        if settings.httpsOnly, scheme == "http", !Address.isLocal(url.host), !model.httpAllowed.contains(url.host ?? "") {
            var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
            parts?.scheme = "https"
            if let secure = parts?.url {
                tab.upgradedHost = url.host
                webView.load(URLRequest(url: secure))
                return (.cancel, preferences)
            }
        }
        // Tracking tags are taken off the link before the page is asked for.
        if settings.stripTrackingParams {
            let clean = LinkCleaner.clean(url, params: Defaults.shared.trackingParams)
            if clean != url {
                webView.load(URLRequest(url: clean))
                return (.cancel, preferences)
            }
        }
        return (.allow, preferences)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        if !navigationResponse.canShowMIMEType { return .download }
        if let http = navigationResponse.response as? HTTPURLResponse,
           let disposition = http.value(forHTTPHeaderField: "Content-Disposition")?.lowercased(),
           disposition.hasPrefix("attachment") {
            return .download
        }
        return .allow
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        // A page that was refused permission to open an app may ask again once you go somewhere else.
        tab?.refusedApps = false
        tab?.errorURL = nil
        tab?.hasPage = true
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(webView, error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(webView, error)
    }

    private func failed(_ webView: WKWebView, _ error: Error) {
        let problem = error as NSError
        // Pressing stop, and a page turning into a download, are not failures.
        if problem.code == NSURLErrorCancelled { return }
        if problem.domain == "WebKitErrorDomain" && problem.code == 102 { return }
        guard let tab else { return }
        let failing = (problem.userInfo[NSURLErrorFailingURLErrorKey] as? URL) ?? webView.url
        guard let failing else { return }
        tab.errorURL = failing
        tab.url = failing
        let upgraded = tab.upgradedHost != nil && tab.upgradedHost == failing.host && failing.scheme == "https"
        webView.loadHTMLString(ErrorPage.html(url: failing, problem: problem, offerHTTP: upgraded), baseURL: failing)
    }

    // MARK: Windows, questions and permissions

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let model, let tab, let url = navigationAction.request.url else { return nil }
        let isWeb = ["http", "https"].contains(url.scheme?.lowercased() ?? "")
        let chosen = navigationAction.navigationType == .linkActivated || navigationAction.navigationType == .formSubmitted
        if !isWeb { return nil }
        // A pop-up the page opened by itself, without you tapping anything.
        if model.settings.value.blockPopups && !chosen {
            model.say("Pop-up blocked: \(url.host ?? "a page")")
            return nil
        }
        model.newTab(url: url, isPrivate: tab.isPrivate)
        return nil
    }

    private func site(_ frame: WKFrameInfo) -> String {
        frame.request.url?.host ?? "This page"
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async {
        await Dialogs.notice(title: "\(site(frame)) says", message: message)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await Dialogs.confirm(title: "\(site(frame)) asks", message: message, ok: "OK")
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo) async -> String? {
        await Dialogs.prompt(title: "\(site(frame)) asks", message: prompt, placeholder: defaultText)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        // The camera and microphone are never offered while your IP address is hidden.
        (model?.settings.value.hideIP ?? true) ? .deny : .prompt
    }

    func webViewDidClose(_ webView: WKWebView) {
        if let model, let tab { model.close(tab) }
    }

    // MARK: Downloads

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        start(download, from: navigationResponse.response.url)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        start(download, from: navigationAction.request.url)
    }

    private func start(_ download: WKDownload, from url: URL?) {
        download.delegate = self
        model?.downloads.begin(download, host: url?.host ?? "")
        model?.say("Downloading…")
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String) async -> URL? {
        model?.downloads.destination(for: download, suggestedFilename: suggestedFilename)
    }

    func downloadDidFinish(_ download: WKDownload) {
        model?.downloads.finished(download)
        model?.say("Download finished")
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        model?.downloads.failed(download, message: error.localizedDescription)
        model?.say("A download failed")
    }
}

/// The page shown when a site cannot be reached.
enum ErrorPage {
    private static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
    }

    static func html(url: URL, problem: NSError, offerHTTP: Bool) -> String {
        var plain = ""
        if offerHTTP, var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            parts.scheme = "karrot-http"
            if let link = parts.url {
                plain = "<p><a class=\"go\" href=\"\(escape(link.absoluteString))\">Continue without HTTPS</a></p><p class=\"note\">Anyone on the network can read what you send to this site over plain HTTP.</p>"
            }
        }
        return """
        <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>
        body{margin:0;min-height:100vh;display:grid;place-items:center;font:17px -apple-system,system-ui,sans-serif;background:#121214;color:#f5f5f7}
        main{max-width:440px;padding:28px}
        h1{font-size:24px;margin:0 0 8px} p{line-height:1.45;color:#c8c8cf;overflow-wrap:anywhere}
        .note{font-size:14px;color:#98989f}
        .go{display:inline-block;padding:12px 20px;border-radius:99px;background:#ff7a1a;color:#fff;font-weight:600;text-decoration:none}
        </style></head><body><main>
        <h1>This page could not be opened</h1>
        <p>\(escape(url.host ?? url.absoluteString))</p>
        <p>\(escape(problem.localizedDescription))</p>
        \(plain)
        </main></body></html>
        """
    }
}
