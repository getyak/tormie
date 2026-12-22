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

/// Keep window controls in AppKit. The web reader owns the selected record
/// and checks the workspace lease again when an action is invoked.
private final class NoteTitlebar: NSTitlebarAccessoryViewController {
    private static let colors = [
        ("Ivory", 0xFCF8EE), ("White", 0xFFFFFF), ("Sage", 0xE5EFE4),
        ("Mist", 0xE6EFF9), ("Blush", 0xF9E7E2), ("Ink", 0x25292D)
    ]
    private static let preference = "noteWindowPaper"
    private weak var reader: WKWebView?
    private let pin = NSButton()
    private let palette = NSButton()
    private var selected = 0

    func install(in window: NSWindow, reader: WKWebView) {
        self.reader = reader
        layoutAttribute = .right
        let strip = NSView(frame: NSRect(x: 0, y: 0, width: 164, height: 28))
        view = strip
        let tools = [
            (palette, "paintpalette", "Background", "paper"),
            (NSButton(), "square.and.pencil", "Edit", "edit"),
            (NSButton(), "square.and.arrow.up", "Share", "share"),
            (NSButton(), "clock.arrow.circlepath", "Original and versions", "inspect"),
            (pin, "pin", "Keep on top", "float")
        ]
        for (index, tool) in tools.enumerated() {
            let (button, symbol, label, id) = tool
            button.frame = NSRect(x: index * 30, y: 0, width: 28, height: 28)
            button.autoresizingMask = [.minYMargin, .maxYMargin]
            button.identifier = NSUserInterfaceItemIdentifier(id)
            button.title = ""
            button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)
            button.imagePosition = .imageOnly
            button.toolTip = label
            button.setAccessibilityLabel(label)
            button.bezelStyle = .accessoryBarAction
            button.showsBorderOnlyWhileMouseInside = true
            button.target = self
            button.action = #selector(performTool(_:))
            strip.addSubview(button)
        }
        window.addTitlebarAccessoryViewController(self)
        let name = UserDefaults.standard.string(forKey: Self.preference)
        selected = Self.colors.firstIndex { $0.0 == name } ?? 0
        applyPaper()
        updatePin()
    }

    func updatePin() {
        let active = reader?.window?.level == .floating
        pin.image = NSImage(systemSymbolName: active ? "pin.fill" : "pin", accessibilityDescription: "Keep on top")
        pin.contentTintColor = active ? .controlAccentColor : nil
        pin.setAccessibilityValue(active)
        pin.toolTip = active ? "Stop keeping on top" : "Keep on top"
    }

    private func swatch(_ rgb: Int) -> NSImage {
        NSImage(size: NSSize(width: 18, height: 18), flipped: false) { _ in
            let circle = NSBezierPath(ovalIn: NSRect(x: 2, y: 2, width: 14, height: 14))
            Self.color(rgb).setFill()
            circle.fill()
            NSColor.labelColor.withAlphaComponent(0.35).setStroke()
            circle.stroke()
            return true
        }
    }

    private static func color(_ rgb: Int) -> NSColor {
        NSColor(srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat(rgb >> 8 & 255) / 255,
                blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }

    @objc private func performTool(_ sender: NSButton) {
        if sender === palette {
            let menu = NSMenu()
            for (index, paper) in Self.colors.enumerated() {
                let item = menu.addItem(withTitle: paper.0, action: #selector(choosePaper(_:)), keyEquivalent: "")
                item.target = self
                item.tag = index
                item.state = selected == index ? .on : .off
                item.image = swatch(paper.1)
            }
            menu.popUp(positioning: nil, at: .zero, in: palette)
        } else if let id = sender.identifier?.rawValue {
            reader?.evaluateJavaScript("document.getElementById('\(id)')?.click()")
        }
    }

    @objc private func choosePaper(_ item: NSMenuItem) {
        selected = item.tag
        UserDefaults.standard.set(Self.colors[selected].0, forKey: Self.preference)
        applyPaper()
    }

    private func applyPaper() {
        guard let reader, let window = reader.window else { return }
        let (name, rgb) = Self.colors[selected]
        let dark = name == "Ink"
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.backgroundColor = Self.color(rgb)
        reader.underPageBackgroundColor = window.backgroundColor
        palette.image = swatch(rgb)
        palette.toolTip = "Background · " + name
        let hex = String(format: "#%06X", rgb)
        let script = """
        document.documentElement.dataset.noteTitlebar = 'native';
        document.documentElement.style.setProperty('--paper', '\(hex)');
        document.documentElement.dataset.ink = '\(dark)';
        """
        let controller = reader.configuration.userContentController
        controller.removeAllUserScripts()
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if reader.url != nil { reader.evaluateJavaScript(script) }
    }
}

/// Each real AppKit window is bound to its exact version and workspace lease.
/// The main application retains the sole authority to replace that lease.
final class RecordWindows: NSObject, NSWindowDelegate {
    private struct Entry {
        let owner: RecordWindowOwner
        var target: RecordWindowTarget
        var fitOnOpen: Bool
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
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: floating ? 432 : 620, height: floating ? 384 : 720), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Tormie"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.minSize = NSSize(width: 326, height: 220)

        window.isReleasedWhenClosed = false
        window.contentView = webView; window.delegate = self
        window.level = floating ? .floating : .normal
        NoteTitlebar().install(in: window, reader: webView)
        window.center(); window.setFrameOrigin(NSPoint(x: window.frame.minX + CGFloat(entries.count % 6) * 22, y: window.frame.minY - CGFloat(entries.count % 6) * 22))
        entries.append(Entry(owner: owner, target: target, fitOnOpen: floating, window: window, webView: webView))
        webView.load(URLRequest(url: document))
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        return webView
    }
    func fitReader(_ reader: WKWebView, owner: RecordWindowOwner, height: CGFloat) {
        guard let index = entries.firstIndex(where: { $0.webView === reader && $0.owner == owner }),
              entries[index].fitOnOpen, height.isFinite, height > 0 else { return }
        entries[index].fitOnOpen = false
        let window = entries[index].window
        guard window.level == .floating, reader.bounds.size == NSSize(width: 432, height: 384),
              let screen = window.screen else { return }
        let chrome = window.frame.height - reader.bounds.height
        var frame = window.frame
        let limit = min(screen.visibleFrame.height * 0.75, frame.maxY - screen.visibleFrame.minY)
        let fitted = max(window.minSize.height, min(ceil(height) + chrome, limit))
        frame.origin.y = frame.maxY - fitted
        frame.size.height = fitted
        window.setFrame(frame, display: true)
    }

    // Only called after the helper verifies the new version. Keep this
    // window's position, paper and level, and never replace another editor.
    func advance(_ reader: WKWebView, to target: RecordWindowTarget, owner: RecordWindowOwner, origin: URL) -> Bool {
        guard let index = entries.firstIndex(where: { $0.webView === reader && $0.owner == owner }),
              entries[index].target.recordID == target.recordID,
              entries[index].target.version + 1 == target.version,
              !entries.contains(where: { $0.owner == owner && $0.target == target }),
              let url = target.documentURL(origin: origin, owner: owner) else { return false }
        entries[index].target = target
        reader.load(URLRequest(url: url))
        return true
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
        (entry.window.titlebarAccessoryViewControllers.first as? NoteTitlebar)?.updatePin()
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
