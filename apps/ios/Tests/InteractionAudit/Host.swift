import SwiftUI
import UIKit
import ObjectiveC
import AVFoundation

@MainActor enum QAMetrics {
  static var events: [[String: Any]] = []
  static var chatVoiceStandIn: Bool { ProcessInfo.processInfo.environment["TORMIE_QA_CHAT_VOICE"] == "1" }
  static var offlineVoiceStandIn: Bool { ProcessInfo.processInfo.environment["TORMIE_QA_OFFLINE_RECORDER"] == "1" }
  static var observeLocalSharing: Bool { ProcessInfo.processInfo.environment["TORMIE_QA_OBSERVE_LOCAL_SHARING"] == "1" }
  static var chatVoiceAttempt: UUID?
  static var product04PhotoImport: Bool {
    ProcessInfo.processInfo.environment["TORMIE_QA_PRODUCT04"] == "1"
      && FileManager.default.fileExists(atPath: root + "/product04-__AUDIT_PHASE__-import")
  }

  static func saveProduct04Outbox(_ pending: [QueuedCapture]) {
    guard ProcessInfo.processInfo.environment["TORMIE_QA_PRODUCT04"] == "1", !pending.isEmpty else { return }
    let captures = pending.map { capture -> [String: Any] in
      let record = capture.localRecord
      return ["id": record.id, "kind": record.kind, "text": record.text,
        "captured_at": record.capturedAt, "timezone": capture.timezone ?? TimeZone.current.identifier,
        "tags": Set(RecordTags.spans(record.text).map(\.tag)).sorted(),
        "assets": capture.recordOriginals.map { ["sha256": $0.sha256, "mime_type": $0.mime, "size_bytes": $0.size] }]
    }
    guard let bytes = try? JSONSerialization.data(withJSONObject: captures, options: [.sortedKeys]) else { return }
    try? bytes.write(to: URL(fileURLWithPath: root + "/product04-__AUDIT_PHASE__-outbox.json"), options: .atomic)
  }

  // Substitute only the microphone source. The product owns the recording
  // manifest, durable capture, playback, upload, and transcription admission.
  static func chatVoiceFixture(_ id: String) -> URL {
    URL(fileURLWithPath: root + "/SYNTHETIC-chat-original-" + id + ".m4a")
  }
  static func writeOfflineVoiceFixture(to target: URL, chatID: UUID? = nil) throws {
    let original = chatID.map { chatVoiceFixture($0.uuidString) }
      ?? URL(fileURLWithPath: root + "/SYNTHETIC-offline-original-445.m4a")
    let offset = chatID.map { Double($0.uuid.0) + Double($0.uuid.1) / 256 } ?? 0
    if !FileManager.default.fileExists(atPath: original.path) {
      guard let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1),
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 96_000),
        let samples = buffer.floatChannelData?[0] else { throw WorkspaceError.storage }
      buffer.frameLength = buffer.frameCapacity
      for index in 0..<Int(buffer.frameLength) {
        samples[index] = Float(sin(2 * Double.pi * (440 + offset) * Double(index) / format.sampleRate)) * 0.2
      }
      let staging = original.deletingLastPathComponent().appendingPathComponent(
        "SYNTHETIC-offline-writing-" + UUID().uuidString + ".m4a")
      defer { try? FileManager.default.removeItem(at: staging) }
      do {
        let file = try AVAudioFile(forWriting: staging, settings: [
          AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: format.sampleRate, AVNumberOfChannelsKey: 1,
        ], commonFormat: format.commonFormat, interleaved: format.isInterleaved)
        if chatID == nil {
          // Reproduce a 7:25 offline capture without waiting seven minutes
          // or allocating a full-duration PCM buffer. Keep chat checks short.
          for _ in 0..<74 { try file.write(from: buffer) }
          buffer.frameLength = 16_000
        }
        try file.write(from: buffer)
      }
      try FileManager.default.moveItem(at: staging, to: original)
    }
    try FileManager.default.copyItem(at: original, to: target)
  }
  static func voiceReviewEntry(_ capture: VoiceCapture, active: Bool) {
    let id = capture.selectedID?.uuidString ?? ""
    let bytes = capture.savedURL.flatMap { try? Data(contentsOf: $0) }
    mark("chat-voice-review-entry", ["id": id, "active": active, "recording": capture.recording,
      "starting": capture.starting, "hasOriginal": capture.savedURL != nil,
      "phase": capture.selected?.phase ?? "missing",
      "bytesRetained": bytes != nil && bytes == (try? Data(contentsOf: chatVoiceFixture(id)))])
  }
  static func voicePermission() async -> Bool {
    if offlineVoiceStandIn { return true }
    guard chatVoiceStandIn else { return await AVAudioApplication.requestRecordPermission() }
    mark("chat-voice-permission", ["synthetic": true])
    defer { mark("chat-voice-permission-returned", ["cancelled": Task.isCancelled]) }
    if ProcessInfo.processInfo.environment["TORMIE_QA_CHAT_VOICE_DELAY"] == "1" {
      try? await Task.sleep(for: .seconds(10))
    }
    return true
  }

  static var link: CADisplayLink?
  static var timer: Timer?
  static weak var pager: UIScrollView?
  static var previous: CFTimeInterval = 0
  static var lastChatGeometry: CFTimeInterval = 0
  static var lastRecordsGeometry: CFTimeInterval = 0
  static var completedReplies: Set<String> = []
  static var playheadTicks = 0
  static var playheadSamples = 0
  static var playheadFirst: Double?
  static var playheadLast: Double?
  static func playheadSample(_ seconds: Double) {
    playheadSamples += 1
    if playheadFirst == nil { playheadFirst = seconds }
    playheadLast = seconds
  }
  static func probePlayhead() {
    mark("voice-playhead-probe", ["ticks": playheadTicks, "samples": playheadSamples,
      "first": playheadFirst ?? 0, "last": playheadLast ?? 0])
  }
  nonisolated static let root = "__AUDIT_ROOT__"
  static var run: String { ProcessInfo.processInfo.environment["TORMIE_QA_RUN"] ?? "manual" }
  static func mark(_ name: String, _ fields: [String: Any] = [:]) {
    var row = fields; row["event"] = name; row["time"] = CACurrentMediaTime(); events.append(row)
    if name != "frame" && name != "records-scroll" { flush() }
  }
  static func recordsGeometry(offset: Double, height: Double, top: Double, bottom: Double, visible: Bool) {
    let now = CACurrentMediaTime()
    guard now - lastRecordsGeometry >= 0.1 else { return }
    lastRecordsGeometry = now
    mark("records-scroll", ["offset": offset, "height": height, "top": top, "bottom": bottom, "visible": visible])
  }
  static func microphoneLevel(_ measured: Double) -> Double {
    guard ProcessInfo.processInfo.environment["TORMIE_QA_VOICE_FOCUS"] == "1" else { return measured }
    // Deterministic presentation data for the clearly labeled synthetic scene.
    // All ordinary recording scenes retain the actual microphone measurement.
    let time = CACurrentMediaTime()
    return max(0, min(1, 0.45 + 0.30 * sin(time * 7) + 0.18 * sin(time * 13)))
  }
  static func chatGeometry(distance: Double, height: Double) {
    let now = CACurrentMediaTime()
    guard now - lastChatGeometry >= 0.1 else { return }
    lastChatGeometry = now
    mark("chat-geometry", ["distance": distance, "height": height])
  }
  static func completedReply(_ message: ServiceMessage?) {
    guard let message, message.role == "assistant",
      let range = message.text.range(of: "TAIL-[0-9A-Fa-f-]{36}", options: .regularExpression) else { return }
    let marker = String(message.text[range])
    guard completedReplies.insert(marker).inserted else { return }
    mark("chat-reply-complete", ["marker": marker])
    Task { @MainActor in
      for probe in 1...3 {
        try? await Task.sleep(for: .milliseconds(300))
        for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
          for window in scene.windows where !window.isHidden {
            if let scroll = visibleConversationScroll(window, window: window) {
              let distance = max(0, scroll.contentSize.height - scroll.contentOffset.y
                - scroll.bounds.height + scroll.adjustedContentInset.bottom)
              mark("chat-reply-viewport", ["marker": marker, "probe": probe, "distance": distance,
                "class": String(describing: type(of: scroll)), "window": String(describing: type(of: window)),
                "contentHeight": scroll.contentSize.height, "offset": scroll.contentOffset.y,
                "height": scroll.bounds.height, "bottomInset": scroll.adjustedContentInset.bottom])
            }
          }
        }
      }
    }
  }
  static func visibleConversationScroll(_ view: UIView, window: UIWindow) -> UIScrollView? {
    guard !view.isHidden, view.alpha > 0.01 else { return nil }
    if let scroll = view as? UIScrollView, !scroll.isPagingEnabled,
      scroll.bounds.height > 150, scroll.contentSize.height > scroll.bounds.height {
      let visible = scroll.convert(scroll.bounds, to: window).intersection(window.bounds)
      if visible.width > window.bounds.width / 2, visible.height > 150 { return scroll }
    }
    for child in view.subviews {
      if let scroll = visibleConversationScroll(child, window: window) { return scroll }
    }
    return nil
  }
  static func start() {
    guard link == nil else { return }
    if let original = class_getInstanceMethod(UIApplication.self, #selector(UIApplication.sendEvent(_:))),
       let replacement = class_getInstanceMethod(UIApplication.self, #selector(UIApplication.qa_sendEvent(_:))) { method_exchangeImplementations(original, replacement) }
    let display = CADisplayLink(target: QAFrameTarget.shared, selector: #selector(QAFrameTarget.frame(_:)))
    display.add(to: .main, forMode: .common); link = display
    timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in Task { @MainActor in
      if pager == nil { for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) { for window in scene.windows { pager = findPager(window); if pager != nil { break } } } }
      flush()
    } }
    mark("launch", ["optimized": true]); flush()
  }
  static func findPager(_ view: UIView) -> UIScrollView? {
    if let scroll = view as? UIScrollView, scroll.isPagingEnabled, scroll.contentSize.width > scroll.bounds.width { return scroll }
    for child in view.subviews { if let scroll = findPager(child) { return scroll } }
    return nil
  }
  static func flush() {
    guard !events.isEmpty else { return }
    let path = root + "/events-" + run + ".jsonl"
    var bytes = Data()
    for row in events { if let line = try? JSONSerialization.data(withJSONObject: row) { bytes.append(line); bytes.append(10) } }
    events.removeAll(keepingCapacity: true)
    if !FileManager.default.fileExists(atPath: path) { _ = FileManager.default.createFile(atPath: path, contents: nil) }
    if let handle = FileHandle(forWritingAtPath: path) { _ = try? handle.seekToEnd(); try? handle.write(contentsOf: bytes); try? handle.close() }
  }
}
@MainActor final class QAFrameTarget: NSObject {
  static let shared = QAFrameTarget()
  @objc func frame(_ display: CADisplayLink) {
    if QAMetrics.previous > 0 {
      let delta = display.timestamp - QAMetrics.previous
      var fields: [String: Any] = ["interval": delta, "expected": display.targetTimestamp - display.timestamp]
      if let pager = QAMetrics.pager { fields["pagerX"] = pager.contentOffset.x; fields["pagerWidth"] = pager.bounds.width; fields["pagerDragging"] = pager.isDragging }
      QAMetrics.mark("frame", fields)
    }
    QAMetrics.previous = display.timestamp
  }
}
extension UIApplication {
  @objc func qa_sendEvent(_ event: UIEvent) {
    if event.type == .touches {
      for touch in event.allTouches ?? [] {
        if touch.phase == .began && QAMetrics.run.contains("testOfflineOutputLoss") {
          let flag = QAMetrics.root + "/interrupt-" + QAMetrics.run
          if (try? FileManager.default.removeItem(atPath: flag)) != nil {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.10) {
              QAMetrics.mark("synthetic-output-loss")
              NotificationCenter.default.post(name: AVAudioSession.routeChangeNotification,
                object: AVAudioSession.sharedInstance(),
                userInfo: [AVAudioSessionRouteChangeReasonKey: AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue])
            }
          }
        }
        if touch.phase == .began || touch.phase == .ended || touch.phase == .cancelled {
          var ancestors: [String] = []
          var view = touch.view
          while let current = view { ancestors.append(String(describing: type(of: current))); view = current.superview }
          let point = touch.location(in: touch.window)
          QAMetrics.mark("touch", ["phase": touch.phase.rawValue, "eventTime": touch.timestamp,
            "x": point.x, "y": point.y, "views": ancestors])
        }
      }
    }
    self.qa_sendEvent(event)
  }
}
// Reuse the production scene delegate without starting the Watch bridge in
// this disposable app. Capture only surface properties, never system images.
@MainActor final class QASceneConfiguration: NSObject, UIApplicationDelegate {
  func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = TormieSystemSceneDelegate.self
    NotificationCenter.default.removeObserver(self)
    NotificationCenter.default.addObserver(self, selector: #selector(didBackground(_:)),
      name: UIScene.didEnterBackgroundNotification, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(didActivate(_:)),
      name: UIScene.didActivateNotification, object: nil)
    return configuration
  }
  @objc private func didActivate(_ notification: Notification) {
    guard let scene = notification.object as? UIWindowScene else { return }
    Task { @MainActor [weak scene] in
      guard let scene, scene.activationState == .foregroundActive, UIApplication.shared.isProtectedDataAvailable else { return }
      let uncovered = !scene.windows.contains { $0.accessibilityIdentifier == "private-workspace-preview" && !$0.isHidden }
      QAMetrics.mark("private-preview-return", ["uncovered": uncovered])
    }
  }
  @objc private func didBackground(_ notification: Notification) {
    guard let scene = notification.object as? UIWindowScene else { return }
    let cover = scene.windows.first { $0.accessibilityIdentifier == "private-workspace-preview" && !$0.isHidden }
    let opaque = cover?.isOpaque == true && cover?.alpha == 1 && cover?.backgroundColor?.cgColor.alpha == 1
    let coversScene = cover?.frame.contains(scene.effectiveGeometry.coordinateSpace.bounds) == true
    let separate = cover?.isKeyWindow == false && (cover?.windowLevel.rawValue ?? 0) > UIWindow.Level.alert.rawValue
    let artwork = cover?.rootViewController?.view.subviews.compactMap { $0 as? UIImageView }
      .contains { $0.accessibilityIdentifier == "private-preview-companion" && $0.image?.isSymbolImage == false && $0.frame.width > 60 } == true
    QAMetrics.mark("private-preview", ["covered": cover != nil, "opaque": opaque, "full": coversScene, "separate": separate, "artwork": artwork])
    // Render only the opaque privacy view. Never capture the underlying scene.
    if QAMetrics.run.contains("testBackgroundPreview"), artwork, opaque, let view = cover?.rootViewController?.view {
      let style = view.traitCollection.userInterfaceStyle == .dark ? "dark" : "light"
      let image = UIGraphicsImageRenderer(bounds: view.bounds).image { view.layer.render(in: $0.cgContext) }
      try? image.pngData()?.write(to: URL(fileURLWithPath: QAMetrics.root + "/__AUDIT_PHASE__-privacy-" + style + ".png"))
    }
  }
}
#if TORMIE_QA_SHARE
private final class QAShareAttempt: @unchecked Sendable {
  private let lock = NSLock()
  private var count = 0
  func next() -> Int { lock.withLock { count += 1; return count } }
}

private struct QAOrderedShare: View {
  @StateObject private var model = SharedCaptureModel()
  @State private var result: String?
  @State private var owner: SystemCaptureAccount?
  private var urls: [URL] {
    ["synthetic-image.png", "synthetic-portrait.png", "synthetic-system.HEIC"].map {
      URL(fileURLWithPath: QAMetrics.root + "/" + $0)
    }
  }
  var body: some View {
    if let result { Text(result).accessibilityIdentifier("qa-share-result") }
    else {
      SharedCaptureView(model: model, cancel: { result = "Cancelled" }, complete: verify)
        .task {
          guard owner == nil else { return }
          do {
            let account = try SystemCaptureAccount(origin: "https://share.example.invalid", userID: UUID())
            _ = try SystemCaptureJournal.live().activate(account)
            owner = account
            let generic = NSItemProvider()
            generic.registerDataRepresentation(forTypeIdentifier: "public.text", visibility: .all) { complete in
              complete(Data("Synthetic text".utf8), nil)
              return nil
            }
            guard SharedCaptureModel.representation(generic) == .text("public.text") else {
              result = "Text representation was narrowed"; return
            }
            for type in ["public.vcard", "public.comma-separated-values-text"] {
              let mixed = NSItemProvider()
              mixed.registerFileRepresentation(forTypeIdentifier: type, fileOptions: [], visibility: .all) { complete in
                complete(nil, false, URLError(.notConnectedToInternet))
                return nil
              }
              mixed.registerDataRepresentation(forTypeIdentifier: "public.plain-text", visibility: .all) { complete in
                complete(Data("Synthetic fallback".utf8), nil)
                return nil
              }
              guard SharedCaptureModel.representation(mixed) == .original(type) else {
                result = "A typed original would be lost"; return
              }
            }
            let input = NSExtensionItem()
            input.attributedContentText = NSAttributedString(string: "Synthetic source description")
            let second = QAShareAttempt()
            input.attachments = urls.enumerated().map { index, file in
              let provider = NSItemProvider()
              let type = index == 2 ? "public.heic" : "public.png"
              provider.registerFileRepresentation(forTypeIdentifier: type, fileOptions: [], visibility: .all) { complete in
                if index == 1, second.next() == 1 {
                  DispatchQueue.global().asyncAfter(deadline: .now() + 4) {
                    complete(nil, false, URLError(.notConnectedToInternet))
                  }
                } else { complete(file, false, nil) }
                return nil
              }
              if index == 1 {
                provider.registerDataRepresentation(forTypeIdentifier: "public.plain-text", visibility: .all) { complete in
                  complete(Data("Synthetic alternate description".utf8), nil)
                  return nil
                }
              }
              return provider
            }
            model.load([input])
          } catch { result = "Cannot open synthetic journal" }
        }
    }
  }
  private func verify() {
    do {
      guard let owner else { throw SystemCaptureError.signIn }
      let journal = try SystemCaptureJournal.live()
      let entries = try journal.pending(account: owner)
      guard entries.count == 1, let share = entries.first, share.channel == "share", share.voice == nil,
        share.suppliedText == "Synthetic source description",
        share.text == "Synthetic caption\n\nSynthetic source description" else { throw SystemCaptureError.damaged }
      let expected = try urls.map { try Data(contentsOf: $0) }
      let received = try share.files.map { try journal.bytes($0, receipt: share) }
      guard expected == received else { throw SystemCaptureError.damaged }
      result = "One share, three ordered originals, caption preserved"
    } catch { result = "Incomplete synthetic receipt" }
  }
}
#endif

@main struct QAHost: App {
  @ViewBuilder private var shareFixture: some View {
    #if TORMIE_QA_SHARE
    QAOrderedShare()
    #else
    Text("Share fixture unavailable for this revision")
    #endif
  }
  @UIApplicationDelegateAdaptor(QASceneConfiguration.self) private var sceneSetup
  init() {
    try? Data("__AUDIT_PHASE__".utf8).write(
      to: URL(fileURLWithPath: QAMetrics.root + "/__AUDIT_PHASE__-host.txt"), options: .atomic)
    let env = ProcessInfo.processInfo.environment
    if env["TORMIE_QA_RESET_SWITCHER_PREVIEW"] == "1" {
      UserDefaults.standard.removeObject(forKey: AppSwitcherPrivacy.key)
    }
    if env["TORMIE_QA_RESET_CAPTURE_SHORTCUTS"] == "1" {
      UserDefaults.standard.set(CaptureShortcuts.encode(CaptureShortcuts.defaults), forKey: CaptureShortcuts.key)
    }
    if let path = env["TORMIE_QA_AUTH"], let bytes = try? Data(contentsOf: URL(fileURLWithPath: path)),
      let origin = env["TORMIE_SERVICE_URL"] {
      let decoder = JSONDecoder(); decoder.keyDecodingStrategy = .convertFromSnakeCase
      if let auth = try? decoder.decode(AuthResponse.self, from: bytes), let user = auth.user, let token = auth.accessToken {
        try? SessionVault(origin: origin).save(ServiceSession(user: user, accessToken: token, expiresAt: auth.expiresAt, verifiedEmail: user.email))
        UserDefaults.standard.set(false, forKey: "tormie.live.capture-ai")
        if let rawID = env["TORMIE_QA_SYSTEM_SHARE_ID"], let id = UUID(uuidString: rawID) {
          do {
            // Stage through the same journal writer the Share extension uses.
            let journal = try SystemCaptureJournal.live()
            let context = try journal.activate(SystemCaptureAccount(origin: origin, userID: user.id))
            let file = URL(fileURLWithPath: QAMetrics.root + "/synthetic-system.HEIC")
            _ = try journal.stage(id: id, context: context, text: "SYNTHETIC system shared photo",
              channel: "share", files: [.init(url: file, filename: file.lastPathComponent, mime: "image/heic")])
          } catch { QAMetrics.mark("system-share-stage-failed", ["error": error.localizedDescription]) }
        }
      }
    }
    let preference = "tormie.voice.transcribe"
    let savedPreference = "qa.offline-recorder.saved-transcription-preference"
    let defaults = UserDefaults.standard
    if QAMetrics.offlineVoiceStandIn {
      if defaults.object(forKey: savedPreference) == nil {
        defaults.set(defaults.object(forKey: preference) as? Bool ?? true, forKey: savedPreference)
      }
    } else if let previous = defaults.object(forKey: savedPreference) as? Bool {
      defaults.set(previous, forKey: preference)
      defaults.removeObject(forKey: savedPreference)
    }
    if QAMetrics.chatVoiceStandIn {
      UserDefaults.standard.set(false, forKey: "tormie.voice.transcribe")
      UserDefaults.standard.set(false, forKey: "tormie.voice.live-captions.doubao")
    }
    DispatchQueue.main.async { QAMetrics.start() }
  }
  private var textSize: DynamicTypeSize {
    let environment = ProcessInfo.processInfo.environment
    if environment["TORMIE_QA_MAXIMUM_TEXT"] == "1" { return .accessibility5 }
    if environment["TORMIE_QA_ACCESSIBILITY_TEXT"] == "1" { return .accessibility3 }
    return environment["TORMIE_QA_LARGE_TEXT"] == "1" ? .xxxLarge : .large
  }
  var body: some Scene {
    WindowGroup {
      Group {
        if ProcessInfo.processInfo.environment["TORMIE_QA_SHARE"] == "1" { shareFixture }
        else if ProcessInfo.processInfo.environment["TORMIE_QA_SHARED_VOICE"] == "1" { QASharedVoiceScene() }
        else if ProcessInfo.processInfo.environment["TORMIE_QA_RECORD_TRANSCRIPTION"] == "1" { QARecordTranscriptionScene() }
        else if ProcessInfo.processInfo.environment["TORMIE_QA_VOICE_FOCUS"] == "1" { QAVoiceFocusScene() }
        else if ProcessInfo.processInfo.environment["TORMIE_QA_CAPTURE_UNDO"] == "1" { QACaptureRecoveryScene() }
        else if ProcessInfo.processInfo.environment["TORMIE_QA_UNREADABLE_CAPTURE"] == "1" { QAIsolatedCaptureScene() }
        else if ProcessInfo.processInfo.environment["TORMIE_QA_PREVIEW_LINES"] == "1" {
          ScrollView {
            ForEach(6...7, id: \.self) { count in
              let lines = ["# Morning", "One", "## Noon", "Two", "### Evening", "Three", "Four"]
              let note = ServiceRecord(id: "lines-\(count)", text: lines.prefix(count).joined(separator: "\n"),
                kind: "text", capturedAt: "2026-12-15T00:00:00Z", version: 1)
              LiveRecordRow(item: RecordCardItem(note), onReference: {}, onOpen: {})
            }
          }.padding(.horizontal, 14)
        }
        else { LiveWorkspace() }
      }
        .overlay(alignment: .top) {
          if QAMetrics.chatVoiceStandIn {
            Text("Synthetic voice recorder · no microphone or ASR").font(.system(size: 11))
              .padding(4).background(.yellow.opacity(0.85)).allowsHitTesting(false)
              .accessibilityIdentifier("qa-synthetic-chat-voice")
          }
        }
        .preferredColorScheme(QAMetrics.run.contains("testBackgroundPreview") ? nil :
          (ProcessInfo.processInfo.environment["TORMIE_QA_DARK"] == "1" ? .dark : .light))
        .environment(\.dynamicTypeSize, textSize)
    }
  }
}

// The production store, row, pager, transport, waveform and player against the
// disposable service. Only the generated audio and loopback ASR are synthetic.
private struct QASharedVoiceScene: View {
  @State private var store = WorkspaceStore()
  @State private var page = 0
  @State private var hidePlayer = false
  private let recordID = "51100000-0000-4000-8000-000000000001"
  private var record: ServiceRecord? { store.records.first { $0.id == recordID } }
  var body: some View {
    WorkspacePager(selection: $page, reduceMotion: true, records: {
      List {
        Text("SYNTHETIC · Shared voice acceptance. Generated tone and silence; no private audio or real ASR.").font(.caption)
        if let record {
          if !hidePlayer {
          LiveRecordRow(item: RecordCardItem(record), client: store.client, identity: store.state?.identity,
            onReference: {}, onOpen: {}, onRetryTranscription: { await store.transcribeSavedVoice(record, requestID: $0) },
            transcriptionState: store.voiceTextState(for: record))
            .swipeActions(edge: .leading, allowsFullSwipe: true) { Button("Insight", systemImage: "sparkles") {} }
          }
          Button("Request shared text") { Task { _ = await store.transcribeSavedVoice(record, requestID: UUID()) } }
            .disabled(store.voiceTextState(for: record) == .inProgress).accessibilityIdentifier("qa-shared-transcribe")
          Text("Version \(record.version)").accessibilityIdentifier("qa-shared-version")
          Button("Read playhead stats") { QAMetrics.probePlayhead() }.accessibilityIdentifier("qa-playhead-probe")
          Button(hidePlayer ? "Show player" : "Hide player") { hidePlayer.toggle() }.accessibilityIdentifier("qa-playhead-toggle")
        }
        ForEach(0..<30, id: \.self) { Text("SYNTHETIC scroll row \($0)") }
      }.accessibilityIdentifier("qa-shared-records")
    }, conversation: {
      Text("SYNTHETIC conversation page").accessibilityIdentifier("qa-shared-conversation")
    })
    .overlay(alignment: .topTrailing) { Text(page == 0 ? "Records" : "Conversation").accessibilityIdentifier("qa-shared-page").padding(8) }
    .environment(\.voiceWaveformsEnabled, true)
    .environment(\.sharedVoiceJobsEnabled, true)
    .task {
      await store.configure()
      guard let response = try? await store.client?.record(recordID) else { return }
      // Snapshot before opening the observable state's modifying accessor.
      let merged = RecordMerge.apply(existing: store.records, incoming: [response.record])
      store.state?.records = merged
      QAMetrics.mark("shared-voice-record-ready", ["version": response.record.version,
        "audioAssets": response.record.assets?.filter { $0.mimeType?.hasPrefix("audio/") == true }.count ?? 0])
    }
  }
}

// Presentation-only synthetic failure/retry. Production store/request behavior
// is exercised separately by SavedVoiceRetryTests; this scene calls no provider.
private struct QARecordTranscriptionScene: View {
  @State private var record = ServiceRecord(id: "39700000-0000-4000-8000-000000000001",
    text: "SYNTHETIC previous recognized words 中文", kind: "audio", capturedAt: "2026-11-05T00:00:00Z", version: 2,
    assets: [ServiceAsset(id: "39700000-0000-4000-8000-000000000002", filename: "synthetic.m4a", mimeType: "audio/mp4")],
    meta: RecordMetadata(textLayer: "derived_transcript"))
  @State private var focused = false
  @State private var textState: SavedVoiceTextState = .idle
  @State private var attempts = 0
  @State private var page = 0
  var body: some View {
    // Production row holds coordinate with the native pager's recognizer.
    // Retain that actual ancestor instead of testing a standalone List.
    WorkspacePager(selection: $page, reduceMotion: true, records: {
      List {
        Text("SYNTHETIC · Speech-to-text actions. No microphone or provider is active.").font(.caption)
        LiveRecordRow(item: RecordCardItem(record), onReference: {}, onOpen: {},
          onFocus: { focused = true }, onRetryTranscription: retry, transcriptionState: textState)
      }
    }, conversation: { Color.clear }).overlay {
      if focused {
        FocusedRecordView(item: RecordCardItem(record), client: nil, identity: nil,
          onClose: { focused = false }, onReference: {}, onOpen: {}, onEdit: {},
          onRetryTranscription: retry, transcriptionState: textState, onShare: { _ in })
      }
    }
  }
  @MainActor private func retry(_ request: UUID) async -> Bool {
    guard textState != .inProgress else { return false }
    attempts += 1; textState = .inProgress
    try? await Task.sleep(for: .seconds(2))
    if attempts == 1 { textState = .failed; return false }
    record.text = "SYNTHETIC revised recognized words 中文"; record.version += 1
    textState = .idle; return true
  }
}

// Only this synthetic container is damaged. Never write into the app's normal
// account cache or start a network session for this view.
private struct QAIsolatedCaptureScene: View {
  @State private var display: WorkspaceStore?
  @State private var failed = false
  var body: some View {
    Group {
      if let display {
        NavigationStack { DevicesSyncSettings(store: display, isRoot: true) { _ in } }.tint(liveGreen)
      } else if failed { Text("Synthetic fixture unavailable") }
      else { ProgressView() }
    }.task {
      guard display == nil else { return }
      do {
        let directory = URL(fileURLWithPath: QAMetrics.root).appendingPathComponent(UUID().uuidString)
        let cache = WorkspaceCache(root: directory.appendingPathComponent("cache"))
        let files = ChatMediaStore(root: directory.appendingPathComponent("files"))
        let user = ServiceUser(id: UUID(), email: "synthetic-unreadable@example.invalid")
        let owner = try WorkspaceIdentity(baseURL: URL(string: "http://127.0.0.1:1")!, userID: user.id)
        let source = directory.appendingPathComponent("SYNTHETIC-walk.m4a")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try QAMetrics.writeOfflineVoiceFixture(to: source)
        let audio = try await files.stage(source, owner: owner, mime: "audio/mp4")
        let broken = QueuedCapture(text: "Synthetic note by the river", createdAt: audio.createdAt,
          kind: "audio", localMedia: audio, textRevisions: [.init(id: UUID(), text: "Synthetic evening walk by the river")])
        let waiting = QueuedCapture(text: "Synthetic note in the park", createdAt: audio.createdAt)
        try cache.save(CachedWorkspace(identity: owner, pending: CaptureOutbox(items: [broken, waiting])))
        let url = cache.root.appendingPathComponent(owner.storageKey + ".json")
        var wire = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        var rows = (wire["pending"] as! [String: Any])["items"] as! [[String: Any]]
        rows[0]["syncBlocked"] = "invalid"
        wire["pending"] = ["items": rows]
        try JSONSerialization.data(withJSONObject: wire).write(to: url, options: .atomic)
        let store = WorkspaceStore(cache: WorkspaceDisk(cache: cache), chatFiles: files)
        store.serverAddress = owner.origin
        store.session = ServiceSession(user: user, accessToken: "synthetic-only")
        store.state = try cache.load(identity: owner)
        display = store
      } catch { failed = true }
    }
  }
}

// Explicit synthetic injection exercises delivery controls without a microphone,
// real media library, provider, or private account. Only this QA host can seed it.
private struct QACaptureRecoveryScene: View {
  @State private var store = WorkspaceStore()
  var body: some View {
    Group {
      if store.session != nil { AccountWorkspace(store: store) }
      else { ProgressView() }
    }.task {
      await store.configure()
      guard let owner = store.state?.identity else { return }
      let id = UUID(uuidString: "deead372-0000-4000-8000-000000000001")!
      guard !store.captureDrafts.contains(where: { $0.id == id }), !store.pending.contains(where: { $0.id == id }),
        !store.records.contains(where: { $0.id == id.uuidString.lowercased() }) else { return }
      let file = URL(fileURLWithPath: QAMetrics.root).appendingPathComponent("SYNTHETIC-recovery.wav")
      // Decodable audio long enough to observe actual offline playback.
      let sampleRate: UInt32 = 16_000
      let sampleBytes = sampleRate * 2 * 6
      var wave = Data()
      func word<T: FixedWidthInteger>(_ value: T) { var little = value.littleEndian; withUnsafeBytes(of: &little) { wave.append(contentsOf: $0) } }
      wave.append(Data("RIFF".utf8)); word(sampleBytes + 36); wave.append(Data("WAVEfmt ".utf8))
      word(UInt32(16)); word(UInt16(1)); word(UInt16(1)); word(sampleRate); word(sampleRate * 2); word(UInt16(2)); word(UInt16(16))
      wave.append(Data("data".utf8)); word(sampleBytes); wave.append(Data(repeating: 0, count: Int(sampleBytes)))
      try? wave.write(to: file)
      // Seed a recent capture once, then retain that same timestamp through
      // draft recovery. A fixed calendar date eventually leaves the first page.
      _ = await store.queueMediaCapture(file, owner: owner, mime: "audio/wav", id: id,
        createdAt: ISO8601DateFormatter().string(from: Date()), timezone: "UTC", undoWindow: 30)
      _ = await store.undoCapture(id)

    }
  }
}

// Pure presentation fixture: synthetic in-memory identity and permission only;
// no engine, socket, account service or provider is started.
private struct QAVoiceFocusScene: View {
  @State private var capture = VoiceCapture()
  @State private var store = WorkspaceStore()
  @State private var closed = false
  @Environment(\.dynamicTypeSize) private var typeSize
  private var textFitsTranscriptControl: Bool { !typeSize.isAccessibilitySize }
  var body: some View {
    GeometryReader { geometry in
      ZStack(alignment: .bottom) {
        Color(.systemGroupedBackground).ignoresSafeArea()
        VStack(alignment: .leading, spacing: 18) {
          Text("SYNTHETIC · Voice design preview").font(.caption).foregroundStyle(.secondary)
          Text("A place for a passing thought.").font(.title2)
          Text("Generated text and meter. No microphone or speech recognition is active.").font(.body)
          if textFitsTranscriptControl {
            Button("Extend synthetic transcript") {
              capture.liveTranscript += String(repeating: " More generated words as the recording continues.", count: 12)
                + " Synthetic final words."
            }.accessibilityIdentifier("qa-extend-voice-transcript")
          }
          Spacer()
        }.padding(24)
        if closed { Text("Synthetic recording closed").padding(40) }
        else {
          VoiceRecordingModule(capture: capture, store: store, cancelArmed: false, holding: false,
            locked: true, maximumHeight: geometry.size.height - 72,
            finish: { closed = true; capture.recording = false }, cancel: { closed = true; capture.recording = false })
            .padding(16).padding(.bottom, 20)
        }
      }
    }.task {
      let user = ServiceUser(id: UUID(uuidString: "deead372-0000-4000-8000-000000000018")!)
      store.session = ServiceSession(user: user, accessToken: "synthetic-preview-not-a-service-token")
      store.processingPrivacy = ProcessingPrivacy(userId: user.id, aiProcessing: false, voiceTranscription: true,
        disclosure: .init(version: "synthetic-preview-permission-v1",
          ai: .init(provider: "Synthetic preview", model: "synthetic", description: "AI processing is disabled."),
          voice: .init(provider: "Synthetic preview", model: "synthetic", description: "Generated text only; no audio processing."),
          terms: "Synthetic in-memory preview; no account service or provider calls.", policyUrl: "https://tormie.com/app-privacy/"))
      store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]),
        capabilities: .init(ai: false, voice: true, sync: true), voice: .init(provider: "doubao", recordTranscript: true))
      store.transcribeNewVoice = true
      capture.recording = true; capture.startedAt = Date()
      capture.liveCaptionsAvailable = true; capture.liveCaptions = true
      capture.liveTranscript = "明天下午去图书馆，把今天的想法留下来。 Then review the design together."
    }.onDisappear { capture.recording = false }
  }
}
