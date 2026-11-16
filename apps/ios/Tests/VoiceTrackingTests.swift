import Foundation
import UIKit

@MainActor private final class TimedTouch: UITouch {
  let eventTime: TimeInterval
  let point: CGPoint
  let eventPhase: UITouch.Phase
  init(_ time: TimeInterval, _ point: CGPoint = .zero, _ phase: UITouch.Phase) {
    eventTime = time; self.point = point; eventPhase = phase
    super.init()
  }
  convenience init(_ time: TimeInterval, _ phase: UITouch.Phase) {
    self.init(time, .zero, phase)
  }
  override var timestamp: TimeInterval { eventTime }
  override var phase: UITouch.Phase { eventPhase }
  override func location(in view: UIView?) -> CGPoint { point }
}

/// Call the production UIKit adapter without yielding to its asynchronous timer.
/// Event timestamps reproduce delayed delivery without loading the host or
/// changing the real UI gesture's duration.
@main @MainActor struct VoiceTrackingTests {
  static func main() async {
    var failures = 0, checks = 0
    func check(_ value: Bool, _ label: String) {
      checks += 1
      if !value { failures += 1 }
      print("\(value ? "PASS" : "FAIL") \(label)")
    }
    let button = VoiceTrackingButton()
    button.activation = .hold
    var actions: [VoicePressIntent.Action] = []
    var taps = 0, held = false
    button.action = { actions.append($0) }
    button.tap = { taps += 1 }
    button.holding = { held = $0 }
    let start = ProcessInfo.processInfo.systemUptime - 1

    _ = button.beginTracking(TimedTouch(start, .began), with: nil)
    _ = button.continueTracking(TimedTouch(start + 0.4, CGPoint(x: 0, y: -100), .moved), with: nil)
    check(actions == [.start, .lock] && held,
      "A physically held touch locks exactly once when delivery precedes the delayed timer")
    _ = button.continueTracking(TimedTouch(start + 0.5, CGPoint(x: 0, y: -110), .moved), with: nil)
    button.endTracking(TimedTouch(start + 0.6, CGPoint(x: 0, y: -110), .ended), with: nil)
    check(actions == [.start, .lock] && taps == 0,
      "Releasing a delayed locked gesture neither sends nor invokes the input tap")
    button.interrupt()
    check(actions == [.start, .lock], "Interrupting a locked touch preserves hands-free capture")

    actions = []; held = false
    _ = button.beginTracking(TimedTouch(start, .began), with: nil)
    _ = button.continueTracking(TimedTouch(start + 0.1, CGPoint(x: 20, y: 0), .moved), with: nil)
    _ = button.continueTracking(TimedTouch(start + 0.5, CGPoint(x: 0, y: -100), .moved), with: nil)
    button.endTracking(TimedTouch(start + 0.6, CGPoint(x: 0, y: -100), .ended), with: nil)
    check(actions.isEmpty && !held && taps == 0,
      "Movement before the physical hold threshold stays abandoned even when delivered late")

    actions = []
    _ = button.beginTracking(TimedTouch(start, .began), with: nil)
    _ = button.continueTracking(TimedTouch(start + 0.4, CGPoint(x: -110, y: 0), .moved), with: nil)
    button.endTracking(TimedTouch(start + 0.6, CGPoint(x: -110, y: 0), .ended), with: nil)
    check(actions == [.start, .cancel] && taps == 0,
      "A delayed hold can still explicitly cancel to the left without sending")

    actions = []
    _ = button.beginTracking(TimedTouch(start, .began), with: nil)
    button.endTracking(TimedTouch(start + 0.1, .ended), with: nil)
    check(actions.isEmpty && taps == 1,
      "A short input tap remains a tap despite late callback processing")
    _ = button.beginTracking(TimedTouch(start, .began), with: nil)
    button.endTracking(TimedTouch(start + 0.4, .ended), with: nil)
    check(actions.isEmpty && taps == 2,
      "Release cannot start an original when the stationary hold timer never ran")

    actions = []
    _ = button.beginTracking(TimedTouch(start, .began), with: nil)
    _ = button.continueTracking(TimedTouch(start + 0.3, .stationary), with: nil)
    _ = button.continueTracking(TimedTouch(start + 0.4, .moved), with: nil)
    check(actions == [.start], "Repeated held movement starts only one recording")
    button.cancelTracking(with: nil)
    check(actions == [.start, .cancel], "System cancellation retains the existing recording cancellation")

    actions = []; button.activation = .touchDown
    _ = button.beginTracking(TimedTouch(start, .began), with: nil)
    button.endTracking(TimedTouch(start + 0.1, .ended), with: nil)
    check(actions == [.start, .lock], "The microphone's immediate tap still records hands-free")
    button.interrupt()

    actions = []; button.activation = .hold
    let now = ProcessInfo.processInfo.systemUptime
    _ = button.beginTracking(TimedTouch(now, .began), with: nil)
    let deadline = ProcessInfo.processInfo.systemUptime + 4
    while actions.isEmpty && ProcessInfo.processInfo.systemUptime < deadline {
      try? await Task.sleep(for: .milliseconds(20))
    }
    check(actions == [.start] && held, "The stationary hold timer still starts recording")
    button.cancelTracking(with: nil)
    let cancelledCount = actions.count
    try? await Task.sleep(for: .milliseconds(300))
    check(actions.count == cancelledCount && actions == [.start, .cancel],
      "A cancelled timer cannot restart an interrupted recording")
    print("\(checks) UIKit voice tracking checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
