import Foundation
import Observation
import WebKit

@MainActor
@Observable
final class DownloadItem: Identifiable {
    enum State: Equatable { case running, done, failed }

    let id = UUID()
    var name: String
    let host: String
    var progress = 0.0
    var state = State.running
    var fileURL: URL?
    var problem = ""
    var observation: NSKeyValueObservation?

    init(name: String, host: String) {
        self.name = name
        self.host = host
    }
}

/// Files go in Karrot's Downloads folder, which the Files app shows under "On My iPhone".
@MainActor
@Observable
final class DownloadManager {
    var items: [DownloadItem] = []
    private var byDownload: [ObjectIdentifier: DownloadItem] = [:]

    var running: Int { items.filter { $0.state == .running }.count }

    private var folder: URL {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        return base
    }

    func begin(_ download: WKDownload, host: String) {
        let item = DownloadItem(name: "Download", host: host)
        items.insert(item, at: 0)
        byDownload[ObjectIdentifier(download)] = item
        item.observation = download.progress.observe(\.fractionCompleted) { progress, _ in
            let fraction = progress.fractionCompleted
            Task { @MainActor in item.progress = fraction }
        }
    }

    /// Where a download is saved. It never replaces a file that is already there.
    func destination(for download: WKDownload, suggestedFilename: String) -> URL {
        let bad = CharacterSet(charactersIn: "/\\:*?\"<>|").union(.controlCharacters)
        var name = suggestedFilename.components(separatedBy: bad).joined(separator: "_")
            .trimmingCharacters(in: CharacterSet(charactersIn: ". ").union(.whitespaces))
        if name.isEmpty { name = "download" }
        let ext = (name as NSString).pathExtension
        let stem = (name as NSString).deletingPathExtension
        var candidate = folder.appendingPathComponent(name)
        var number = 1
        while FileManager.default.fileExists(atPath: candidate.path) {
            candidate = folder.appendingPathComponent(ext.isEmpty ? "\(stem) (\(number))" : "\(stem) (\(number)).\(ext)")
            number += 1
        }
        if let item = byDownload[ObjectIdentifier(download)] {
            item.name = candidate.lastPathComponent
            item.fileURL = candidate
        }
        return candidate
    }

    func finished(_ download: WKDownload) {
        guard let item = byDownload.removeValue(forKey: ObjectIdentifier(download)) else { return }
        item.progress = 1
        item.state = .done
        item.observation = nil
    }

    func failed(_ download: WKDownload, message: String) {
        guard let item = byDownload.removeValue(forKey: ObjectIdentifier(download)) else { return }
        item.state = .failed
        item.problem = message
        item.observation = nil
    }

    func cancel(_ item: DownloadItem) {
        if let entry = byDownload.first(where: { $0.value === item }) {
            byDownload.removeValue(forKey: entry.key)
        }
        item.state = .failed
        item.problem = "Cancelled"
        item.observation = nil
    }

    /// Takes it off the list. A saved file is never deleted here.
    func remove(_ item: DownloadItem) {
        items.removeAll { $0 === item }
    }

    func clearFinished() {
        items.removeAll { $0.state != .running }
    }
}
