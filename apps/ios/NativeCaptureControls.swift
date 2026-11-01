import SwiftUI
import UIKit

/// Keep the same native tracking view under the finger while recording state
/// changes. A SwiftUI long-press recognizer would delay the first audio sample.
struct DirectVoiceControl: UIViewRepresentable {
  var active: Bool
  var recording: Bool
  var action: (VoicePressIntent.Action) -> Void
  var cancelArmed: (Bool) -> Void
  var holding: (Bool) -> Void
  func makeUIView(context: Context) -> VoiceTrackingButton { VoiceTrackingButton() }
  func updateUIView(_ view: VoiceTrackingButton, context: Context) {
    view.active = active; view.action = action; view.cancelArmed = cancelArmed; view.holding = holding
    view.setImage(UIImage(systemName: active ? "xmark" : "mic",
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 19)), for: .normal)
    view.tintColor = UIColor(liveInk)
    view.accessibilityLabel = active ? "Cancel recording" : "Record audio"
    view.accessibilityHint = active ? "Or choose Finish recording to keep it."
      : "Tap to start. Tap again to cancel. Hold and release to finish; slide up to cancel."
    view.accessibilityValue = recording ? "Recording" : (active ? "Starting" : "Ready")
    view.accessibilityIdentifier = "capture-direct-voice"
  }
  static func dismantleUIView(_ view: VoiceTrackingButton, coordinator: ()) { view.interrupt() }
}

final class VoiceTrackingButton: UIButton {
  var active = false
  var action: ((VoicePressIntent.Action) -> Void)?
  var cancelArmed: ((Bool) -> Void)?
  var holding: ((Bool) -> Void)?
  private var holdTask: Task<Void, Never>?
  private var intent = VoicePressIntent()
  private var origin = CGPoint.zero
  override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    origin = touch.location(in: self)
    let next = intent.begin(active: active, at: ProcessInfo.processInfo.systemUptime)
    holdTask?.cancel(); holding?(false)
    if next == .start {
      holdTask = Task { [weak self] in
        do { try await Task.sleep(for: .milliseconds(280)) } catch { return }
        guard let self, self.active, !Task.isCancelled,
          self.intent.isHeld(at: ProcessInfo.processInfo.systemUptime) else { return }
        self.holding?(true)
      }
    }
    send(next)
    return true
  }
  override func continueTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    let point = touch.location(in: self)
    let previous = intent.cancelArmed
    intent.move(x: point.x - origin.x, y: point.y - origin.y)
    if previous != intent.cancelArmed { cancelArmed?(intent.cancelArmed) }
    return true
  }
  override func endTracking(_ touch: UITouch?, with event: UIEvent?) {
    holdTask?.cancel(); holding?(false)
    if let touch { _ = continueTracking(touch, with: event) }
    send(intent.end(at: ProcessInfo.processInfo.systemUptime))
    cancelArmed?(false)
  }
  override func cancelTracking(with event: UIEvent?) { interrupt() }
  override func accessibilityActivate() -> Bool {
    send(active ? .cancel : .start)
    return true
  }
  func interrupt() {
    holdTask?.cancel(); holding?(false)
    send(intent.interrupt()); cancelArmed?(false)
  }
  private func send(_ next: VoicePressIntent.Action) { if next != .none { action?(next) } }
}

struct InlineRecordingStatus: View {
  @Bindable var capture: VoiceCapture
  var cancelArmed: Bool
  var holding: Bool
  var finish: () -> Void
  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: cancelArmed ? "xmark" : "record.circle")
        .foregroundStyle(cancelArmed ? .red : liveGreen).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        if let startedAt = capture.startedAt {
          Text(startedAt, style: .timer).font(.body.monospacedDigit())
        } else { Text("Starting…").font(.body) }
        Text(cancelArmed ? "Release to cancel" : (holding ? "Release to finish · slide up to cancel" : "Tap × to cancel"))
          .font(.caption).foregroundStyle(.secondary)
      }.frame(maxWidth: .infinity, alignment: .leading)
      Button(action: finish) {
        Image(systemName: "checkmark").font(.body.weight(.semibold)).frame(width: 44, height: 44)
      }.buttonStyle(TormiePressStyle()).disabled(!capture.recording)
        .accessibilityLabel("Finish recording").accessibilityIdentifier("capture-voice-finish")
    }.padding(.horizontal, 12).padding(.vertical, 6)
      .glassEffect(.regular, in: .capsule)
      .accessibilityElement(children: .contain)
      .sensoryFeedback(.selection, trigger: cancelArmed)
  }
}

struct CaptureShortcutSettings: View {
  @AppStorage(CaptureShortcuts.key) private var stored = ""
  private var shortcuts: [CaptureShortcut] { CaptureShortcuts.decode(stored) }
  var body: some View {
    Section("Capture shortcuts") {
      ForEach(0..<3) { slot in
        Picker(["Left", "Middle", "Right"][slot], selection: Binding(
          get: { shortcuts[slot] },
          set: { next in stored = CaptureShortcuts.encode(CaptureShortcuts.replacing(slot, with: next, in: shortcuts)) }
        )) {
          ForEach(CaptureShortcut.allCases) { action in
            Label(action.title, systemImage: action.symbol).tag(action)
          }
        }.accessibilityIdentifier("capture-shortcut-\(slot)")
      }
      Button("Restore default shortcuts") { stored = CaptureShortcuts.encode(CaptureShortcuts.defaults) }
      Text("The middle shortcut stays visible while reading. All capture options are also in the menu.")
        .font(.footnote).foregroundStyle(.secondary)
    }
  }
}
