import Cocoa
import WebKit
import CoreFoundation

struct RecordWindowOwner: Equatable {
    let key: String
    let generation: Int
    var isReady: Bool { !key.isEmpty && key != "signed-out" && generation >= 0 }
}

/// Exact immutable source coordinates. Neither bridge payloads nor copied links
/// may smuggle another helper address, file path, credentials or query options.
struct RecordWindowTarget: Equatable, Hashable {
    let recordID: String
    let version: Int
    private static let uuid = #"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"#
    init?(recordID: String, version: Any) {
        guard recordID.range(of: "^" + Self.uuid + "$", options: .regularExpression) != nil,
              let value = version as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(),
              value.doubleValue.isFinite, value.doubleValue >= 1, value.doubleValue <= 9_007_199_254_740_991,
              value.doubleValue.rounded(.towardZero) == value.doubleValue else { return nil }
        self.recordID = recordID.lowercased(); self.version = value.intValue
    }
    init?(deepLink: URL) {
        let expression = "^tormie://record/(" + Self.uuid + #")\?version=([1-9][0-9]*)$"#
        let text = deepLink.absoluteString
        guard text.range(of: expression, options: .regularExpression) != nil,
              let parts = URLComponents(url: deepLink, resolvingAgainstBaseURL: false),
              parts.scheme == "tormie", parts.host == "record", parts.user == nil, parts.password == nil,
              parts.port == nil, parts.fragment == nil, parts.queryItems?.count == 1,
              let raw = parts.queryItems?.first?.value, let version = Int(raw),
              version <= 9_007_199_254_740_991 else { return nil }
        self.init(recordID: String(parts.path.dropFirst()), version: version)
    }
    func documentURL(origin: URL, owner: RecordWindowOwner) -> URL? {
        guard owner.isReady, origin.scheme == "http", origin.host == "127.0.0.1", origin.port != nil,
              origin.user == nil, origin.password == nil,
              var parts = URLComponents(url: origin, resolvingAgainstBaseURL: false) else { return nil }
        parts.path = "/record-window.html"
        parts.queryItems = [URLQueryItem(name: "record", value: recordID), URLQueryItem(name: "version", value: String(version)), URLQueryItem(name: "workspace", value: owner.key), URLQueryItem(name: "epoch", value: String(owner.generation)), URLQueryItem(name: "native", value: "1")]
        parts.fragment = nil
        return parts.url
    }
}

/// A launch-time link may wait for the first ready workspace. Once bound to a
/// ready owner it can never migrate to an account selected while it was pending.
struct PendingRecordLinks {
    private var entries: [(RecordWindowTarget, RecordWindowOwner?)] = []
    mutating func enqueue(_ target: RecordWindowTarget, owner: RecordWindowOwner?) {
        guard !entries.contains(where: { $0.0 == target && $0.1 == owner }), entries.count < 32 else { return }
        entries.append((target, owner?.isReady == true ? owner : nil))
    }
    mutating func take(readyOwner: RecordWindowOwner?) -> [RecordWindowTarget] {
        guard let owner = readyOwner, owner.isReady else { return [] }
        let targets = entries.filter { $0.1 == nil || $0.1 == owner }.map { $0.0 }
        entries.removeAll()
        return targets
    }
    mutating func invalidate() { entries.removeAll() }
}

/// Each real AppKit window is bound to its exact version and workspace lease.
/// The main application retains the sole authority to replace that lease.
final class RecordWindows: NSObject, NSWindowDelegate {
    private struct Entry {
        let owner: RecordWindowOwner
        let target: RecordWindowTarget
        let window: NSWindow
        let webView: WKWebView
    }
    private var entries: [Entry] = []
    var count: Int { entries.count }
    func contains(_ webView: WKWebView, owner: RecordWindowOwner) -> Bool {
        entries.contains { $0.webView === webView && $0.owner == owner }
    }
    func target(for webView: WKWebView, owner: RecordWindowOwner) -> RecordWindowTarget? {
        entries.first { $0.webView === webView && $0.owner == owner }?.target
    }
    @discardableResult func open(_ target: RecordWindowTarget, owner: RecordWindowOwner, origin: URL, floating: Bool, mainWebView: WKWebView, handler: WKScriptMessageHandler, navigationDelegate: WKNavigationDelegate?, uiDelegate: WKUIDelegate?) -> WKWebView? {
        guard let document = target.documentURL(origin: origin, owner: owner) else { return nil }
        if let entry = entries.first(where: { $0.owner == owner && $0.target == target }) {
            entry.window.level = floating ? .floating : .normal
            entry.window.makeKeyAndOrderFront(nil)
            reportState(for: entry.webView, owner: owner)
            return entry.webView
        }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = mainWebView.configuration.websiteDataStore
        configuration.userContentController.add(handler, name: "tormie")
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = navigationDelegate; webView.uiDelegate = uiDelegate
        webView.allowsBackForwardNavigationGestures = false
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 620, height: 720), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Tormie · Original · v\(target.version)"
        window.minSize = NSSize(width: 380, height: 320)
        window.backgroundColor = NSColor(calibratedWhite: 0.98, alpha: 1)
        window.isReleasedWhenClosed = false
        window.contentView = webView; window.delegate = self
        window.level = floating ? .floating : .normal
        window.center(); window.setFrameOrigin(NSPoint(x: window.frame.minX + CGFloat(entries.count % 6) * 22, y: window.frame.minY - CGFloat(entries.count % 6) * 22))
        entries.append(Entry(owner: owner, target: target, window: window, webView: webView))
        webView.load(URLRequest(url: document))
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        return webView
    }
    func setFloating(_ floating: Bool, for webView: WKWebView, owner: RecordWindowOwner) -> Bool {
        guard let entry = entries.first(where: { $0.webView === webView && $0.owner == owner }) else { return false }
        entry.window.level = floating ? .floating : .normal
        reportState(for: webView, owner: owner)
        return true
    }
    func floatingState(for webView: WKWebView, owner: RecordWindowOwner) -> Bool? {
        guard let entry = entries.first(where: { $0.webView === webView && $0.owner == owner }) else { return nil }
        return entry.window.level == .floating
    }
    func reportState(for webView: WKWebView, owner: RecordWindowOwner) {
        guard let entry = entries.first(where: { $0.webView === webView && $0.owner == owner }) else { return }
        let floating = entry.window.level == .floating ? "true" : "false"
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tormie-record-window-state',{detail:{floating:" + floating + "}}));", completionHandler: nil)
    }
    @discardableResult func close(_ webView: WKWebView, owner: RecordWindowOwner) -> Bool {
        guard let entry = entries.first(where: { $0.webView === webView && $0.owner == owner }) else { return false }
        entry.window.close()
        return true
    }
    func replaceOwner(_ owner: RecordWindowOwner) {
        for entry in entries.filter({ $0.owner != owner }) { entry.window.close() }
    }
    func closeAll() { for entry in entries { entry.window.close() } }
    func windowWillClose(_ notification: Notification) {
        guard let window = notification.object as? NSWindow else { return }
        if let entry = entries.first(where: { $0.window === window }) {
            entry.webView.stopLoading()
            entry.webView.configuration.userContentController.removeScriptMessageHandler(forName: "tormie")
        }
        entries.removeAll { $0.window === window }
    }
}
