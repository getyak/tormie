import Cocoa
import WebKit
import AuthenticationServices

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate, ASWebAuthenticationPresentationContextProviding {
    var window: NSWindow!
    var webView: WKWebView!
    var helper: Process?
    var origin: URL?
    var output = Data()
    var remoteService: URL?
    var workspaceKey = "signed-out"
    var nativeEpoch = 0
    var workspaceGeneration = 0
    var authentication: ASWebAuthenticationSession?
    var activePicker: NSOpenPanel?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        if let iconURL = Bundle.main.url(forResource: "TormieIcon", withExtension: "png"), let icon = NSImage(contentsOf: iconURL) { NSApp.applicationIconImage = icon }
        buildMenu()
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "tormie")
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = false
        let available = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1440, height: 900)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: min(1440, available.width - 50), height: min(900, available.height - 50)), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = "Tormie · Pi Prototype"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = false
        window.minSize = NSSize(width: 850, height: 640)
        window.contentView = webView
        window.delegate = self
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        startHelper()
    }

    func buildMenu() {
        let main = NSMenu()
        let appRoot = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Tormie Pi Prototype", action: #selector(about), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Tormie Pi Prototype", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appRoot.submenu = appMenu; main.addItem(appRoot)
        let editRoot = NSMenuItem(); editRoot.title = "Edit"
        let edit = NSMenu(title: "Edit")
        for (title, selector, key) in [("Undo", "undo:", "z"), ("Redo", "redo:", "Z"), ("Cut", "cut:", "x"), ("Copy", "copy:", "c"), ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] { edit.addItem(withTitle: title, action: Selector(selector), keyEquivalent: key) }
        editRoot.submenu = edit; main.addItem(editRoot)
        let windowRoot = NSMenuItem(); windowRoot.title = "Window"
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowRoot.submenu = windowMenu; main.addItem(windowRoot)
        NSApp.mainMenu = main; NSApp.windowsMenu = windowMenu
    }

    @objc func about() {
        let alert = NSAlert(); alert.messageText = "Tormie · Pi Prototype"
        alert.informativeText = "A macOS preview with your Tormie account, synchronized originals, named Pi Agents, real replies and verified local files. Pi replies and files stay on this Mac."
        alert.runModal()
    }

    func startHelper() {
        guard let resource = Bundle.main.resourceURL,
              let bytes = try? Data(contentsOf: resource.appendingPathComponent("runtime.json")),
              let settings = try? JSONSerialization.jsonObject(with: bytes) as? [String: String],
              let node = settings["node"], let pi = settings["pi"] else { fail("The local runtime could not be found. Rebuild this prototype on your Mac."); return }
        let process = Process(); process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [resource.appendingPathComponent("prototype/server.mjs").path]
        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = URL(fileURLWithPath: node).deletingLastPathComponent().path + ":" + URL(fileURLWithPath: pi).deletingLastPathComponent().path + ":/opt/homebrew/bin:/usr/bin:/bin"
        environment["TORMIE_PI_BIN"] = pi
        environment["PI_TELEMETRY"] = "0"
        if let dataRoot = settings["data"] { environment["TORMIE_PROTO_DATA"] = dataRoot }
        environment["TORMIE_KEYCHAIN_HELPER"] = resource.appendingPathComponent("TormieSessionVault").path
        if let service = settings["service"] { environment["TORMIE_SERVICE_URL"] = service; remoteService = URL(string: service) }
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
                        var query = [URLQueryItem(name: "native", value: "1")]
                        if let search = settings["initialSearch"], !search.isEmpty { query.append(URLQueryItem(name: "q", value: search)) }
                        self.webView.load(URLRequest(url: url.appendingPathComponent("/").appending(queryItems: query)))
                    }
                }
            }
        }
        process.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async { if NSApp.isRunning, self?.origin == nil { self?.fail("The local connection did not start. Your saved originals remain in the prototype’s data folder.") } }
        }
        do { try process.run(); helper = process } catch { fail("The local runtime could not start. Check that Node and Pi are installed.") }
    }

    func fail(_ text: String) { let alert = NSAlert(); alert.messageText = "Tormie couldn’t open"; alert.informativeText = text; alert.runModal() }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let source = message.frameInfo.request.url, source.host == origin?.host, source.port == origin?.port,
              let body = message.body as? [String: Any], let id = body["id"] as? String, let kind = body["kind"] as? String else { return }
        if kind == "workspaceChanged", let key = body["workspaceKey"] as? String {
            let generation = body["generation"] as? Int ?? -1
            if workspaceKey != key || workspaceGeneration != generation { nativeEpoch += 1; activePicker?.cancel(nil); authentication?.cancel(); authentication = nil }
            workspaceKey = key; workspaceGeneration = generation
            return
        }
        guard let key = body["workspaceKey"] as? String, key == workspaceKey, body["generation"] as? Int == workspaceGeneration else { reply(id, values: ["cancelled": true]); return }
        let epoch = nativeEpoch
        scopedRequest("api/account/context", key: key, epoch: epoch) { context in
            guard context != nil else { self.reply(id, values: ["cancelled": true]); return }
            if kind == "chooseFolder" || kind == "chooseSkill" {
                let picker = NSOpenPanel(); self.activePicker = picker
                picker.canChooseDirectories = kind == "chooseFolder"; picker.canChooseFiles = kind == "chooseSkill"; picker.allowsMultipleSelection = false
                picker.prompt = kind == "chooseFolder" ? "Use workspace" : "Add Skill"
                picker.message = kind == "chooseFolder" ? "Pi can read and create files within the folder you choose." : "Choose the SKILL.md file to make available to this Agent."
                picker.beginSheetModal(for: self.window) { result in
                    self.activePicker = nil
                    guard self.nativeEpoch == epoch, self.workspaceKey == key else { return }
                    self.scopedRequest("api/account/context", key: key, epoch: epoch) { confirmed in
                        guard confirmed != nil else { return }
                        self.reply(id, values: result == .OK && picker.url != nil ? ["path": picker.url!.path] : [:])
                    }
                }
            } else if kind == "reveal", let artifact = body["artifactId"] as? String, UUID(uuidString: artifact) != nil {
                self.scopedRequest("api/artifacts/" + artifact, key: key, epoch: epoch) { row in
                    guard let path = row?["localPath"] as? String else { self.reply(id, values: ["error": "File unavailable"]); return }
                    NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
                    self.reply(id, values: ["ok": true])
                }
            } else if kind == "oauth", let text = body["url"] as? String, let url = URL(string: text), let remote = self.remoteService,
                      url.scheme == remote.scheme, url.host == remote.host, url.port == remote.port,
                      ["/api/v1/auth/apple/start", "/api/v1/auth/google/start"].contains(url.path), url.user == nil, url.password == nil {
                self.authentication?.cancel()
                let next = ASWebAuthenticationSession(url: url, callbackURLScheme: "tormie") { callback, _ in
                    DispatchQueue.main.async {
                        guard self.nativeEpoch == epoch, self.workspaceKey == key else { return }
                        self.authentication = nil
                        guard let callback = callback, callback.scheme == "tormie", callback.host == "auth-callback", callback.user == nil, callback.password == nil,
                              let parts = URLComponents(url: callback, resolvingAgainstBaseURL: false),
                              let codes = parts.queryItems?.filter({ $0.name == "code" }), codes.count == 1,
                              let code = codes[0].value, !code.isEmpty, code.count < 4096 else { self.reply(id, values: ["cancelled": true]); return }
                        self.reply(id, values: ["code": code])
                    }
                }
                next.presentationContextProvider = self; next.prefersEphemeralWebBrowserSession = true; self.authentication = next
                if !next.start() { self.authentication = nil; self.reply(id, values: ["cancelled": true]) }
            } else { self.reply(id, values: ["error": "Unsupported action"]) }
        }
    }

    func scopedRequest(_ path: String, key: String, epoch: Int, completion: @escaping ([String: Any]?) -> Void) {
        guard let origin = origin else { completion(nil); return }
        webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { cookies in
            var request = URLRequest(url: origin.appendingPathComponent(path))
            request.allHTTPHeaderFields = HTTPCookie.requestHeaderFields(with: cookies.filter { $0.domain == "127.0.0.1" })
            request.setValue(key, forHTTPHeaderField: "X-Tormie-Workspace")
            request.setValue(String(self.workspaceGeneration), forHTTPHeaderField: "X-Tormie-Epoch")
            URLSession.shared.dataTask(with: request) { data, response, _ in
                DispatchQueue.main.async {
                    guard self.nativeEpoch == epoch, self.workspaceKey == key, let data = data, (response as? HTTPURLResponse)?.statusCode == 200,
                          let row = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { completion(nil); return }
                    completion(row)
                }
            }.resume()
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window }

    func reply(_ id: String, values: [String: Any]) {
        var object = values; object["id"] = id
        guard let data = try? JSONSerialization.data(withJSONObject: object), let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tormie-native-result',{detail:" + json + "}));", completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.host == origin?.host && url.port == origin?.port && url.scheme == "http" { decisionHandler(.allow) }
        else { if navigationAction.navigationType == .linkActivated && ["https", "http"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }; decisionHandler(.cancel) }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { authentication?.cancel(); activePicker?.cancel(nil); helper?.terminate() }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
