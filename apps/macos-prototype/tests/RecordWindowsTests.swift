import Cocoa
import WebKit

@main struct RecordWindowsTests {
    static func main() {
        let input = LivePCMQueue(capacitySeconds: 12)
        let packet = Data(repeating: 1, count: LivePCMQueue.packetBytes)
        for _ in 0..<20 { input.append(packet) }
        let tail = Data([7, 0])
        input.append(tail)
        input.finishInput()
        input.append(packet)
        for _ in 0..<20 { precondition(input.take() == packet) }
        precondition(input.take() == tail && input.isDrained)
        let delayed = LivePCMQueue(initialDelaySeconds: 5)
        delayed.append(packet)
        delayed.finishInput()
        precondition(delayed.take() == nil)
        try! checkWeChatImage()
        var capture = URLComponents(string: "tormie://capture")!
        capture.queryItems = [
            URLQueryItem(name: "mode", value: "write"),
            URLQueryItem(name: "text", value: "Selected 中文 + ampersand &"),
            URLQueryItem(name: "url", value: "https://example.test/reading?q=one%20two&view=all#chapter")
        ]
        let inbound = MacCaptureLink(url: capture.url!)!
        precondition(inbound.text == "Selected 中文 + ampersand &")
        precondition(inbound.address == "https://example.test/reading?q=one%20two&view=all#chapter")
        for value in [
            "tormie://capture?mode=voice&text=example", "tormie://capture?mode=write&url=file:///a",
            "tormie://capture?mode=write&text=a&text=b", "tormie://capture?mode=write&url=https://name:pass@example.test",
            "tormie://capture?mode=write&text=a#bad", "tormie://capture?mode=write&token=secret"
        ] { precondition(MacCaptureLink(url: URL(string: value)!) == nil, value) }
        let id = "12345678-1234-4234-9234-123456789abc"
        let valid = "tormie://record/\(id)?version=2"
        let target = RecordWindowTarget(deepLink: URL(string: valid)!)!
        precondition(target.recordID == id && target.version == 2)
        for value in [
            "https://record/\(id)?version=2", "tormie://foreign/\(id)?version=2",
            "tormie://record/\(id)?version=2&version=3", "tormie://record/\(id)?version=2&token=secret",
            "tormie://record/\(id)?version=2#fragment", "tormie://record:80/\(id)?version=2",
            "tormie://user@record/\(id)?version=2", "tormie://record/\(id)/?version=2",
            "tormie://record/\(id)?version=0", "tormie://record/\(id)?version=-1",
            "tormie://record/\(id)?version=01", "tormie://record/\(id)?version=1.5",
            "tormie://record/\(id)?version=9007199254740992", "tormie://record/not-a-uuid?version=1",
            "tormie://record/%31\(id.dropFirst())?version=2", "tormie://auth-callback?code=one-use"
        ] { precondition(RecordWindowTarget(deepLink: URL(string: value)!) == nil, value) }
        precondition(RecordWindowTarget(recordID: id, version: true) == nil)
        precondition(RecordWindowTarget(recordID: id, version: 1.5) == nil)
        precondition(RecordWindowTarget(recordID: id, version: "1") == nil)
        precondition(RecordWindowTarget(recordID: id, version: 1)?.version == 1)
        let owner = RecordWindowOwner(key: "synthetic-owner", generation: 4)
        let next = RecordWindowOwner(key: "synthetic-owner", generation: 5)
        var pending = PendingRecordLinks()
        pending.enqueue(target, owner: nil)
        pending.enqueue(target, owner: nil)
        precondition(pending.take(readyOwner: nil).isEmpty)
        precondition(pending.take(readyOwner: owner) == [target])
        precondition(pending.take(readyOwner: owner).isEmpty)
        pending.enqueue(target, owner: owner)
        precondition(pending.take(readyOwner: next).isEmpty)
        pending.enqueue(target, owner: owner)
        pending.invalidate()
        precondition(pending.take(readyOwner: owner).isEmpty)
        let origin = URL(string: "http://127.0.0.1:12345")!
        let document = target.documentURL(origin: origin, owner: owner)!
        let parts = URLComponents(url: document, resolvingAgainstBaseURL: false)!
        precondition(parts.path == "/record-window.html")
        precondition(Dictionary(uniqueKeysWithValues: parts.queryItems!.map { ($0.name, $0.value!) }) == ["record": id, "version": "2", "workspace": owner.key, "epoch": "4", "native": "1"])
        precondition(target.documentURL(origin: URL(string: "https://example.com")!, owner: owner) == nil)
        print("Native record link validation and pending owner lifecycle passed")
        if ProcessInfo.processInfo.environment["TORMIE_NATIVE_WINDOW_TEST"] == "1" {
            _ = NSApplication.shared
            NSApp.setActivationPolicy(.prohibited)
            checkFloatingCapture()
            let handler = Handler()
            let main = WKWebView(frame: .zero)
            let manager = RecordWindows()
            let first = manager.open(target, owner: owner, origin: origin, floating: false, mainWebView: main, handler: handler, navigationDelegate: nil, uiDelegate: nil)!
            precondition(manager.count == 1)
            precondition(first.configuration.websiteDataStore === main.configuration.websiteDataStore)
            precondition(manager.open(target, owner: owner, origin: origin, floating: false, mainWebView: main, handler: handler, navigationDelegate: nil, uiDelegate: nil) === first)
            precondition(manager.count == 1)
            precondition(manager.contains(first, owner: owner) && !manager.contains(first, owner: next))
            precondition(manager.setFloating(true, for: first, owner: owner))
            precondition(first.window?.level == .floating)
            precondition(!manager.setFloating(false, for: first, owner: next))
            manager.replaceOwner(next)
            precondition(manager.count == 0 && !manager.contains(first, owner: owner))
            let second = manager.open(target, owner: next, origin: origin, floating: false, mainWebView: main, handler: handler, navigationDelegate: nil, uiDelegate: nil)!
            precondition(manager.close(second, owner: next))
            let sheet = manager.open(target, owner: next, origin: origin, floating: true, mainWebView: main, handler: handler, navigationDelegate: nil, uiDelegate: nil)!
            let window = sheet.window!
            precondition(window.titleVisibility == .hidden && window.titlebarAppearsTransparent)
            precondition(window.titlebarAccessoryViewControllers.first?.view.subviews.count == 5)
            let top = window.frame.maxY
            manager.fitReader(sheet, owner: next, height: 245)
            precondition(window.frame.maxY == top && sheet.bounds.height == 245)
            let updated = RecordWindowTarget(recordID: target.recordID, version: target.version + 1)!
            precondition(!manager.advance(sheet, to: updated, owner: owner, origin: origin))
            precondition(manager.advance(sheet, to: updated, owner: next, origin: origin))
            precondition(manager.target(for: sheet, owner: next) == updated && sheet.window === window && window.level == .floating)
            precondition(manager.close(sheet, owner: next))
            precondition(manager.count == 0)
            precondition(!manager.close(main, owner: next))
            print("Real AppKit window deduplication, shared store, floating, close and generation retirement passed")
            if let bridgeOrigin = ProcessInfo.processInfo.environment["TORMIE_NATIVE_BRIDGE_ORIGIN"].flatMap(URL.init(string:)) {
                bridgeChecks(origin: bridgeOrigin, target: target)
            }
        }
    }
    static func checkWeChatImage() throws {
        let root = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let image = root.appendingPathComponent("synthetic/temp/RWTemp/test image.png")
        try FileManager.default.createDirectory(at: image.deletingLastPathComponent(), withIntermediateDirectories: true)
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 2, pixelsHigh: 2,
                                      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        bitmap.setColor(.red, atX: 0, y: 0)
        let bytes = bitmap.representation(using: .png, properties: [:])!
        try bytes.write(to: image)
        let pasteboard = NSPasteboard.withUniqueName()
        defer { pasteboard.releaseGlobally() }
        pasteboard.clearContents()
        precondition(pasteboard.setString(image.path, forType: .string))
        let clipboard = pasteboard.string(forType: .string)
        let resolved = WeChatClipboardImage.fileURL(reference: image.absoluteString, clipboard: clipboard, root: root)
        precondition(resolved == image)
        let result = WeChatClipboardImage.read(resolved!)
        precondition(result?["filename"] == "test image.png" && result?["mime"] == "image/png")
        precondition(result?["base64"] == bytes.base64EncodedString())
        precondition(WeChatClipboardImage.fileURL(reference: image.path, clipboard: "/unrelated", root: root) == nil)
        let traversal = root.path + "/synthetic/temp/RWTemp/../../other.png"
        precondition(WeChatClipboardImage.fileURL(reference: traversal, clipboard: traversal, root: root) == nil)
        let alias = image.deletingLastPathComponent().appendingPathComponent("alias.png")
        try FileManager.default.createSymbolicLink(at: alias, withDestinationURL: image)
        precondition(WeChatClipboardImage.fileURL(reference: alias.path, clipboard: alias.path, root: root) == nil)
        try Data("Not a PNG".utf8).write(to: image)
        precondition(WeChatClipboardImage.read(image) == nil)
        print("Native WeChat clipboard matching, image bytes and path checks passed")
    }

    static func checkFloatingCapture() {
        let area = NSRect(x: -1512, y: 33, width: 1512, height: 890)
        var anchor = CaptureAnchor()
        let size = NSSize(width: 44, height: 106)
        precondition(anchor.frame(size: size, in: area).maxX == -6)
        anchor.place(NSRect(x: -1504, y: 750, width: 44, height: 106), on: 77, in: area)
        precondition(anchor.x == 0 && anchor.display == 77)
        let smaller = NSRect(x: 0, y: 0, width: 800, height: 600)
        let restored = anchor.frame(size: NSSize(width: 420, height: 250), in: smaller)
        precondition(smaller.contains(restored) && restored.minX == 6)
        let suite = "tormie-test-" + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let control = FloatingCapture(defaults: defaults)
        let view = NSMenu(title: "View")
        control.install(in: view)
        let menu = view.items.first!.submenu!
        func choose(_ title: String) {
            menu.update()
            menu.performActionForItem(at: menu.indexOfItem(withTitle: title))
        }
        control.setAvailable(true)
        precondition(control.panel == nil)
        choose("Show Floating Capture")
        let bar = control.panel!
        precondition(bar.isVisible && !bar.canBecomeKey && !bar.hidesOnDeactivate)
        precondition(bar.level == .floating && bar.collectionBehavior.contains(.canJoinAllSpaces))
        precondition(bar.contentView!.subviews.count == 3)
        if let dir = ProcessInfo.processInfo.environment["TORMIE_EDGE_EVIDENCE"] {
            let content = bar.contentView!
            let rep = content.bitmapImageRepForCachingDisplay(in: content.bounds)!
            content.cacheDisplay(in: content.bounds, to: rep)
            try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: dir + "/bar.png"))
        }
        var actions = [MacShortcut]()
        control.onCapture = { actions.append($0) }
        for button in bar.contentView!.subviews.prefix(2) { (button as! NSButton).performClick(nil) }
        precondition(actions == [.voice, .quick])
        let first = bar.contentView!.subviews.first as! NSButton
        let point = first.convert(NSPoint(x: 15, y: 15), to: nil)
        func mouse(_ type: NSEvent.EventType, _ delta: CGFloat) -> NSEvent {
            NSEvent.mouseEvent(with: type, location: NSPoint(x: point.x + delta, y: point.y), modifierFlags: [],
                               timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: bar.windowNumber,
                               context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
        }
        let before = bar.frame
        NSApp.postEvent(mouse(.leftMouseUp, 0), atStart: true)
        NSApp.postEvent(mouse(.leftMouseDragged, -90), atStart: true)
        first.mouseDown(with: mouse(.leftMouseDown, 0))
        precondition(bar.frame.midX < before.midX - 70 && actions.count == 2)
        let dragged = bar.frame.midX
        choose("Text Only")
        precondition(bar.contentView!.subviews.count == 2)
        choose("Hide Until Next Launch")
        precondition(!bar.isVisible)
        let relaunch = FloatingCapture(defaults: defaults)
        relaunch.setAvailable(true)
        precondition(relaunch.panel?.isVisible == true && relaunch.panel?.contentView?.subviews.first?.toolTip == "Quick Note")
        precondition(relaunch.panel!.frame.midX == dragged)
        relaunch.setAvailable(false)
        precondition(relaunch.panel?.isVisible == false)
        choose("Turn Off Floating Capture")
        let disabled = FloatingCapture(defaults: defaults)
        disabled.setAvailable(true)
        precondition(disabled.panel == nil)
    }

    static func bridgeChecks(origin: URL, target: RecordWindowTarget) {
        let delegate = AppDelegate()
        delegate.origin = origin
        delegate.workspaceKey = "synthetic-owner"; delegate.workspaceGeneration = 4
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(delegate, name: "tormie")
        delegate.webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 600, height: 500), configuration: configuration)
        delegate.webView.navigationDelegate = delegate
        delegate.window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 500), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        delegate.window.isReleasedWhenClosed = false
        delegate.window.delegate = delegate
        let host = NSView(frame: delegate.webView.frame)
        host.addSubview(delegate.webView)
        delegate.window.contentView = host
        delegate.webView.load(URLRequest(url: origin.appendingPathComponent("/")))
        let owner = delegate.recordWindowOwner
        let child = delegate.recordWindows.open(target, owner: owner, origin: origin, floating: true, mainWebView: delegate.webView, handler: delegate, navigationDelegate: delegate, uiDelegate: delegate)!
        func javascript(_ view: WKWebView, _ script: String) -> Any? {
            var done = false, value: Any?
            view.evaluateJavaScript(script) { result, error in value = result; done = true }
            wait { done }; return value
        }
        wait { (javascript(delegate.webView, "typeof window.results") as? String) == "object" && (javascript(child, "typeof window.results") as? String) == "object" }
        // Use WebKit's actual opaque about:srcdoc URL, not a Foundation URL constructed from a string.
        _ = javascript(delegate.webView, """
            const preview = document.createElement('iframe');
            preview.setAttribute('sandbox', 'allow-scripts');
            addEventListener('message', e => {
              if (e.source === preview.contentWindow && e.origin === 'null') window.previewResult = e.data;
            });
            preview.srcdoc = `<script>
              window.webkit.messageHandlers.tormie.postMessage({id:'subframe',kind:'unsupported-frame'});
              parent.postMessage('loaded', '*');
            </script>`;
            document.body.append(preview);
        """)
        wait { (javascript(delegate.webView, "window.previewResult") as? String) == "loaded" }
        precondition((javascript(delegate.webView, "window.results.length") as? Int) == 0)
        wait { (javascript(child, "window.recordWindowStates.at(-1)?.floating") as? Bool) == true }
        precondition((javascript(delegate.webView, "window.recordWindowStates.length") as? Int) == 0)
        func post(_ view: WKWebView, _ kind: String, extra: String = "", id: String = UUID().uuidString) {
            _ = javascript(view, "window.webkit.messageHandlers.tormie.postMessage({id:'\(id)',kind:'\(kind)',workspaceKey:'synthetic-owner',generation:4\(extra)})")
        }
        post(delegate.webView, "unsupported-main", id: "main-request")
        post(child, "unsupported-child", id: "child-request")
        wait { (javascript(delegate.webView, "window.results.length") as? Int) == 1 && (javascript(child, "window.results.length") as? Int) == 1 }
        precondition((javascript(delegate.webView, "window.results[0].id") as? String) == "main-request")
        precondition((javascript(child, "window.results[0].id") as? String) == "child-request")
        post(delegate.webView, "openRecordWindow", extra: ",recordID:'\(target.recordID)',version:2,floating:false")
        wait { (javascript(delegate.webView, "window.results.length") as? Int) == 2 }
        precondition((javascript(delegate.webView, "window.results[1].ok") as? Bool) == true && delegate.recordWindows.count == 1)
        if #available(macOS 26.0, *) {
            let stream = UUID().uuidString
            func check(_ view: WKWebView, _ operation: String, _ expected: Bool, token: String? = nil) {
                let id = UUID().uuidString
                post(view, "deviceCaptions", extra: ",stream:'\(token ?? stream)',operation:'\(operation)',pcm:'AQ=='", id: id)
                wait { (javascript(view, "window.results.find(r=>r.id==='\(id)')?.ok") as? Bool) == expected }
            }
            check(child, "start", false)
            check(delegate.webView, "start", true)
            check(delegate.webView, "audio", false) // Incomplete Int16
            check(delegate.webView, "stop", false, token: UUID().uuidString)
            check(delegate.webView, "stop", true)
            check(delegate.webView, "finish", false)
        }
        wait { (javascript(child, "window.recordWindowStates.at(-1)?.floating") as? Bool) == false }
        post(child, "workspaceChanged", extra: ",workspaceKey:'foreign-owner',generation:9")
        precondition(delegate.recordWindowOwner == owner && delegate.recordWindows.count == 1)
        post(child, "setRecordFloating", extra: ",floating:true")
        wait { child.window?.level == .floating && (javascript(child, "window.recordWindowStates.at(-1)?.floating") as? Bool) == true }
        precondition((javascript(delegate.webView, "window.recordWindowStates.length") as? Int) == 0)
        // Model a module that installs its listener after didFinish: the early
        // event is lost, so the native query must recover the actual level.
        _ = javascript(child, "removeEventListener('tormie-record-window-state',window.recordWindowStateListener);window.recordWindowStates=[]")
        delegate.recordWindows.reportState(for: child, owner: owner)
        _ = javascript(child, "addEventListener('tormie-record-window-state',window.recordWindowStateListener)")
        precondition((javascript(child, "window.recordWindowStates.length") as? Int) == 0)
        post(child, "getRecordWindowState", id: "child-state-query")
        post(delegate.webView, "getRecordWindowState", id: "main-state-query")
        wait { (javascript(child, "window.results.some(r=>r.id==='child-state-query')") as? Bool) == true && (javascript(delegate.webView, "window.results.some(r=>r.id==='main-state-query')") as? Bool) == true }
        precondition((javascript(child, "window.results.find(r=>r.id==='child-state-query').ok") as? Bool) == true)
        precondition((javascript(child, "window.results.find(r=>r.id==='child-state-query').floating") as? Bool) == true)
        precondition((javascript(delegate.webView, "typeof window.results.find(r=>r.id==='main-state-query').error") as? String) == "string")
        precondition((javascript(delegate.webView, "'floating' in window.results.find(r=>r.id==='main-state-query')") as? Bool) == false)
        let intake = URL(string: "tormie://capture?mode=write&text=Selected%20text&url=https%3A%2F%2Fexample.test%2Fnote%23section")!
        delegate.application(NSApp, open: [intake])
        post(child, "pendingCaptureLink", id: "child-capture")
        post(delegate.webView, "pendingCaptureLink", id: "main-capture")
        wait { (javascript(child, "window.results.some(r=>r.id==='child-capture')") as? Bool) == true
            && (javascript(delegate.webView, "window.results.some(r=>r.id==='main-capture')") as? Bool) == true }
        precondition((javascript(child, "'draft' in window.results.find(r=>r.id==='child-capture')") as? Bool) == false)
        precondition((javascript(delegate.webView, "window.results.find(r=>r.id==='main-capture').draft.text") as? String) == "Selected text")
        precondition((javascript(delegate.webView, "window.results.find(r=>r.id==='main-capture').draft.url") as? String) == "https://example.test/note#section")
        let incomingID = javascript(delegate.webView, "window.results.find(r=>r.id==='main-capture').draft.id") as! String
        post(delegate.webView, "acknowledgeCaptureLink", extra: ",draftID:'\(incomingID)'", id: "capture-ack")
        wait { (javascript(delegate.webView, "window.results.find(r=>r.id==='capture-ack')?.ok") as? Bool) == true }
        post(delegate.webView, "pendingCaptureLink", id: "empty-capture")
        wait { (javascript(delegate.webView, "window.results.some(r=>r.id==='empty-capture')") as? Bool) == true }
        precondition((javascript(delegate.webView, "'draft' in window.results.find(r=>r.id==='empty-capture')") as? Bool) == false)
        delegate.setWindowMode("expand", focus: false)

        post(delegate.webView, "workspaceToolbar", extra: ",enabled:true", id: "show-toolbar")
        wait { delegate.window.toolbar != nil }
        delegate.window.center()
        let frame = delegate.window.frame
        let behavior = delegate.window.collectionBehavior
        let screen = delegate.window.screen!.visibleFrame
        let autosave = "Synthetic-Writer-" + UUID().uuidString
        delegate.window.setFrameAutosaveName(autosave)
        post(child, "window", extra: ",action:'floatWriter'", id: "foreign-writer")
        wait { (javascript(child, "window.results.some(r=>r.id==='foreign-writer')") as? Bool) == true }
        precondition(delegate.window.level == .normal && delegate.window.frame == frame)
        post(delegate.webView, "window", extra: ",action:'floatWriter'", id: "float-writer")
        wait { (javascript(delegate.webView, "window.results.find(r=>r.id==='float-writer')?.pinned") as? Bool) == true }
        let writer = delegate.window.frame
        precondition(delegate.window.level == .floating && !delegate.window.hidesOnDeactivate)
        precondition(delegate.window.collectionBehavior.contains(.canJoinAllSpaces))
        precondition(writer.size == NSSize(width: 420, height: 308) && screen.contains(writer))
        precondition(screen.maxY - writer.maxY == 12 && screen.maxX - writer.maxX == 16)
        precondition(delegate.window.frameAutosaveName.isEmpty)
        precondition(delegate.window.toolbar?.items.map(\.label).contains("Expand workspace") == true)
        delegate.toggleOnTop()
        precondition(delegate.window.level == .normal && delegate.window.frame == writer)
        precondition(delegate.window.toolbar?.items.map(\.label).contains("Keep on top") == true)
        delegate.toggleOnTop()
        precondition(delegate.window.level == .floating)
        delegate.expandWorkspace()
        precondition(delegate.window.frame == frame && delegate.window.level == .normal)
        precondition(delegate.window.collectionBehavior == behavior && delegate.window.frameAutosaveName == autosave)
        precondition(delegate.window.toolbar?.items.map(\.label).contains("New Note") == true)
        delegate.window.setFrameAutosaveName("")
        NSWindow.removeFrame(usingName: autosave)
        print("Floating writer placement, pin control, ownership and frame restoration passed")

        delegate.buildMenu()
        let viewMenu = NSApp.mainMenu!.items.compactMap { $0.submenu }.first { $0.title == "View" }!
        let menu = viewMenu.items.compactMap { $0.submenu }.first { $0.title == "Floating Capture" }!
        post(delegate.webView, "keyboardShortcuts", extra: ",operation:'ready'", id: "edge-ready")
        wait { (javascript(delegate.webView, "window.results.some(r=>r.id==='edge-ready')") as? Bool) == true }
        menu.performActionForItem(at: menu.indexOfItem(withTitle: "Voice and Text"))
        let bar = NSApp.windows.first { $0.isVisible && $0.title == "Floating Capture" }!
        _ = javascript(delegate.webView, "addEventListener('tormie-open-shortcut-capture',e=>{if(e.detail.floating){window.edgeAction=e.detail.action;e.preventDefault()}})")
        for (index, action) in ["voice","quick"].enumerated() {
            (bar.contentView!.subviews[index] as! NSButton).performClick(nil)
            wait { (javascript(delegate.webView, "window.edgeAction") as? String) == action }
            precondition(!bar.isVisible && delegate.webView.window !== delegate.window)
            if index == 0 {
                precondition(delegate.webView.window!.styleMask.contains(.nonactivatingPanel))
                precondition(delegate.webView.frame.size == NSSize(width: 306, height: 60))
                let start = delegate.webView.window!.frame
                post(delegate.webView, "keyboardShortcuts", extra: ",operation:'fitVoiceCaptions',height:91")
                wait { delegate.webView.window?.frame.height == 151 }
                let expanded = delegate.webView.window!.frame
                precondition(expanded.minY == start.minY && expanded.width == start.width)
                post(delegate.webView, "keyboardShortcuts", extra: ",operation:'fitVoiceCaptions',height:0")
                wait { delegate.webView.window?.frame == start }
                post(delegate.webView, "keyboardShortcuts", extra: ",operation:'reviewFloatingVoice'")
                wait { delegate.webView.window?.styleMask.contains(.titled) == true }
            }
            post(delegate.webView, "keyboardShortcuts", extra: ",operation:'dismissCapture',saved:true")
            wait { bar.isVisible && delegate.webView.superview === host }
        }
        menu.performActionForItem(at: menu.indexOfItem(withTitle: "Turn Off Floating Capture"))
        precondition(!bar.isVisible)

        if let phase = ProcessInfo.processInfo.environment["TORMIE_SIDEBAR_TEST"],
           let namespace = ProcessInfo.processInfo.environment["TORMIE_SESSION_NAMESPACE"], namespace.hasPrefix("sidebar-test-") {
            if phase == "save" {
                post(delegate.webView, "sidebarPreferences", extra: ",geometry:{width:287,collapsed:true}", id: "geometry")
                post(delegate.webView, "sidebarPreferences", extra: ",navigation:{order:['trash','notes'],pinned:['trash'],calendarFolded:true}", id: "order")
                wait { (javascript(delegate.webView, "['geometry','order'].every(id=>window.results.find(r=>r.id===id)?.ok)") as? Bool) == true }
            } else {
                post(child, "sidebarPreferences", extra: ",navigation:{order:[],pinned:[]}", id: "unauthorized")
                wait { (javascript(child, "window.results.find(r=>r.id==='unauthorized')?.cancelled") as? Bool) == true }
            }
            post(delegate.webView, "sidebarPreferences", id: "sidebar")
            wait { (javascript(delegate.webView, "window.results.find(r=>r.id==='sidebar')?.ok") as? Bool) == true }
            precondition((javascript(delegate.webView, """
                const saved = window.results.find(r=>r.id==='sidebar');
                saved.geometry.width===287 && saved.geometry.collapsed===true &&
                saved.navigation.calendarFolded===true && saved.navigation.order.join(',')==='trash,notes' && saved.navigation.pinned.join(',')==='trash'
                """) as? Bool) == true)
            if phase == "restore" {
                UserDefaults.standard.removePersistentDomain(forName: "com.cubxxw.tormie.keyboard." + namespace)
            }
            print("Sidebar preferences verified", phase)
        }

        var opened: [String: Any]?
        let unavailable = RecordWindowTarget(recordID: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", version: 1)!
        delegate.openRecordWindow(unavailable, floating: false, owner: owner, epoch: delegate.nativeEpoch) { opened = $0 }
        wait { opened != nil }
        precondition(opened?["error"] != nil && delegate.recordWindows.count == 1)
        // A real late helper response cannot create a window after a generation replacement.
        let delayed = RecordWindowTarget(recordID: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", version: 1)!
        opened = nil
        delegate.openRecordWindow(delayed, floating: false, owner: owner, epoch: delegate.nativeEpoch) { opened = $0 }
        delegate.nativeEpoch += 1; delegate.workspaceGeneration += 1
        delegate.recordWindows.replaceOwner(delegate.recordWindowOwner)
        wait { opened != nil }
        precondition(opened?["cancelled"] as? Bool == true && delegate.recordWindows.count == 0)
        let main = delegate.webView!
        delegate.window.makeKeyAndOrderFront(nil)
        precondition(delegate.window.isVisible)
        delegate.window.performClose(nil)
        precondition(!delegate.window.isVisible && !delegate.applicationShouldTerminateAfterLastWindowClosed(NSApp))
        precondition(!delegate.applicationShouldHandleReopen(NSApp, hasVisibleWindows: false))
        precondition(delegate.window.isVisible && delegate.webView === main)
        precondition((javascript(main, "window.previewResult") as? String) == "loaded")
        delegate.window.close()
        print("Real WK bridge originating replies, child authority rejection, unavailable source and late generation gate passed")
    }
    static func wait(_ predicate: () -> Bool) {
        let deadline = Date().addingTimeInterval(10)
        while !predicate() && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.01)) }
        precondition(predicate(), "Timed out waiting for native bridge")
    }
    final class Handler: NSObject, WKScriptMessageHandler {
        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {}
    }
}
