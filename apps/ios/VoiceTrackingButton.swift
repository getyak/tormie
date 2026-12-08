import UIKit

final class VoiceTrackingButton: UIButton {
  var shortcut: CaptureShortcut = .voice
  var active = false
  var action: ((VoicePressIntent.Action) -> Void)?
  var cancelArmed: ((Bool) -> Void)?
  var holding: ((Bool) -> Void)?
  var tap: (() -> Void)?
  var progress: ((VoiceGestureProgress) -> Void)?
  var activation: VoicePressIntent.Activation?
  var interrupted: (() -> Void)?
  var highlightsOnPress = false
  var acceptsNewTouches = true
  override var isHighlighted: Bool {
    didSet {
      if highlightsOnPress {
        backgroundColor = isHighlighted ? .tertiarySystemFill : .clear
      }
    }
  }
  private var holdTask: Task<Void, Never>?
  private var intent = VoicePressIntent()
  private var origin = CGPoint.zero
  private var didStart = false
  override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    guard acceptsNewTouches else { return false }
    origin = touch.location(in: window)
    // Delivery can lag behind the finger. Use the event's monotonic time so
    // a real hold is not mistaken for movement before the hold threshold.
    let beganAt = touch.timestamp
    didStart = false
    let next = intent.begin(active: active, at: beganAt, activation: activation ?? (shortcut == .voice ? .touchDown : .hold))
    holdTask?.cancel(); holding?(false)
    if !active {
      holdTask = Task { [weak self] in
        do { try await Task.sleep(for: .milliseconds(280)) } catch { return }
        guard let self, !Task.isCancelled,
          self.intent.isHeld(at: ProcessInfo.processInfo.systemUptime) else { return }
        self.send(self.intent.recognizeHold(at: ProcessInfo.processInfo.systemUptime))
        if self.didStart { self.holding?(true) }
      }
    }
    send(next)
    return true
  }
  override func continueTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    if touch.phase == .moved || touch.phase == .stationary {
      let next = intent.recognizeHold(at: touch.timestamp)
      send(next)
      if next == .start { holding?(true) }
    }
    let point = touch.location(in: window)
    let x = point.x - origin.x, y = point.y - origin.y
    let previous = intent.cancelArmed
    send(intent.move(x: x, y: y))
    progress?(intent.progress)
    if previous != intent.cancelArmed { cancelArmed?(intent.cancelArmed) }
    return true
  }
  override func endTracking(_ touch: UITouch?, with event: UIEvent?) {
    holdTask?.cancel(); holding?(false)
    if let touch { _ = continueTracking(touch, with: event) }
    send(intent.end(at: touch?.timestamp ?? ProcessInfo.processInfo.systemUptime))
    cancelArmed?(false)
    progress?(VoiceGestureProgress())
  }
  override func cancelTracking(with event: UIEvent?) { super.cancelTracking(with: event); interrupt() }
  override func accessibilityActivate() -> Bool {
    guard acceptsNewTouches else { return false }
    if active { send(.finish) }
    else if shortcut == .voice && activation != .hold { send(.start); send(.lock) }
    else { tap?() }
    return true
  }
  func interrupt() {
    holdTask?.cancel(); holding?(false)
    let next = intent.interrupt()
    if next == .cancel, let interrupted { interrupted() } else { send(next) }
    cancelArmed?(false)
    progress?(VoiceGestureProgress())
  }
  private func send(_ next: VoicePressIntent.Action) {
    if next == .shortcut { tap?(); return }
    if next == .start { didStart = true }
    if next != .none { action?(next) }
  }
}
