import Cocoa
import QuartzCore
import WebKit
import AuthenticationServices
import ImageIO
import UniformTypeIdentifiers
#if canImport(Sparkle)
import Sparkle
#endif

enum WeChatClipboardImage {
    static let maximumBytes = 30 * 1024 * 1024

    static func localPath(_ reference: String) -> String? {
        guard reference.utf8.count <= 4096, reference.rangeOfCharacter(from: .newlines) == nil,
              !reference.contains("\0") else { return nil }
        if reference.hasPrefix("/") { return reference }
        guard let url = URL(string: reference), url.isFileURL, url.host == nil || url.host == "" || url.host == "localhost",
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else { return nil }
        return url.path
    }

    static func fileURL(reference: String, clipboard: String?, root: URL) -> URL? {
        guard let path = localPath(reference), let clipboard, localPath(clipboard) == path,
              path.hasPrefix(root.path + "/") else { return nil }
        let relative = String(path.dropFirst(root.path.count + 1))
        let parts = relative.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count >= 4, parts[1] == "temp", parts[2] == "RWTemp",
              parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }) else { return nil }
        let url = root.resolvingSymlinksInPath().appendingPathComponent(relative)
        guard url.resolvingSymlinksInPath().path == url.path else { return nil }
        return url
    }

    static func read(_ url: URL) -> [String: String]? {
        let descriptor = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        guard descriptor >= 0 else { return nil }
        let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer { try? handle.close() }
        var info = stat()
        guard fstat(descriptor, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
              info.st_size > 0, info.st_size <= maximumBytes,
              let data = try? handle.read(upToCount: maximumBytes + 1), !data.isEmpty, data.count <= maximumBytes,
              let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0,
              let type = CGImageSourceGetType(source), let mime = UTType(type as String)?.preferredMIMEType,
              ["image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif",
               "image/tiff", "image/bmp", "image/avif"].contains(mime) else { return nil }
        return ["filename": url.lastPathComponent, "mime": mime, "base64": data.base64EncodedString()]
    }
}

/// An external capture link opens an editable draft in the signed-in workspace.
struct MacCaptureLink {
    let id = UUID()
    let text: String
    let address: String?

    init?(url: URL) {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "tormie", parts.host == "capture", parts.path.isEmpty,
              parts.user == nil, parts.password == nil, parts.port == nil, parts.fragment == nil,
              let items = parts.queryItems else { return nil }
        var values = [String: String]()
        for item in items {
            guard ["mode", "text", "url"].contains(item.name), values[item.name] == nil,
                  let value = item.value else { return nil }
            values[item.name] = value
        }
        let text = values["text"] ?? ""
        guard values["mode"] == "write", text.utf8.count <= 16_384, !text.contains("\0") else { return nil }
        if let address = values["url"] {
            guard address.utf8.count <= 8_192, address.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
                  let target = URLComponents(string: address), ["http", "https"].contains(target.scheme?.lowercased() ?? ""),
                  let host = target.host, !host.isEmpty, target.user == nil, target.password == nil else { return nil }
        }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || values["url"] != nil else { return nil }
        self.text = text
        address = values["url"]
    }

    var payload: [String: String] {
        var result = ["id": id.uuidString.lowercased(), "text": text]
        result["url"] = address
        return result
    }
}

final class WindowDragRegion: NSView {
    override var isOpaque: Bool { false }
    override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate, NSToolbarDelegate, ASWebAuthenticationPresentationContextProviding {
    #if canImport(Sparkle)
    var macUpdater: SPUStandardUpdaterController?
    var availableMacVersion: String?
    var lastQuietMacCheck: TimeInterval?
    var quietMacCheckInFlight = false
    var reviewAfterQuietMacCheck = false
    var pendingMacUpdate: (() -> Void)?
    var preparingMacUpdate = false
    var macUpdateMayInstallOnQuit = false
    var macUpdateDeskPreparedAt: TimeInterval?
    var macUpdateHeldDesk: String?
    #endif
    var window: NSWindow!
    private weak var workspaceDragRegion: WindowDragRegion?
    private weak var workspaceSidebarMenuItem: NSMenuItem?
    private weak var refreshNotesMenuItem: NSMenuItem?
    private weak var pinMenuItem: NSMenuItem?
    private weak var shortcutPin: NSButton?
    private var notesScrollMonitor: Any?
    private static let sidebarToolbarItem = NSToolbarItem.Identifier("workspace.sidebar")
    private static let searchToolbarItem = NSToolbarItem.Identifier("workspace.search")
    private static let composeToolbarItem = NSToolbarItem.Identifier("workspace.compose")
    private static let collapseToolbarItem = NSToolbarItem.Identifier("writer.collapse")
    private static let pinToolbarItem = NSToolbarItem.Identifier("writer.pin")
    private lazy var writingToolbar: NSToolbar = {
        let toolbar = NSToolbar(identifier: "TormieWriter")
        toolbar.delegate = self
        return toolbar
    }()
    private lazy var workspaceToolbar: NSToolbar = {
        let toolbar = NSToolbar(identifier: "TormieWorkspace")
        toolbar.delegate = self
        return toolbar
    }()
    var webView: WKWebView!
    let nativeLifecycleSecret=UUID().uuidString+UUID().uuidString
    var helper: Process?
    var origin: URL?
    var output = Data()
    var remoteService: URL?
    var workspaceKey = "signed-out"
    private let deviceCaptions = MacDeviceCaptions()
    var nativeEpoch = 0
    var workspaceGeneration = 0
    var authentication: ASWebAuthenticationSession?
    weak var authenticationWindow: NSWindow?
    var authenticationID: UUID?
    let recordWindows = RecordWindows()
    var pendingRecordLinks = PendingRecordLinks()
    private var pendingCaptureLinks: [MacCaptureLink] = []
    private var pendingTerminalPanel = false
    var showingTerminalPanel = false
    var recordWindowOwner: RecordWindowOwner { RecordWindowOwner(key: workspaceKey, generation: workspaceGeneration) }
    var activeShareSave: NSSavePanel?
    var activeShare: ShareCardActivity?
    var activePicker: NSOpenPanel?
    lazy var workspaceServices = NativeWorkspaceServices(currentWorkspace: { [weak self] in self?.workspaceKey ?? "signed-out" }, openRecord: { [weak self] source in
        guard let data=try? JSONSerialization.data(withJSONObject:source), let json=String(data:data,encoding:.utf8) else { return }
        self?.webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tormie-reminder-open',{detail:"+json+"}))")
    })
    var regularFrame: NSRect?
    var lastWindowState = ""
    private lazy var deviceDefaults: UserDefaults = {
        if let namespace = ProcessInfo.processInfo.environment["TORMIE_SESSION_NAMESPACE"],
           let isolated = UserDefaults(suiteName: "com.cubxxw.tormie.keyboard." + namespace) { return isolated }
        return .standard
    }()
    private lazy var shortcuts = MacShortcuts(defaults: deviceDefaults)
    private var shortcutItems: [MacShortcut: NSMenuItem] = [:]
    private lazy var floatingCapture: FloatingCapture = {
        let control = FloatingCapture(defaults: deviceDefaults)
        control.onCapture = { [weak self] action in
            guard let self, self.keyboardWorkspaceReady, self.recordWindowOwner.isReady,
                  self.capturePanel == nil, !self.shortcuts.editing else { return }
            self.showShortcutCapture(action, floating: true)
        }
        return control
    }()
    private enum FloatingSession { case text, voice, review }
    private var floating: FloatingSession?
    private var compactVoice: Bool { floating == .voice }
    private var captionsBelow = false
    private static let voiceControlsHeight: CGFloat = 60
    private static let maxCaptionHeight: CGFloat = 180
    private var capturePanel: NSPanel? {
        didSet { updateFloatingCapture() }
    }
    private func updateFloatingCapture() {
        floatingCapture.setAvailable(keyboardWorkspaceReady && capturePanel == nil && recordWindowOwner.isReady)
    }
    private var captureHost: NSView?
    private var returnApp: NSRunningApplication?
    private var workspaceWasVisible = false
    private var keyboardWorkspaceReady = false { didSet { updateFloatingCapture() } }

    private var quickNoteActive = false
    private var writerReturn: (level: NSWindow.Level, behavior: NSWindow.CollectionBehavior, autosave: String)?
    private var pendingWriter: ((Bool) -> Void)?
    private var companionFrame: (session: String, original: NSRect, expanded: NSRect)?
    private var companionManuallyResized = false
    private var resolvingCommandW = false
    var isCompact: Bool { window != nil && window.frame.width <= 600 && window.frame.height <= 480 }


    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        if let iconURL = Bundle.main.url(forResource: "Tormie", withExtension: "icns") ?? Bundle.main.url(forResource: "TormieIcon", withExtension: "png"), let icon = NSImage(contentsOf: iconURL) { NSApp.applicationIconImage = icon }
        guard InstallationLifecycle.prepareLaunch() else { return }
        buildMenu()
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "tormie")
        config.userContentController.addUserScript(WKUserScript(source: "window.tormieSidebarPreferences = true",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if #available(macOS 26.0, *) {
            config.userContentController.addUserScript(WKUserScript(source: "window.tormieDeviceCaptions = true",
                injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        webView = WorkspaceWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = false
        notesScrollMonitor = NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { [weak self] event in
            self?.sendNotesScroll(event)
            return event
        }
        let available = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1440, height: 900)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: min(1200, available.width - 80), height: min(820, available.height - 70)), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = "Tormie"
        window.isReleasedWhenClosed = false
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = true
        window.backgroundColor = .windowBackgroundColor
        window.minSize = NSSize(width: 380, height: 280)
        let root = NSView(frame: window.contentView?.bounds ?? NSRect(x: 0, y: 0, width: 1200, height: 820))
        webView.frame = root.bounds; webView.autoresizingMask = [.width, .height]
        root.addSubview(webView)
        let drag = WindowDragRegion(frame: NSRect(x: 200, y: root.bounds.height - 44, width: max(0, root.bounds.width - 306), height: 44))
        drag.autoresizingMask = [.width, .minYMargin]
        root.addSubview(drag)
        workspaceDragRegion = drag
        window.contentView = root
        window.delegate = self
        window.setFrameAutosaveName("TormieCaptureWindow")
        if !window.setFrameUsingName("TormieCaptureWindow") { window.center() }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        configureShortcuts()
        startHelper()
        // Launch Services may deliver the URL before the app has a window.
        if pendingTerminalPanel {
            pendingTerminalPanel = false
            DispatchQueue.main.async { [weak self] in self?.installTerminalCommand() }
        }
    }

    private func setWorkspaceToolbar(enabled: Bool) {
        guard let window, (window.toolbar != nil) != enabled else { return }
        if enabled {
            window.titlebarAppearsTransparent = false
            window.styleMask.remove(.fullSizeContentView)
            window.toolbarStyle = .unifiedCompact
            window.titlebarSeparatorStyle = .automatic
            window.toolbar = quickNoteActive ? writingToolbar : workspaceToolbar
        } else {
            window.toolbar = nil
            window.styleMask.insert(.fullSizeContentView)
            window.titlebarAppearsTransparent = true
            window.titlebarSeparatorStyle = .automatic
        }
        window.isMovableByWindowBackground = !enabled
        workspaceDragRegion?.isHidden = enabled
        refreshWorkspaceToolbar()
    }

    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        if toolbar === writingToolbar { return [Self.sidebarToolbarItem, .flexibleSpace, Self.collapseToolbarItem, Self.pinToolbarItem] }
        return [Self.sidebarToolbarItem, .flexibleSpace, Self.searchToolbarItem, Self.composeToolbarItem]
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        toolbarAllowedItemIdentifiers(toolbar)
    }

    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier identifier: NSToolbarItem.Identifier, willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        let label: String, symbol: String, action: Selector
        switch identifier {
        case Self.sidebarToolbarItem:
            (label, symbol, action) = ("Toggle Sidebar", "sidebar.leading", #selector(toggleWorkspaceSidebar))
        case Self.searchToolbarItem:
            (label, symbol, action) = ("Search Notes", "magnifyingglass", #selector(searchWorkspaceNotes))
        case Self.composeToolbarItem:
            (label, symbol, action) = ("New Note", "square.and.pencil", #selector(composeWorkspaceNote))
        case Self.collapseToolbarItem:
            (label, symbol, action) = ("Collapse to Floating Capture", "arrow.down.right.and.arrow.up.left", #selector(collapseToCapture))
        case Self.pinToolbarItem:
            (label, symbol, action) = ("Keep on top", "pin", #selector(toggleOnTop))
        default:
            return nil
        }
        let item = NSToolbarItem(itemIdentifier: identifier)
        item.label = label
        item.paletteLabel = label
        item.toolTip = label
        item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)
        item.target = self
        item.action = action
        if identifier == Self.sidebarToolbarItem { configureWorkspaceToolbarItem(item) }
        if identifier == Self.pinToolbarItem { configurePin(item) }
        return item
    }

    private func configurePin(_ item: NSToolbarItem) {
        let pinned = window.level == .floating
        let label = pinned ? "Stop keeping on top" : "Keep on top"
        item.label = label
        item.toolTip = label
        item.image = NSImage(systemSymbolName: pinned ? "pin.fill" : "pin", accessibilityDescription: label)
    }

    private func configureWorkspaceToolbarItem(_ item: NSToolbarItem) {
        let title = quickNoteActive ? "Expand workspace" : "Toggle Sidebar"
        item.label = title
        item.paletteLabel = title
        item.toolTip = title
        item.image = NSImage(systemSymbolName: quickNoteActive ? "arrow.up.left.and.arrow.down.right" : "sidebar.leading", accessibilityDescription: title)
    }

    private func refreshWorkspaceToolbar() {
        if window.toolbar != nil {
            let toolbar = quickNoteActive ? writingToolbar : workspaceToolbar
            if window.toolbar !== toolbar { window.toolbar = toolbar }
        }
        pinMenuItem?.state = (capturePanel?.level ?? window.level) == .floating ? .on : .off
        if let item = window.toolbar?.items.first(where: { $0.itemIdentifier == Self.pinToolbarItem }) {
            configurePin(item)
        }
        workspaceSidebarMenuItem?.isEnabled = window.toolbar != nil && window.isKeyWindow && !quickNoteActive
        refreshNotesMenuItem?.isEnabled = workspaceSidebarMenuItem?.isEnabled == true
        if let item = window.toolbar?.items.first(where: { $0.itemIdentifier == Self.sidebarToolbarItem }) {
            configureWorkspaceToolbarItem(item)
        }
    }

    @objc private func collapseToCapture() {
        guard quickNoteActive, keyboardWorkspaceReady, capturePanel == nil, recordWindowOwner.isReady else { return }
        guard webView.microphoneCaptureState == .none, webView.cameraCaptureState == .none else {
            _ = windowShouldClose(window)
            return
        }
        floatingCapture.show()
        window.miniaturize(nil)
    }

    @objc private func toggleWorkspaceSidebar() {
        guard NSApp.keyWindow === window, window.toolbar != nil else { return }
        if quickNoteActive { expandWorkspace(); return }
        dispatchWorkspaceCommand("tormie-toggle-workspace-sidebar")
    }
    @objc private func searchWorkspaceNotes() { openNotesSearch() }
    @objc private func composeWorkspaceNote() { dispatchWorkspaceCommand("tormie-compose-workspace-note") }

    private func dispatchWorkspaceCommand(_ event: String) {
        guard NSApp.keyWindow === window, window.toolbar != nil else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new Event('\(event)'))", completionHandler: nil)
    }

    func applicationDidResignActive(_ notification: Notification) {
        guard floating == .text, let panel = capturePanel, panel.level != .floating,
              panel.attachedSheet == nil, activePicker == nil else { return }
        sendKeyboardEvent("tormie-close-shortcut-capture", detail: ["reason": "deactivate"])
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        #if canImport(Sparkle)
        checkMacUpdateAvailability()
        #endif
    }

    func buildMenu() {
        let main = NSMenu()
        let appRoot = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Tormie", action: #selector(about), keyEquivalent: "")
        appMenu.addItem(.separator())
        let help = NSMenu(title: "Help")
        addMacControls(to: appMenu, help: help)
        appMenu.addItem(withTitle: "Settings…", action: #selector(openSettings), keyEquivalent: ",")
        appMenu.addItem(withTitle: "Keyboard Shortcuts…", action: #selector(openKeyboardShortcuts), keyEquivalent: "").target = self
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Tormie", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appRoot.submenu = appMenu; main.addItem(appRoot)
        let editRoot = NSMenuItem(); editRoot.title = "Edit"
        let edit = NSMenu(title: "Edit")
        let undo = edit.addItem(withTitle: "Undo", action: #selector(undoEditing), keyEquivalent: "z")
        undo.target = self
        let redo = edit.addItem(withTitle: "Redo", action: #selector(redoEditing), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        redo.target = self
        edit.addItem(.separator())
        for (title, selector, key) in [("Cut", "cut:", "x"), ("Copy", "copy:", "c"), ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] { edit.addItem(withTitle: title, action: Selector(selector), keyEquivalent: key) }
        edit.addItem(.separator())
        addShortcutItem(.search, to: edit)
        addShortcutItem(.edit, to: edit)
        addShortcutItem(.save, to: edit)
        editRoot.submenu = edit; main.addItem(editRoot)
        let viewRoot = NSMenuItem(); viewRoot.title = "View"
        let viewMenu = NSMenu(title: "View")
        viewMenu.autoenablesItems = false
        let sidebar = viewMenu.addItem(withTitle: "Toggle Sidebar", action: #selector(toggleWorkspaceSidebar), keyEquivalent: "")
        sidebar.target = self; sidebar.isEnabled = false
        workspaceSidebarMenuItem = sidebar
        shortcutItems[.sidebar] = sidebar
        let refreshNotes = viewMenu.addItem(withTitle: "Sync Notes", action: #selector(syncNotes), keyEquivalent: "")
        refreshNotes.target = self; refreshNotes.isEnabled = false
        refreshNotesMenuItem = refreshNotes
        viewMenu.addItem(.separator())
        floatingCapture.install(in: viewMenu)
        viewRoot.submenu = viewMenu; main.addItem(viewRoot)
        let windowRoot = NSMenuItem(); windowRoot.title = "Window"
        let windowMenu = NSMenu(title: "Window")
        addShortcutItem(.new, to: windowMenu)
        addShortcutItem(.quick, to: windowMenu)
        addShortcutItem(.voice, to: windowMenu)
        windowMenu.addItem(withTitle: "Expand workspace", action: #selector(expandWorkspace), keyEquivalent: "")
        windowMenu.addItem(withTitle: "Medium window", action: #selector(mediumWindow), keyEquivalent: "")
        pinMenuItem = windowMenu.addItem(withTitle: "Keep on top", action: #selector(toggleOnTop), keyEquivalent: "")
        windowMenu.addItem(.separator())
        let closeOrMinimize = windowMenu.addItem(withTitle: "Close or Minimize", action: #selector(handleCommandW(_:)), keyEquivalent: "w")
        closeOrMinimize.target = self
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowRoot.submenu = windowMenu; main.addItem(windowRoot)
        let helpRoot=NSMenuItem();helpRoot.title="Help"
        let keyboard = help.addItem(withTitle: "Keyboard Shortcuts", action: #selector(openKeyboardShortcuts), keyEquivalent: "")
        keyboard.target = self
        help.addItem(withTitle:"Getting Started with Notes",action:#selector(openNotesGuide),keyEquivalent:"").target = self
        help.addItem(withTitle:"Welcome to Tormie",action:#selector(replayWelcome),keyEquivalent:"")
        help.addItem(withTitle:"Install Command Line Tool…",action:#selector(installTerminalCommand),keyEquivalent:"").target = self
        help.addItem(withTitle:"Prepare for Reinstall…",action:#selector(prepareReinstall),keyEquivalent:"")
        helpRoot.submenu=help;main.addItem(helpRoot)
        NSApp.mainMenu = main; NSApp.windowsMenu = windowMenu
    }

    private var focusedEditorWebView: WKWebView? {
        var view = NSApp.keyWindow?.firstResponder as? NSView
        while let current = view {
            if let candidate = current as? WKWebView,
               candidate === webView || recordWindows.contains(candidate, owner: recordWindowOwner) {
                return candidate
            }
            view = current.superview
        }
        return nil
    }

    func canApplyEditingHistory(redo: Bool) -> Bool {
        if focusedEditorWebView != nil { return true }
        guard let manager = NSApp.keyWindow?.firstResponder?.undoManager else { return false }
        return redo ? manager.canRedo : manager.canUndo
    }

    @objc func undoEditing() { applyEditingHistory(redo: false) }
    @objc func redoEditing() { applyEditingHistory(redo: true) }

    private func applyEditingHistory(redo: Bool) {
        guard let view = focusedEditorWebView else {
            let manager = NSApp.keyWindow?.firstResponder?.undoManager
            if redo { manager?.redo() } else { manager?.undo() }
            return
        }
        let command = redo ? "redo" : "undo"
        // The rich writer owns its history. Plain fields keep WebKit's undo manager.
        view.evaluateJavaScript("""
            (() => {
                const input = document.activeElement;
                if (!input?.isContentEditable && !input?.matches('textarea:not(:read-only), input:not(:read-only)')) return;
                if (input.dispatchEvent(new CustomEvent('tormie-edit-history', {detail: '\(command)', bubbles: true, cancelable: true}))) {
                    document.execCommand('\(command)');
                }
            })()
            """, completionHandler: nil)
    }

    private func addShortcutItem(_ action: MacShortcut, to menu: NSMenu) {
        let item = menu.addItem(withTitle: action.title, action: #selector(runShortcutItem(_:)), keyEquivalent: "")
        item.target = self
        item.representedObject = action.rawValue
        shortcutItems[action] = item
    }

    private func configureShortcuts() {
        shortcuts.canHandleLocal = { [weak self] in
            guard let self, let key = NSApp.keyWindow else { return false }
            return key === self.window || key === self.capturePanel
        }
        shortcuts.onAction = { [weak self] in self?.runShortcut($0) }
        shortcuts.onChange = { [weak self] in self?.refreshShortcutItems() }
        shortcuts.onEscape = { [weak self] in
            guard let self, let panel = self.capturePanel, NSApp.keyWindow === panel else { return false }
            self.sendKeyboardEvent("tormie-close-shortcut-capture", detail: ["reason": "escape"])
            return true
        }
        shortcuts.onChord = { [weak self] chord in
            self?.sendKeyboardEvent("tormie-shortcut-chord", detail: ["code": Int(chord.code),
                "modifiers": Int(chord.modifiers), "key": chord.key, "keys": chord.symbols])
        }
        shortcuts.start()
        refreshShortcutItems()
    }

    private func refreshShortcutItems() {
        for (action, item) in shortcutItems {
            let binding = shortcuts.binding(action)
            item.title = action.global && binding.enabled
                ? action.title + "    " + binding.chord.symbols.joined() : action.title
            item.keyEquivalent = !action.global && binding.enabled ? binding.chord.menuKey : ""
            item.keyEquivalentModifierMask = binding.chord.menuModifiers
        }
    }

    private func sendKeyboardEvent(_ name: String, detail: [String: Any] = [:], completion: ((Bool) -> Void)? = nil) {
        guard let webView, webView.url != nil,
              let data = try? JSONSerialization.data(withJSONObject: detail),
              let json = String(data: data, encoding: .utf8) else { completion?(false); return }
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('\(name)', {detail:\(json),cancelable:true}))") { result, _ in
            completion?(result as? Bool == false)
        }
    }

    @objc private func runShortcutItem(_ item: NSMenuItem) {
        guard let name = item.representedObject as? String, let action = MacShortcut(rawValue: name),
              !shortcuts.editing else { return }
        runShortcut(action)
    }

    @objc private func openKeyboardShortcuts() {
        guard capturePanel == nil, webView?.url != nil else { return }
        window.makeKeyAndOrderFront(nil)
        sendKeyboardEvent("tormie-open-keyboard-shortcuts")
    }

    private func runShortcut(_ action: MacShortcut) {
        if action.global {
            guard keyboardWorkspaceReady, recordWindowOwner.isReady else {
                NSApp.activate(ignoringOtherApps: true)
                window.makeKeyAndOrderFront(nil)
                return
            }
            showShortcutCapture(action)
            return
        }
        if action == .sidebar { toggleWorkspaceSidebar(); return }
        if action == .search { openNotesSearch(); return }
        sendKeyboardEvent("tormie-run-shortcut", detail: ["action": action.rawValue])
    }

    private func showShortcutCapture(_ action: MacShortcut, floating: Bool = false) {
        if let capturePanel {
            if compactVoice { capturePanel.orderFrontRegardless(); return }
            NSApp.activate(ignoringOtherApps: true)
            capturePanel.makeKeyAndOrderFront(nil)
            return
        }
        // Check before reparenting the WebView. Hiding it even briefly ends
        // an active voice call and releases the microphone.
        guard let webView else { return }
        let epoch = nativeEpoch
        webView.evaluateJavaScript("!document.querySelector('dialog.live-call[open]')") { [weak self, weak webView] allowed, _ in
            guard let self, let webView, self.webView === webView,
                  self.nativeEpoch == epoch, self.capturePanel == nil,
                  self.keyboardWorkspaceReady, self.recordWindowOwner.isReady, !self.shortcuts.editing,
                  allowed as? Bool == true else { return }
            self.presentShortcutCapture(action, floating: floating)
        }
    }

    private func presentShortcutCapture(_ action: MacShortcut, floating: Bool) {
        guard let host = webView.superview else { return }
        let front = NSWorkspace.shared.frontmostApplication
        returnApp = front?.processIdentifier == ProcessInfo.processInfo.processIdentifier ? nil : front
        workspaceWasVisible = window.isVisible && !window.isMiniaturized
        self.floating = floating ? (action == .voice ? .voice : .text) : nil
        captureHost = host
        let panel = makeCapturePanel(action)
        capturePanel = panel
        webView.isHidden = true
        webView.removeFromSuperview()
        panel.contentView?.addSubview(webView)
        webView.frame = panel.contentView?.bounds ?? .zero
        window.orderOut(nil)
        if floating { floatingCapture.position(panel) } else { panel.center() }
        captionsBelow = compactVoice && (panel.screen?.visibleFrame.maxY ?? panel.frame.maxY) - panel.frame.maxY < Self.maxCaptionHeight
        if compactVoice {
            panel.orderFrontRegardless()
        } else {
            NSApp.activate(ignoringOtherApps: true)
            panel.makeKeyAndOrderFront(nil)
        }
        sendKeyboardEvent("tormie-open-shortcut-capture", detail: ["action": action.rawValue, "floating": floating, "captionsBelow": captionsBelow]) { [weak self, weak panel] accepted in
            guard let self, let panel, self.capturePanel === panel else { return }
            if !accepted {
                self.dismissShortcutCapture()
                if floating { NSSound.beep() }
                return
            }
            self.webView.isHidden = false
            if !self.compactVoice { panel.makeFirstResponder(self.webView) }
        }
    }

    private func makeCapturePanel(_ action: MacShortcut) -> NSPanel {
        let size = compactVoice ? NSSize(width: 306, height: Self.voiceControlsHeight) : NSSize(width: 420, height: action == .voice ? 270 : 214)
        let panel = NSPanel(contentRect: NSRect(origin: .zero, size: size),
                            styleMask: compactVoice ? [.borderless, .nonactivatingPanel] : [.titled, .closable, .resizable],
                            backing: .buffered, defer: false)
        panel.title = action == .voice ? "Voice Note" : "Quick Note"
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
        panel.delegate = self
        if floating == .voice || floating == .review {
            panel.level = .floating
            panel.collectionBehavior = Self.floatingBehavior
        }
        if floating != nil { panel.hidesOnDeactivate = false }
        if compactVoice {
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.hasShadow = true
            panel.contentView?.wantsLayer = true
            panel.contentView?.layer?.cornerRadius = 22
            panel.contentView?.layer?.masksToBounds = true
            return panel
        }
        panel.contentMinSize = NSSize(width: 336, height: 178)
        let accessory = NSTitlebarAccessoryViewController()
        accessory.layoutAttribute = .right
        let pin = NSButton(image: NSImage(systemSymbolName: "pin", accessibilityDescription: "Keep on top")!, target: self, action: #selector(toggleOnTop))
        pin.isBordered = false
        pin.toolTip = "Keep on top"
        pin.frame = NSRect(x: 0, y: 0, width: 36, height: 24)
        accessory.view = pin
        panel.addTitlebarAccessoryViewController(accessory)
        shortcutPin = pin
        if panel.level == .floating {
            pin.toolTip = "Stop keeping on top"
            pin.image = NSImage(systemSymbolName: "pin.fill", accessibilityDescription: pin.toolTip)
        }
        return panel
    }

    // Grow away from the controls, so a new line never moves Finish under the pointer.
    private func fitVoiceCaptions(_ height: Double) {
        guard compactVoice, let panel = capturePanel, height.isFinite, height >= 0 else { return }
        var frame = panel.frame
        let target = Self.voiceControlsHeight + min(Self.maxCaptionHeight, ceil(height))
        guard frame.height != target else { return }
        if captionsBelow { frame.origin.y = frame.maxY - target }
        frame.size.height = target
        panel.setFrame(frame, display: true)
    }

    // Keep the same mounted draft when permission, recovery or saving needs attention.
    private func expandVoiceCapture() {
        guard compactVoice, let previous = capturePanel else { return }
        floating = .review
        let panel = makeCapturePanel(.voice)
        capturePanel = panel
        webView.removeFromSuperview()
        panel.contentView?.addSubview(webView)
        webView.frame = panel.contentView?.bounds ?? .zero
        webView.isHidden = false
        previous.delegate = nil
        previous.orderOut(nil)
        floatingCapture.position(panel)
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        panel.makeFirstResponder(webView)
    }

    private func dismissShortcutCapture() {
        guard let panel = capturePanel, let host = captureHost else { return }
        let front = returnApp
        let passive = compactVoice
        let keepCollapsed = floating != nil && !workspaceWasVisible
        floating = nil
        capturePanel = nil; captureHost = nil; returnApp = nil; shortcutPin = nil
        refreshWorkspaceToolbar()
        webView.removeFromSuperview()
        webView.frame = host.bounds
        host.addSubview(webView, positioned: .below, relativeTo: workspaceDragRegion)
        webView.isHidden = false
        panel.orderOut(nil)
        panel.delegate = nil
        if passive && (front != nil || !NSApp.isActive || keepCollapsed) {
            if workspaceWasVisible { window.orderBack(nil) }
        } else if let front, !front.isTerminated {
            if workspaceWasVisible { window.orderBack(nil) }
            if NSApp.isActive { front.activate(options: []) }
        } else if NSApp.isActive && !keepCollapsed {
            if window.isMiniaturized { window.deminiaturize(nil) }
            window.makeKeyAndOrderFront(nil)
            window.makeFirstResponder(webView)
        } else if workspaceWasVisible {
            window.orderBack(nil)
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if sender === window, webView.microphoneCaptureState != .none || webView.cameraCaptureState != .none {
            let alert = NSAlert()
            alert.messageText = "Finish or cancel recording before closing this window."
            alert.beginSheetModal(for: sender)
            return false
        }
        guard sender === capturePanel else { return true }
        sendKeyboardEvent("tormie-close-shortcut-capture")
        return false
    }

    @objc private func handleCommandW(_ sender: Any?) {
        if let event = NSApp.currentEvent, event.type == .keyDown, event.isARepeat { return }
        guard let target = NSApp.keyWindow else { return }
        guard target === window else {
            target.performClose(sender)
            return
        }
        guard !resolvingCommandW else { return }
        guard webView.url != nil else {
            target.performMiniaturize(sender)
            return
        }
        resolvingCommandW = true
        webView.evaluateJavaScript("window.dispatchEvent(new Event('tormie-command-w', { cancelable: true }))") { [weak self, weak target] result, _ in
            guard let self else { return }
            self.resolvingCommandW = false
            guard result as? Bool == true, let target, NSApp.isActive, target.isKeyWindow else { return }
            target.performMiniaturize(nil)
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        guard let window, capturePanel == nil, !window.isVisible || window.isMiniaturized else { return true }
        if window.isMiniaturized {
            guard !sender.windows.contains(where: { $0 !== floatingCapture.panel && $0.isVisible && !$0.isMiniaturized }) else { return true }
            window.deminiaturize(nil)
        }
        window.makeKeyAndOrderFront(nil)
        return false
    }

    @objc func replayWelcome() { window.makeKeyAndOrderFront(nil); webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tormie-replay-welcome'))") }
    @objc private func openNotesGuide() {
        guard keyboardWorkspaceReady, capturePanel == nil else { return }
        window.makeKeyAndOrderFront(nil)
        if quickNoteActive { setWindowMode("expand", focus: false) }
        sendKeyboardEvent("tormie-open-notes-guide")
    }
    @objc func prepareReinstall() { window.makeKeyAndOrderFront(nil); webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tormie-prepare-reinstall'))") }
    @objc func quickNote() { setWindowMode("quick", focus: true) }
    @objc func openSettings() {
        window.makeKeyAndOrderFront(nil)
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tormie-open-settings'))", completionHandler: nil)
    }
    var canOpenNotesSearch: Bool { NSApp.keyWindow === window && webView?.url != nil }
    @objc func openNotesSearch() {
        guard canOpenNotesSearch else { return }
        focusWorkspaceKeyboard()
        webView.evaluateJavaScript("window.dispatchEvent(new Event('tormie-open-notes-search'))", completionHandler: nil)
    }
    @objc private func syncNotes() {
        guard NSApp.keyWindow === window, !quickNoteActive else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new Event('tormie-refresh-notes'))", completionHandler: nil)
    }

    private func sendNotesScroll(_ event: NSEvent) {
        guard event.window === window, window.isKeyWindow, !quickNoteActive, webView.url != nil,
              event.hasPreciseScrollingDeltas, event.momentumPhase.isEmpty else { return }
        let phase: String
        switch event.phase {
        case .began: phase = "begin"
        case .changed: phase = "change"
        case .ended: phase = "end"
        case .cancelled: phase = "cancel"
        default: return
        }
        let point = webView.convert(event.locationInWindow, from: nil)
        if phase == "begin" && !webView.bounds.contains(point) { return }
        let zoom = webView.pageZoom
        let x = point.x / zoom
        let y = (webView.isFlipped ? point.y : webView.bounds.height - point.y) / zoom
        let dx = event.scrollingDeltaX, dy = event.scrollingDeltaY
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tormie-notes-scroll',{detail:{phase:'\(phase)',x:\(x),y:\(y),dx:\(dx),dy:\(dy)}}))", completionHandler: nil)
    }
    private func focusWorkspaceKeyboard() {
        let responder = window.firstResponder as? NSView
        if responder !== webView && responder?.isDescendant(of: webView) != true {
            window.makeFirstResponder(webView)
        }
    }
    @objc func expandWorkspace() { setWindowMode("expand", focus: true) }
    @objc func mediumWindow() { setWindowMode("medium", focus: true) }
    @objc func toggleOnTop() {
        guard let panel = capturePanel else { setWindowMode("pin", focus: false); return }
        let pinned = panel.level != .floating
        panel.hidesOnDeactivate = !pinned && floating == nil
        panel.level = pinned ? .floating : .normal
        panel.collectionBehavior = pinned ? Self.floatingBehavior : [.moveToActiveSpace, .fullScreenAuxiliary]
        let label = pinned ? "Stop keeping on top" : "Keep on top"
        shortcutPin?.toolTip = label
        shortcutPin?.image = NSImage(systemSymbolName: pinned ? "pin.fill" : "pin", accessibilityDescription: label)
        refreshWorkspaceToolbar()
    }

    private static let floatingBehavior: NSWindow.CollectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .canJoinAllApplications]

    func windowDidExitFullScreen(_ notification: Notification) {
        guard notification.object as? NSWindow === window else { return }
        finishWriterTransition(true)
    }

    func windowDidFailToExitFullScreen(_ window: NSWindow) {
        guard window === self.window else { return }
        finishWriterTransition(false)
    }

    private func finishWriterTransition(_ ready: Bool) {
        let present = pendingWriter
        pendingWriter = nil
        present?(ready)
    }

    // Only borrow space on the current display, leaving other windows untouched.
    private func freeCompanionSpace(_ strip: NSRect) -> Bool {
        guard let top = NSScreen.screens.first?.frame.maxY,
              let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return false }
        let area = CGRect(x: strip.minX, y: top - strip.maxY, width: strip.width, height: strip.height)
        for item in windows where item[kCGWindowLayer as String] as? Int == 0 {
            guard item[kCGWindowNumber as String] as? Int != window.windowNumber,
                  (item[kCGWindowAlpha as String] as? Double ?? 1) > 0,
                  let bounds = item[kCGWindowBounds as String] as? [String: Any],
                  let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { continue }
            // Ignore background windows already substantially underneath Notes.
            // Allow for a small overlap between two windows placed side by side.
            if rect.minX >= area.minX - 32 && area.intersects(rect) { return false }
        }
        return true
    }

    private func setCompanionWindow(session: String, opening: Bool, width: CGFloat, done: @escaping (Bool) -> Void) {
        let frame = window.frame
        let target: NSRect
        if opening {
            guard companionFrame == nil, !companionManuallyResized, !quickNoteActive,
                  window.isKeyWindow, !window.inLiveResize, !window.isZoomed, !window.styleMask.contains(.fullScreen),
                  let screen = window.screen, (320...520).contains(width) else { done(false); return }
            let visible = screen.visibleFrame
            // Leave tiled, snapped and edge-aligned windows where the user put them.
            let strip = NSRect(x: frame.maxX, y: frame.minY, width: width, height: frame.height)
            guard visible.contains(strip), visible.maxX - strip.maxX >= 8,
                  visible.height - frame.height > 24,
                  !(frame.minX - visible.minX <= 16 && (frame.maxY >= visible.maxY - 16 || frame.minY <= visible.minY + 16)),
                  freeCompanionSpace(strip) else { done(false); return }
            target = frame.union(strip)
            companionFrame = (session, frame, target)
        } else {
            guard let saved = companionFrame, saved.session == session else { done(false); return }
            companionFrame = nil
            guard !window.inLiveResize, !window.styleMask.contains(.fullScreen), frame == saved.expanded else { done(false); return }
            target = saved.original
        }
        if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            window.setFrame(target, display: true)
            done(true)
        } else {
            NSAnimationContext.runAnimationGroup { context in
                context.duration = opening ? 0.22 : 0.18
                context.timingFunction = CAMediaTimingFunction(name: .easeOut)
                window.animator().setFrame(target, display: true)
            } completionHandler: { done(true) }
        }
    }

    // AppKit also sends live resize notifications for our own frame animation.
    // A different final frame means the user took control of the window.
    func windowDidEndLiveResize(_ notification: Notification) {
        guard notification.object as? NSWindow === window,
              let saved = companionFrame, window.frame != saved.expanded else { return }
        companionFrame = nil
        companionManuallyResized = true
    }

    func setWindowMode(_ action: String, focus: Bool) {
        guard capturePanel == nil else { return }
        let enteringWriter = action == "floatWriter"
        let compact = enteringWriter || action == "quick"
        if action != "pin" { companionFrame = nil }
        if action == "pin" {
            window.level = window.level == .floating ? .normal : .floating
            if let saved = writerReturn {
                window.collectionBehavior = window.level == .floating ? Self.floatingBehavior : saved.behavior
            }
            refreshWorkspaceToolbar()
        }
        else {
            let screen = window.screen?.visibleFrame ?? NSScreen.main!.visibleFrame
            var target: NSRect
            if compact {
                if !quickNoteActive { regularFrame = window.frame }
                if enteringWriter {
                    if writerReturn == nil {
                        writerReturn = (window.level, window.collectionBehavior, window.frameAutosaveName)
                        // Keep the last full workspace frame if the app quits in the small window.
                        window.setFrameAutosaveName("")
                    }
                    window.level = .floating
                    window.collectionBehavior = Self.floatingBehavior
                    target = NSRect(x: screen.maxX - 436, y: screen.maxY - 320, width: 420, height: 308)
                } else {
                    target = NSRect(x: window.frame.maxX - 420, y: window.frame.maxY - 340, width: 420, height: 340)
                }
            } else if action == "medium" {
                if !quickNoteActive { regularFrame = window.frame }
                target = NSRect(x: window.frame.midX - 410, y: window.frame.maxY - min(760, screen.height), width: 820, height: min(760, screen.height))
            } else {
                target = regularFrame ?? NSRect(x: screen.midX - min(1200, screen.width - 50) / 2, y: screen.midY - min(820, screen.height - 50) / 2, width: min(1200, screen.width - 50), height: min(820, screen.height - 50))
            }
            target.size.width = min(target.width, screen.width); target.size.height = min(target.height, screen.height)
            target.origin.x = min(max(target.minX, screen.minX), screen.maxX - target.width)
            target.origin.y = min(max(target.minY, screen.minY), screen.maxY - target.height)
            // Let Notes remember the full-width reading position before Quick Note reflows it.
            if compact && !quickNoteActive {
                quickNoteActive = true
                refreshWorkspaceToolbar()
                reportWindow(force: true)
            }
            if !compact, let saved = writerReturn {
                window.level = saved.level
                window.collectionBehavior = saved.behavior
            }
            window.setFrame(target, display: true, animate: !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
            if !compact, let saved = writerReturn {
                writerReturn = nil
                if !saved.autosave.isEmpty { window.setFrameAutosaveName(saved.autosave) }
            }
            quickNoteActive = compact
            refreshWorkspaceToolbar()
            if quickNoteActive && focus {
                window.makeKeyAndOrderFront(nil)
                focusWorkspaceKeyboard()
            }
        }
        reportWindow(focus: focus, force: true)
    }
    func reportWindow(focus: Bool = false, force: Bool = false) {
        let state = "\(isCompact)-\(quickNoteActive)-\(window.level == .floating)"
        guard force || state != lastWindowState else { return }; lastWindowState = state
        let object: [String: Any] = ["compact": isCompact, "quickNote": quickNoteActive, "pinned": window.level == .floating, "focusCapture": focus]
        if let data = try? JSONSerialization.data(withJSONObject: object), let text = String(data: data, encoding: .utf8) {
            webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tormie-window-state',{detail:" + text + "}));", completionHandler: nil)
        }
    }
    func windowDidResize(_ notification: Notification) { reportWindow() }
    func windowDidBecomeKey(_ notification: Notification) {
        refreshWorkspaceToolbar()
        if let sender = notification.object as? NSWindow, sender === window {
            sendKeyboardEvent("tormie-keyboard-workspace-visible")
        }
    }
    func windowDidResignKey(_ notification: Notification) { workspaceSidebarMenuItem?.isEnabled = false; refreshNotesMenuItem?.isEnabled = false }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if webView === self.webView {
            if let saved = companionFrame, window.frame == saved.expanded {
                window.setFrame(saved.original, display: true)
            }
            companionFrame = nil
            keyboardWorkspaceReady = false
            setWorkspaceToolbar(enabled: false)
        }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === self.webView {
            reportWindow(force: true)
            #if canImport(Sparkle)
            reportMacUpdate()
            #endif
        } else { recordWindows.reportState(for: webView, owner: recordWindowOwner) }
    }

    @objc func about() {
        guard let commit = Bundle.main.object(forInfoDictionaryKey: "TormieSourceCommit") as? String else {
            NSApp.orderFrontStandardAboutPanel(nil)
            return
        }
        let dirty = Bundle.main.object(forInfoDictionaryKey: "TormieSourceDirty") as? Bool == true
        let source = "Source " + String(commit.prefix(12)) + (dirty ? " (local changes)" : "")
        NSApp.orderFrontStandardAboutPanel(options: [.credits: NSAttributedString(string: source)])
    }

    func startHelper() {
        guard let resource = Bundle.main.resourceURL,
              let bytes = try? Data(contentsOf: resource.appendingPathComponent("runtime.json")),
              let packagedSettings = try? JSONSerialization.jsonObject(with: bytes) as? [String: String],
              let configuredNode = packagedSettings["node"] else { fail("The local runtime could not be found. Install a fresh Tormie download; your desk is kept."); return }
        let settings=packagedSettings.merging(InstallationLifecycle.preservedRuntimeSettings()){_,kept in kept}
        let node = configuredNode.hasPrefix("/") ? configuredNode : resource.appendingPathComponent(configuredNode).path
        guard FileManager.default.isExecutableFile(atPath: node) else { fail("The bundled runtime is unavailable. Install a fresh Tormie download; your desk is kept."); return }
        let pi = optionalExecutable("pi", settings: settings)
        let process = Process(); process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [resource.appendingPathComponent("prototype/server.mjs").path]
        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = resource.deletingLastPathComponent().appendingPathComponent("MacOS").path + ":" + FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/bin").path + ":" + URL(fileURLWithPath: node).deletingLastPathComponent().path + ":" + URL(fileURLWithPath: pi.isEmpty ? "/usr/bin/pi" : pi).deletingLastPathComponent().path + ":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
        environment["TORMIE_PI_BIN"] = pi
        for kind in ["codex", "claude"] {
            let executable = optionalExecutable(kind, settings: settings)
            if !executable.isEmpty { environment["TORMIE_\(kind.uppercased())_BIN"] = executable }
        }
        if let model = settings["piModelKey"], environment["TORMIE_PI_MODEL_KEY"] == nil { environment["TORMIE_PI_MODEL_KEY"] = model }
        environment["PI_TELEMETRY"] = "0"
        environment["TORMIE_NATIVE_SECRET"] = nativeLifecycleSecret
        if let dataRoot = settings["data"], environment["TORMIE_PROTO_DATA"] == nil { environment["TORMIE_PROTO_DATA"] = dataRoot }
        if let namespace = settings["sessionNamespace"], environment["TORMIE_SESSION_NAMESPACE"] == nil { environment["TORMIE_SESSION_NAMESPACE"] = namespace }
        environment["TORMIE_KEYCHAIN_HELPER"] = resource.appendingPathComponent("TormieSessionVault").path
        if let service = environment["TORMIE_SERVICE_URL"] ?? settings["service"] { environment["TORMIE_SERVICE_URL"] = service; remoteService = URL(string: service) }
        process.environment = environment
        let pipe = Pipe(); process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { return }
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.output.append(data)
                while let range = self.output.range(of: Data([10])) {
                    let line = self.output.subdata(in: 0..<range.lowerBound)
                    self.output.removeSubrange(0...range.lowerBound)
                    if let row = try? JSONSerialization.jsonObject(with: line) as? [String: Any], let ready = row["ready"] as? Bool, ready, let text = row["url"] as? String, let url = URL(string: text), url.host == "127.0.0.1" {
                        self.origin = url
                        self.openPendingRecordLinks()
                        let query = [URLQueryItem(name: "native", value: "1")]
                        self.webView.load(URLRequest(url: url.appendingPathComponent("/").appending(queryItems: query)))
                    }
                }
            }
        }
        process.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async { if NSApp.isRunning, self?.origin == nil { self?.fail("The local connection did not start. Your saved originals remain in Tormie’s data folder.") } }
        }
        do { try process.run(); helper = process } catch { fail("The bundled runtime could not start. Your saved desk has not been removed.") }
    }

    func optionalExecutable(_ name: String, settings: [String: String]) -> String {
        let fm=FileManager.default,env=ProcessInfo.processInfo.environment,home=fm.homeDirectoryForCurrentUser.path
        var candidates=[env["TORMIE_"+name.uppercased()+"_BIN"],settings[name]].compactMap{$0}.filter{!$0.isEmpty}
        let paths=(env["PATH"] ?? "").split(separator:":").map(String.init)+[home+"/.local/bin",home+"/.bun/bin","/opt/homebrew/bin","/usr/local/bin"]
        candidates += paths.map{$0+"/"+name}
        let nvm=home+"/.nvm/versions/node"
        candidates += ((try? fm.contentsOfDirectory(atPath:nvm)) ?? []).sorted{ $0.compare($1,options:.numeric) == .orderedDescending }.map{nvm+"/"+$0+"/bin/"+name}
        return candidates.first{fm.isExecutableFile(atPath:$0)} ?? ""
    }

    func fail(_ text: String) { let alert = NSAlert(); alert.messageText = "Tormie couldn’t open"; alert.informativeText = text; alert.runModal() }

    func isCurrentWebView(_ source: WKWebView, owner: RecordWindowOwner) -> Bool {
        owner == recordWindowOwner && (source === webView || recordWindows.contains(source, owner: owner))
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        if TerminalIntegration.requestsPanel(urls) {
            if window == nil { pendingTerminalPanel = true }
            else { installTerminalCommand() }
            return
        }
        // ASWebAuthenticationSession continues to own auth-callback URLs.
        var receivedCapture = false
        for url in urls {
            if let capture = MacCaptureLink(url: url), pendingCaptureLinks.count < 16 {
                pendingCaptureLinks.append(capture)
                receivedCapture = true
            } else if let target = RecordWindowTarget(deepLink: url) {
                pendingRecordLinks.enqueue(target, owner: recordWindowOwner.isReady ? recordWindowOwner : nil)
            }
        }
        if receivedCapture {
            if window?.isMiniaturized == true { window.deminiaturize(nil) }
            window?.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            webView?.evaluateJavaScript("window.dispatchEvent(new Event('tormie-capture-link-ready'))", completionHandler: nil)
        }
        openPendingRecordLinks()
    }

    func openPendingRecordLinks() {
        guard origin != nil, recordWindowOwner.isReady else { return }
        let owner = recordWindowOwner, epoch = nativeEpoch
        for target in pendingRecordLinks.take(readyOwner: owner) {
            openRecordWindow(target, floating: false, owner: owner, epoch: epoch) { _ in }
        }
    }

    func openRecordWindow(_ target: RecordWindowTarget, floating: Bool, owner: RecordWindowOwner, epoch: Int, replacing reader: WKWebView? = nil, isCurrent: @escaping () -> Bool = { true }, completion: @escaping ([String: Any]) -> Void) {
        // An inaccessible, deleted, foreign or unknown revision never creates a
        // window, even if a syntactically valid deep link names it.
        scopedRequest("api/records/" + target.recordID + "/card", key: owner.key, epoch: epoch, query: [URLQueryItem(name: "version", value: String(target.version))]) { row in
            guard isCurrent(), owner == self.recordWindowOwner, epoch == self.nativeEpoch else { completion(["cancelled": true]); return }
            guard let record = row?["record"] as? [String: Any], let id = record["id"] as? String,
                  let version = record["version"], let exact = RecordWindowTarget(recordID: id, version: version), exact == target,
                  let origin = self.origin else {
                completion(["error": "This saved version is unavailable in the current workspace."]); return
            }
            let opened: Bool
            if let reader {
                opened = self.recordWindows.advance(reader, to: target, owner: owner, origin: origin)
            } else {
                opened = self.recordWindows.open(target, owner: owner, origin: origin, floating: floating, mainWebView: self.webView, handler: self, navigationDelegate: self, uiDelegate: self) != nil
            }
            guard opened else {
                completion(["error": "This saved version is unavailable in the current workspace."]); return
            }
            completion(["ok": true, "floating": floating])
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let sender = message.webView, let source = message.frameInfo.request.url,
              source.scheme == "http", source.host == origin?.host, source.port == origin?.port,
              let body = message.body as? [String: Any], let id = body["id"] as? String, let kind = body["kind"] as? String else { return }
        #if canImport(Sparkle)
        if kind == "reviewMacUpdate" {
            guard sender === webView, NSApp.isActive,
                  availableMacVersion != nil || pendingMacUpdate != nil else {
                reply(id, values: ["ok": false], to: sender); return
            }
            checkForMacUpdates(nil)
            reply(id, values: ["ok": true], to: sender)
            return
        }
        #endif
        if kind == "workspaceChanged" {
            guard sender === webView, let key = body["workspaceKey"] as? String, !key.isEmpty,
                  let generation = body["generation"] as? Int, generation >= 0 else { return }
            if workspaceKey != key || workspaceGeneration != generation {
                dismissShortcutCapture()
                pendingWriter = nil
                if writerReturn != nil { setWindowMode("expand", focus: false) }
                keyboardWorkspaceReady = false
                shortcuts.editing = false
                setWorkspaceToolbar(enabled: false)
                if recordWindowOwner.isReady {
                    pendingRecordLinks.invalidate()
                    pendingCaptureLinks.removeAll()
                }
                deviceCaptions.reset()
                workspaceServices.invalidate(workspace: workspaceKey); nativeEpoch += 1
                activeShareSave?.cancel(nil); activeShare?.cancel(); activeShare = nil; activePicker?.cancel(nil)
                authentication?.cancel(); authentication = nil; authenticationWindow = nil; authenticationID = nil
            }
            workspaceKey = key; workspaceGeneration = generation
            recordWindows.replaceOwner(recordWindowOwner)
            openPendingRecordLinks()
            return
        }
        guard let key = body["workspaceKey"] as? String, key == workspaceKey,
              body["generation"] as? Int == workspaceGeneration, isCurrentWebView(sender, owner: recordWindowOwner) else {
            reply(id, values: ["cancelled": true], to: sender); return
        }
        if kind == "installationWorkspaceReady" {
            if sender === webView { InstallationLifecycle.markWorkspaceReady() }
            return
        }
        let epoch = nativeEpoch, owner = recordWindowOwner
        let document = sender.url
        let isCurrent = { self.nativeEpoch == epoch && self.isCurrentWebView(sender, owner: owner) && sender.url == document }
        let respond: ([String: Any]) -> Void = { values in
            guard isCurrent() else { return }
            self.reply(id, values: values, to: sender)
        }
        if kind == "sidebarPreferences" {
            guard sender === webView, owner.isReady else { respond(["cancelled": true]); return }
            // The local helper has a new port on launch. Only stable workspace keys
            // belong in defaults. The generation check above rejects stale writers.
            let navigationKey = "SidebarNavigation.v1." + key
            let geometryKey = "SidebarGeometry.v1"
            if let value = body["geometry"] as? [String: Any],
               let width = value["width"] as? Double, (180...360).contains(width),
               let collapsed = value["collapsed"] as? Bool {
                deviceDefaults.set(["width": width, "collapsed": collapsed] as [String: Any], forKey: geometryKey)
            } else if let value = body["navigation"] as? [String: Any],
                      let order = value["order"] as? [String], let pinned = value["pinned"] as? [String],
                      order.count <= 64, pinned.count <= 64,
                      (order + pinned).allSatisfy({ $0.range(of: "^[a-z-]{1,40}$", options: .regularExpression) != nil }) {
                let folded = value["calendarFolded"] as? Bool ?? false
                deviceDefaults.set(["order": order, "pinned": pinned, "calendarFolded": folded] as [String: Any], forKey: navigationKey)
            } else if body["geometry"] == nil && body["navigation"] == nil {
                respond(["ok": true, "geometry": deviceDefaults.dictionary(forKey: geometryKey) ?? [:],
                         "navigation": deviceDefaults.dictionary(forKey: navigationKey) ?? [:]])
                return
            } else { respond(["ok": false]); return }
            respond(["ok": true])
            return
        }
        if kind == "discussionWindow" {
            guard sender === webView, owner.isReady,
                  let session = body["session"] as? String, UUID(uuidString: session) != nil,
                  let opening = body["opening"] as? Bool,
                  let width = body["width"] as? Double else { respond(["ok": false]); return }
            setCompanionWindow(session: session, opening: opening, width: width) { changed in
                respond(["ok": changed])
            }
            return
        }
        if kind == "acpAdapter" {
            guard sender === webView, owner.isReady, NSApp.isActive, sender.window?.isKeyWindow == true,
                  let adapter = body["adapter"] as? String, let operation = body["operation"] as? String,
                  ["open","install"].contains(operation) else { respond(["cancelled":true]); return }
            let names = ["codex-acp":"Codex","claude-agent-acp":"Claude Code","pi-acp":"Pi"]
            var input: [String:Any] = ["id":adapter]
            let name: String
            if adapter == "custom", operation == "open" {
                let picker = NSOpenPanel()
                picker.canChooseDirectories = false
                picker.allowsMultipleSelection = false
                picker.prompt = "Choose Agent"
                picker.message = "Choose a trusted executable that speaks ACP over standard input and output."
                guard picker.runModal() == .OK, let file = picker.url?.resolvingSymlinksInPath(), isCurrent() else {
                    respond(["cancelled":true]); return
                }
                name = file.lastPathComponent
                input["path"] = file.path
            } else if let known = names[adapter] {
                name = known
            } else { respond(["cancelled":true]); return }
            func confirm(_ input: [String:Any]) {
                guard isCurrent(), NSApp.isActive, sender.window?.isKeyWindow == true else { respond(["cancelled":true]); return }
                let alert = NSAlert()
                let install = operation == "install"
                alert.messageText = install ? "Install the " + name + " adapter?" : "Start a separate chat with " + name + "?"
                let location = input["path"].map { String(describing:$0) + "\n\n" } ?? ""
                alert.informativeText = install
                    ? "Tormie will download a pinned ACP adapter and its dependencies from npm for this Mac. The Agent will not start until you connect."
                    : location + "Only run software you trust. The Agent runs with your Mac account’s access and may use its own tools, sign-in and provider. Tormie will not attach your notes or existing conversation."
                alert.addButton(withTitle:install ? "Install" : "Start Chat")
                alert.addButton(withTitle:"Cancel").keyEquivalent = "\u{1b}"
                guard alert.runModal() == .alertFirstButtonReturn, isCurrent() else { respond(["cancelled":true]); return }
                self.trustedRequest("acp",action:operation,body:input,key:key,epoch:epoch,completion:respond)
            }
            if operation == "open" && adapter != "custom" {
                trustedRequest("acp",action:"resolve",body:input,key:key,epoch:epoch) { row in
                    guard let path = row["path"] as? String else {
                        respond(["error":row["error"] as? String ?? "Agent unavailable. Check its installation."])
                        return
                    }
                    confirm(["id":adapter,"path":path])
                }
            } else { confirm(input) }
            return
        }
        if kind == "deviceCaptions" {
            guard sender === webView, owner.isReady else { respond(["ok": false]); return }
            if body["operation"] as? String == "finish" {
                deviceCaptions.finish(body, reply: respond)
                return
            }
            respond(deviceCaptions.handle(body))
            return
        }
        if kind == "pendingCaptureLink" {
            guard sender === webView, owner.isReady, let draft = pendingCaptureLinks.first else {
                respond(["ok": true]); return
            }
            let returnToWorkspace = !quickNoteActive
            if returnToWorkspace { setWindowMode("quick", focus: false) }
            respond(["ok": true, "draft": draft.payload, "returnToWorkspace": returnToWorkspace])
            return
        }
        if kind == "acknowledgeCaptureLink" {
            guard sender === webView, owner.isReady, let draft = pendingCaptureLinks.first,
                  body["draftID"] as? String == draft.id.uuidString.lowercased() else {
                respond(["ok": false]); return
            }
            pendingCaptureLinks.removeFirst()
            respond(["ok": true])
            return
        }
        if kind == "keyboardShortcuts" {
            guard sender === webView else { respond(["ok": false]); return }
            var error: String?
            switch body["operation"] as? String {
            case "ready":
                keyboardWorkspaceReady = owner.isReady
            case "dismissGuide":
                if owner.isReady && NSApp.isActive && window.isKeyWindow {
                    deviceDefaults.set(true, forKey: "NotesGettingStartedDismissed.v1")
                }
            case "record":
                shortcuts.editing = body["active"] as? Bool == true && NSApp.isActive
            case "capture":
                if NSApp.isActive, let value = body["action"] as? String, let action = MacShortcut(rawValue: value), action.global {
                    runShortcut(action)
                }
            case "microphoneSettings":
                if NSApp.isActive, capturePanel != nil,
                   let settings = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
                    NSWorkspace.shared.open(settings)
                }
            case "fitVoiceCaptions":
                if let height = body["height"] as? Double { fitVoiceCaptions(height) }
                respond(["ok": true])
                return
            case "reviewFloatingVoice":
                expandVoiceCapture()
            case "dismissCapture":
                let notify = floating != nil && body["saved"] as? Bool == true
                dismissShortcutCapture()
                if notify { floatingCapture.confirmSave() }
            case "reset":
                if NSApp.isActive { shortcuts.reset() }
            case "update":
                if NSApp.isActive, let raw = body["action"] as? String, let action = MacShortcut(rawValue: raw),
                   let code = body["code"] as? Int, (0...127).contains(code),
                   let rawModifiers = body["modifiers"] as? Int, let modifiers = UInt32(exactly: rawModifiers),
                   let key = body["key"] as? String, let enabled = body["enabled"] as? Bool {
                    error = shortcuts.update(action, to: .init(chord: .init(code, modifiers, key), enabled: enabled))
                } else { error = "Open Tormie to change this shortcut." }
            default: break
            }
            var result: [String: Any] = ["shortcuts": shortcuts.state(),
                "canPresent": keyboardWorkspaceReady && NSApp.isActive && window.isVisible && window.isKeyWindow &&
                    !deviceDefaults.bool(forKey: "NotesGettingStartedDismissed.v1")]
            if let error { result["error"] = error }
            respond(result)
            return
        }
        if kind == "workspaceToolbar" {
            guard sender === webView, let enabled = body["enabled"] as? Bool, !enabled || owner.isReady else {
                respond(["ok": false]); return
            }
            setWorkspaceToolbar(enabled: enabled)
            respond(["ok": true, "noteActions": enabled])
            return
        }
        if kind == "readPastedWeChatImage" {
            let error = ["error": "This WeChat image could not be opened. Copy it again in WeChat, or save it and attach the file."]
            guard sender === webView, owner.isReady, NSApp.isActive, sender.window?.isKeyWindow == true,
                  let reference = body["reference"] as? String else { respond(error); return }
            let root = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
                "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files", isDirectory: true)
            let pasteboard = NSPasteboard.general
            let url = [pasteboard.string(forType: .string), pasteboard.string(forType: .fileURL)]
                .lazy.compactMap { WeChatClipboardImage.fileURL(reference: reference, clipboard: $0, root: root) }.first
            guard let url else { respond(error); return }
            DispatchQueue.global(qos: .userInitiated).async {
                let image = WeChatClipboardImage.read(url)
                DispatchQueue.main.async { respond(image ?? error) }
            }
            return
        }
        if sender === self.webView, handleLifecycle(kind,body:body,key:key,epoch:epoch,isCurrent:isCurrent,respond:respond) { return }
        scopedRequest("api/account/context", key: key, epoch: epoch) { context in
            guard isCurrent(), context != nil else { respond(["cancelled": true]); return }
            if kind == "openRecordWindow" {
                guard let id = body["recordID"] as? String, let version = body["version"],
                      let target = RecordWindowTarget(recordID: id, version: version), let floating = body["floating"] as? Bool else {
                    respond(["error": "The saved version is invalid."]); return
                }
                self.openRecordWindow(target, floating: floating, owner: owner, epoch: epoch, replacing: body["afterEdit"] as? Bool == true ? sender : nil, isCurrent: isCurrent, completion: respond)
            } else if kind == "getRecordWindowState" {
                if let floating = self.recordWindows.floatingState(for: sender, owner: owner) {
                    if let height = body["readingHeight"] as? NSNumber {
                        self.recordWindows.fitReader(sender, owner: owner, height: CGFloat(height.doubleValue))
                    }
                    respond(["ok": true, "floating": floating])
                } else { respond(["error": "Only a record window can read its floating state."]) }
            } else if kind == "setRecordFloating", let floating = body["floating"] as? Bool {
                respond(self.recordWindows.setFloating(floating, for: sender, owner: owner) ? ["ok": true, "floating": floating] : ["error": "Only a record window can change its floating state."])
            } else if kind == "closeRecordWindow" {
                // Send the acknowledgement before retiring the child view.
                if self.recordWindows.contains(sender, owner: owner) { respond(["ok": true]); self.recordWindows.close(sender, owner: owner) }
                else { respond(["error": "Only a record window can close itself."]) }
            } else if kind == "location" {
                self.workspaceServices.location(resolvePlace:body["resolvePlace"] as? Bool == true,isCurrent:{isCurrent()}) { respond($0) }
            } else if kind == "openCalendar" {
                guard let title = body["title"] as? String, !title.isEmpty,
                      let from = body["start"] as? String, let to = body["end"] as? String,
                      let start = try? Date(from, strategy: .iso8601.time(includingFractionalSeconds: true)),
                      let end = try? Date(to, strategy: .iso8601.time(includingFractionalSeconds: true)),
                      end > start, isCurrent() else { respond(["error":"Choose a title, start and end."]); return }
                CalendarImport.open(title: title, start: start, end: end) { ok in
                    respond(ok ? ["ok":true] : ["error":"Calendar could not open this event."])
                }
            } else if kind == "scheduleReminder" {
                self.workspaceServices.schedule(body,workspace:key,isCurrent:{isCurrent()}) { respond($0) }
            } else if kind == "cancelReminder", let reminder=body["reminderId"] as? String, UUID(uuidString:reminder) != nil {
                self.workspaceServices.cancelReminder(reminder,workspace:key); respond(["ok":true])
            } else if kind == "openExternal", let value=body["url"] as? String, let url=URL(string:value), url.scheme == "https", url.user == nil, url.password == nil {
                NSWorkspace.shared.open(url); respond(["ok":true])
            } else if kind == "window", sender === self.webView, body["action"] as? String == "floatWriter" {
                guard owner.isReady, self.capturePanel == nil, !self.quickNoteActive, self.pendingWriter == nil else {
                    respond(["ok": false]); return
                }
                let present = { [weak self] (ready: Bool) in
                    guard let self, ready, isCurrent(), self.capturePanel == nil else { respond(["cancelled": true]); return }
                    self.setWindowMode("floatWriter", focus: true)
                    respond(["ok": true, "compact": self.isCompact, "pinned": self.window.level == .floating])
                }
                if self.window.styleMask.contains(.fullScreen) {
                    self.pendingWriter = present
                    self.window.toggleFullScreen(nil)
                } else { present(true) }
            } else if kind == "window", sender === self.webView, let action = body["action"] as? String, ["quick", "expand", "pin"].contains(action) {
                self.setWindowMode(action, focus: action != "pin")
                respond(["ok": true, "compact": self.isCompact, "pinned": self.window.level == .floating])
            } else if kind == "checkSharePhoto" {
                guard let encoded = body["jpeg"] as? String, encoded.utf8.count <= 8 * 1024 * 1024 else {
                    respond(["error": "Photo unavailable."]); return
                }
                DispatchQueue.global(qos: .userInitiated).async {
                    let recognized = SharePhotoReview.words(encoded)
                    DispatchQueue.main.async {
                        guard isCurrent() else { respond(["cancelled": true]); return }
                        if let recognized { respond(["text": recognized]) }
                        else { respond(["error": "Check this photo manually."]) }
                    }
                }
            } else if kind == "saveOriginal" {
                guard let base64=body["base64"] as? String,let filename=body["filename"] as? String,
                      let payload=OriginalFilePayload(base64:base64,filename:filename) else { respond(["error":"The original file could not be prepared."]);return }
                let panel=NSSavePanel();self.activeShareSave?.cancel(nil);self.activeShareSave=panel
                panel.nameFieldStringValue=payload.filename;panel.canCreateDirectories=true
                panel.beginSheetModal(for:sender.window ?? self.window) { result in
                    if self.activeShareSave === panel { self.activeShareSave=nil }
                    guard isCurrent(),result == .OK,let destination=panel.url else { respond(["cancelled":true]);return }
                    self.scopedRequest("api/account/context",key:key,epoch:epoch) { confirmed in
                        guard isCurrent(), confirmed != nil else { respond(["cancelled":true]);return }
                        do { try payload.data.write(to:destination,options:.atomic);respond(["ok":true]) }
                        catch { respond(["error":"The original could not be saved. Try another location."]) }
                    }
                }
            } else if kind == "shareCard" || kind == "saveShareCard" || kind == "copyShareCard" {
                guard let base64 = body["pngBase64"] as? String, let filename = body["filename"] as? String,
                      let payload = ShareCardPayload(base64: base64, filename: filename) else {
                    respond(["error": "The card image is unavailable. Prepare it again."]); return
                }
                if kind == "copyShareCard" {
                    guard isCurrent() else { respond(["cancelled": true]); return }
                    respond(payload.copy(to: .general) ? ["ok": true] : ["error": "The image could not be copied."])
                } else if kind == "saveShareCard" {
                    let panel = NSSavePanel(); self.activeShareSave?.cancel(nil); self.activeShareSave = panel
                    panel.nameFieldStringValue = payload.filename; panel.allowedContentTypes = [.png]
                    panel.canCreateDirectories = true
                    panel.beginSheetModal(for: sender.window ?? self.window) { result in
                        if self.activeShareSave === panel { self.activeShareSave = nil }
                        guard isCurrent(), result == .OK, let destination = panel.url else {
                            respond(["cancelled": true]); return
                        }
                        self.scopedRequest("api/account/context", key: key, epoch: epoch) { confirmed in
                            guard isCurrent(), confirmed != nil else { respond(["cancelled": true]); return }
                            do { try payload.data.write(to: destination, options: .atomic); respond(["ok": true]) }
                            catch { respond(["error": "The image could not be saved. Try another location."]) }
                        }
                    }
                } else {
                    self.activeShare?.cancel()
                    do {
                        let activity = try ShareCardActivity(payload: payload) { cancelled, error in
                            self.activeShare = nil
                            guard isCurrent() else { respond(["cancelled": true]); return }
                            if let error = error { respond(["error": error]) }
                            else { respond(cancelled ? ["cancelled": true] : ["ok": true]) }
                        }
                        self.activeShare = activity; activity.show(in: sender)
                    } catch { respond(["error": "The image could not be prepared. Try again."]) }
                }
            } else if kind == "chooseFolder" || kind == "chooseSkill" {
                let picker = NSOpenPanel(); self.activePicker = picker
                picker.canChooseDirectories = kind == "chooseFolder"; picker.canChooseFiles = kind == "chooseSkill"; picker.allowsMultipleSelection = false
                picker.prompt = kind == "chooseFolder" ? "Use workspace" : "Add Skill"
                picker.message = kind == "chooseFolder" ? "Pi can read and create files within the folder you choose." : "Choose the SKILL.md file to make available to this Agent."
                picker.beginSheetModal(for: sender.window ?? self.window) { result in
                    if self.activePicker === picker { self.activePicker = nil }
                    guard isCurrent() else { return }
                    self.scopedRequest("api/account/context", key: key, epoch: epoch) { confirmed in
                        guard isCurrent(), confirmed != nil else { return }
                        respond(result == .OK && picker.url != nil ? ["path": picker.url!.path] : [:])
                    }
                }
            } else if kind == "reveal", let artifact = body["artifactId"] as? String, UUID(uuidString: artifact) != nil {
                self.scopedRequest("api/artifacts/" + artifact, key: key, epoch: epoch) { row in
                    guard isCurrent(), let path = row?["localPath"] as? String else { respond(["error": "File unavailable"]); return }
                    NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
                    respond(["ok": true])
                }
            } else if kind == "oauth", let text = body["url"] as? String, let url = URL(string: text), let remote = self.remoteService,
                      url.scheme == remote.scheme, url.host == remote.host, url.port == remote.port,
                      ["/api/v1/auth/apple/start", "/api/v1/auth/google/start", "/api/v1/auth/link/native/start"].contains(url.path),
                      url.user == nil, url.password == nil, url.fragment == nil {
                self.authentication?.cancel()
                self.authenticationWindow = sender.window
                let authenticationID = UUID(); self.authenticationID = authenticationID
                let next = ASWebAuthenticationSession(url: url, callbackURLScheme: "tormie") { callback, _ in
                    DispatchQueue.main.async {
                        guard isCurrent(), self.authenticationID == authenticationID else { return }
                        self.authentication = nil; self.authenticationID = nil; self.authenticationWindow = nil
                        guard let callback = callback, callback.scheme == "tormie", callback.host == "auth-callback", callback.user == nil, callback.password == nil,
                              let parts = URLComponents(url: callback, resolvingAgainstBaseURL: false),
                              let codes = parts.queryItems?.filter({ $0.name == "code" }), codes.count == 1,
                              let code = codes[0].value, !code.isEmpty, code.count < 4096 else { respond(["cancelled": true]); return }
                        respond(["code": code])
                    }
                }
                next.presentationContextProvider = self; next.prefersEphemeralWebBrowserSession = true; self.authentication = next
                if !next.start() { self.authentication = nil; self.authenticationID = nil; self.authenticationWindow = nil; respond(["cancelled": true]) }
            } else { respond(["error": "Unsupported action"]) }
        }
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor securityOrigin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        guard frame.isMainFrame, securityOrigin.protocol == "http", securityOrigin.host == origin?.host, securityOrigin.port == origin?.port, recordWindowOwner.isReady, isCurrentWebView(webView, owner: recordWindowOwner) else { decisionHandler(.deny); return }
        decisionHandler(type == .microphone ? .grant : .prompt)
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, frame.request.url?.scheme == "http", frame.request.url?.host == origin?.host, frame.request.url?.port == origin?.port, recordWindowOwner.isReady, isCurrentWebView(webView, owner: recordWindowOwner) else { completionHandler(nil); return }
        let epoch=nativeEpoch,key=workspaceKey,owner=recordWindowOwner,picker=NSOpenPanel(); activePicker=picker
        picker.canChooseFiles=true;picker.canChooseDirectories=false;picker.allowsMultipleSelection=parameters.allowsMultipleSelection
        picker.beginSheetModal(for:webView.window ?? window) { result in
            if self.activePicker === picker { self.activePicker=nil }
            completionHandler(result == .OK && self.nativeEpoch == epoch && self.workspaceKey == key && self.isCurrentWebView(webView, owner: owner) ? picker.urls : nil)
        }
    }
    func scopedRequest(_ path: String, key: String, epoch: Int, query: [URLQueryItem] = [], completion: @escaping ([String: Any]?) -> Void) {
        guard let origin = origin else { completion(nil); return }
        let generation = workspaceGeneration
        webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { cookies in
            guard self.nativeEpoch == epoch, self.workspaceKey == key, self.workspaceGeneration == generation,
                  var components = URLComponents(url: origin.appendingPathComponent(path), resolvingAgainstBaseURL: false) else { completion(nil); return }
            components.queryItems = query.isEmpty ? nil : query
            guard let url = components.url else { completion(nil); return }
            var request = URLRequest(url: url)
            request.allHTTPHeaderFields = HTTPCookie.requestHeaderFields(with: cookies.filter { $0.domain == "127.0.0.1" })
            request.setValue(key, forHTTPHeaderField: "X-Tormie-Workspace")
            request.setValue(String(generation), forHTTPHeaderField: "X-Tormie-Epoch")
            URLSession.shared.dataTask(with: request) { data, response, _ in
                DispatchQueue.main.async {
                    guard self.nativeEpoch == epoch, self.workspaceKey == key, self.workspaceGeneration == generation, let data = data, (response as? HTTPURLResponse)?.statusCode == 200,
                          let row = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { completion(nil); return }
                    completion(row)
                }
            }.resume()
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { authenticationWindow ?? window }

    func reply(_ id: String, values: [String: Any], to recipient: WKWebView) {
        var object = values; object["id"] = id
        guard let data = try? JSONSerialization.data(withJSONObject: object), let json = String(data: data, encoding: .utf8) else { return }
        recipient.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tormie-native-result',{detail:" + json + "}));", completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        // Library previews and readers use sandboxed srcdoc frames. Keep them
        // local to the main workspace and out of the native navigation path.
        if navigationAction.targetFrame?.isMainFrame == false {
            // WKNavigationAction can report an empty path for opaque about: URLs.
            let document = url.absoluteString.prefix { $0 != "#" }
            let localDocument = document == "about:srcdoc" || document == "about:blank"
            decisionHandler(webView === self.webView && localDocument ? .allow : .cancel)
            return
        }
        guard navigationAction.sourceFrame.isMainFrame else { decisionHandler(.cancel); return }
        if url.host == origin?.host && url.port == origin?.port && url.scheme == "http" {
            if webView === self.webView { decisionHandler(.allow) }
            else if let target = recordWindows.target(for: webView, owner: recordWindowOwner), let origin = origin,
                    let expected = target.documentURL(origin: origin, owner: recordWindowOwner), url == expected { decisionHandler(.allow) }
            else { decisionHandler(.cancel) }
        }
        else { if navigationAction.navigationType == .linkActivated && ["https", "http"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }; decisionHandler(.cancel) }
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if InstallationLifecycle.isInstalling { return .terminateCancel }
        #if canImport(Sparkle)
        return macUpdateTerminationReply(sender)
        #else
        return .terminateNow
        #endif
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationWillTerminate(_ notification: Notification) { if let notesScrollMonitor { NSEvent.removeMonitor(notesScrollMonitor) }; authentication?.cancel(); activeShareSave?.cancel(nil); activeShare?.cancel(); activePicker?.cancel(nil); recordWindows.closeAll(); helper?.terminate() }
}

// Only a user-selected title and interval leave Tormie. Calendar handles
// destination selection and confirmation without giving us access to its store.
private enum CalendarImport {
    static func open(title: String, start: Date, end: Date, completion: @escaping (Bool) -> Void) {
        guard let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.iCal") else {
            completion(false); return
        }
        let date = ISO8601DateFormatter()
        func stamp(_ time: Date) -> String {
            date.string(from: time).replacingOccurrences(of: "-", with: "").replacingOccurrences(of: ":", with: "")
        }
        let safe = title.components(separatedBy: .controlCharacters.union(.newlines)).joined(separator: " ")
            .replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: ",", with: "\\,").replacingOccurrences(of: ";", with: "\\;")
        var summary = "SUMMARY:", bytes = summary.utf8.count
        for ch in safe.unicodeScalars {
            let size = ch.utf8.count
            if bytes + size > 75 { summary += "\r\n "; bytes = 1 }
            summary.unicodeScalars.append(ch); bytes += size
        }
        let uid = UUID().uuidString
        let body = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Tormie//Schedule//EN","BEGIN:VEVENT",
                    "UID:\(uid)@tormie","DTSTAMP:"+stamp(Date()),"DTSTART:"+stamp(start),"DTEND:"+stamp(end),
                    summary,"END:VEVENT","END:VCALENDAR",""].joined(separator: "\r\n")
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(uid, isDirectory: true)
        let url = dir.appendingPathComponent("Tormie.ics")
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            try Data(body.utf8).write(to: url, options: .atomic)
            NSWorkspace.shared.open([url], withApplicationAt: app, configuration: .init()) { _, error in
                DispatchQueue.main.async {
                    completion(error == nil)
                    DispatchQueue.main.asyncAfter(deadline: .now() + 300) { try? FileManager.default.removeItem(at: dir) }
                }
            }
        } catch { try? FileManager.default.removeItem(at: dir); completion(false) }
    }
}

@main struct TormieMacApp {
    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.run()
    }
}
