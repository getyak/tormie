import SwiftUI
import UIKit
import ObjectiveC

@MainActor enum QAMetrics {
  static var events: [[String: Any]] = []
  static var link: CADisplayLink?
  static var timer: Timer?
  static weak var pager: UIScrollView?
  static var previous: CFTimeInterval = 0
  static let root = "__AUDIT_ROOT__"
  static var run: String { ProcessInfo.processInfo.environment["TORMIE_QA_RUN"] ?? "manual" }
  static func mark(_ name: String, _ fields: [String: Any] = [:]) {
    var row = fields; row["event"] = name; row["time"] = CACurrentMediaTime(); events.append(row)
    if name != "frame" { flush() }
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
        if touch.phase == .began || touch.phase == .ended || touch.phase == .cancelled {
          QAMetrics.mark("touch", ["phase": touch.phase.rawValue, "eventTime": touch.timestamp])
        }
      }
    }
    self.qa_sendEvent(event)
  }
}
@main struct QAHost: App {
  init() {
    let env = ProcessInfo.processInfo.environment
    if let path = env["TORMIE_QA_AUTH"], let bytes = try? Data(contentsOf: URL(fileURLWithPath: path)),
      let origin = env["TORMIE_SERVICE_URL"] {
      let decoder = JSONDecoder(); decoder.keyDecodingStrategy = .convertFromSnakeCase
      if let auth = try? decoder.decode(AuthResponse.self, from: bytes), let user = auth.user, let token = auth.accessToken {
        try? SessionVault(origin: origin).save(ServiceSession(user: user, accessToken: token, expiresAt: auth.expiresAt, verifiedEmail: user.email))
        UserDefaults.standard.set(false, forKey: "tormie.live.capture-ai")
      }
    }
    DispatchQueue.main.async { QAMetrics.start() }
  }
  var body: some Scene {
    WindowGroup {
      LiveWorkspace()
        .environment(\.dynamicTypeSize, ProcessInfo.processInfo.environment["TORMIE_QA_LARGE_TEXT"] == "1" ? .xxxLarge : .large)
    }
  }
}
