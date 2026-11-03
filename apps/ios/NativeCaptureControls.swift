import SwiftUI
import UIKit

/// Stable UIKit tracking survives the recording module appearing above the finger.
/// Side shortcuts keep their tap action and share the same hold-to-record gesture.
struct DirectVoiceControl: UIViewRepresentable {
  var shortcut: CaptureShortcut = .voice
  var active: Bool
  var recording: Bool
  var action: (VoicePressIntent.Action) -> Void
  var cancelArmed: (Bool) -> Void
  var holding: (Bool) -> Void
  var progress: (VoiceGestureProgress) -> Void = { _ in }
  var tap: () -> Void = {}
  func makeUIView(context: Context) -> VoiceTrackingButton { VoiceTrackingButton() }
  func updateUIView(_ view: VoiceTrackingButton, context: Context) {
    view.shortcut = shortcut; view.active = active; view.action = action
    view.cancelArmed = cancelArmed; view.holding = holding; view.tap = tap
    view.progress = progress
    view.setImage(UIImage(systemName: active && shortcut == .voice ? "stop.fill" : shortcut.symbol,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 19)), for: .normal)
    view.tintColor = UIColor(liveInk)
    view.accessibilityLabel = active ? "Finish recording" : shortcut.title
    view.accessibilityHint = active ? "Saves the recording and sends it in the background."
      : (shortcut == .voice ? "Tap to record hands-free. Hold and release to send. Slide up to lock; left to cancel."
        : "Tap for this shortcut. Hold to record audio; slide up to lock or left to cancel.")
    view.accessibilityValue = recording ? "Recording" : (active ? "Starting" : "Ready")
    view.accessibilityIdentifier = shortcut == .voice ? "capture-direct-voice" : "capture-shortcut-" + shortcut.rawValue
  }
  static func dismantleUIView(_ view: VoiceTrackingButton, coordinator: ()) { view.interrupt() }
}

final class VoiceTrackingButton: UIButton {
  var shortcut: CaptureShortcut = .voice
  var active = false
  var action: ((VoicePressIntent.Action) -> Void)?
  var cancelArmed: ((Bool) -> Void)?
  var holding: ((Bool) -> Void)?
  var tap: (() -> Void)?
  var progress: ((VoiceGestureProgress) -> Void)?
  private var holdTask: Task<Void, Never>?
  private var intent = VoicePressIntent()
  private var origin = CGPoint.zero
  private var didStart = false
  override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    origin = touch.location(in: self)
    let beganAt = ProcessInfo.processInfo.systemUptime
    didStart = false
    let next = intent.begin(active: active, at: beganAt, activation: shortcut == .voice ? .touchDown : .hold)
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
    let point = touch.location(in: self)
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
    send(intent.end(at: ProcessInfo.processInfo.systemUptime))
    cancelArmed?(false)
    progress?(VoiceGestureProgress())
  }
  override func cancelTracking(with event: UIEvent?) { interrupt() }
  override func accessibilityActivate() -> Bool {
    if active { send(.finish) }
    else if shortcut == .voice { send(.start); send(.lock) }
    else { tap?() }
    return true
  }
  func interrupt() {
    holdTask?.cancel(); holding?(false)
    send(intent.interrupt()); cancelArmed?(false)
    progress?(VoiceGestureProgress())
  }
  private func send(_ next: VoicePressIntent.Action) {
    if next == .shortcut { tap?(); return }
    if next == .start { didStart = true }
    if next != .none { action?(next) }
  }
}

struct VoiceRecordingModule: View {
  @Bindable var capture: VoiceCapture
  @Bindable var store: WorkspaceStore
  var cancelArmed: Bool
  var holding: Bool
  var locked: Bool
  var maximumHeight: CGFloat
  var progress = VoiceGestureProgress()
  var finish: () -> Void
  var cancel: () -> Void
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var contentHeight: CGFloat = 180
  var body: some View {
    ScrollView {
      content.padding(16)
        .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { contentHeight = $0 }
    }.scrollBounceBehavior(.basedOnSize).scrollIndicators(.hidden)
      .frame(height: min(contentHeight, maximumHeight))
      .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 26))
      .clipShape(RoundedRectangle(cornerRadius: 26))
      .overlay { RoundedRectangle(cornerRadius: 26).stroke(.primary.opacity(0.08), lineWidth: 0.5) }
      .accessibilityElement(children: .contain).accessibilityIdentifier("capture-voice-module")
      .sensoryFeedback(.selection, trigger: cancelArmed)
      .sensoryFeedback(.impact(weight: .light), trigger: locked) { _, next in next }
  }
  private var content: some View {
    VStack(spacing: 10) {
      if typeSize.isAccessibilitySize {
        VStack(alignment: .leading, spacing: 8) { status; timer }
          .frame(maxWidth: .infinity, alignment: .leading)
      } else {
        HStack(spacing: 10) { status; Spacer(minLength: 0); timer }
      }
      VoiceInputLevel(capture: capture, cancelArmed: cancelArmed)
      if !capture.liveTranscript.isEmpty {
        Text(capture.liveTranscript).font(.body).lineSpacing(3).lineLimit(3)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityIdentifier("voice-live-transcript")
      }
      if let notice = capture.speechNotice {
        Text(notice).font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
      }
      HStack {
        Menu { CaptionOptions(capture: capture) } label: {
          Label("Captions", systemImage: "captions.bubble").font(.caption)
            .frame(minHeight: 44)
        }.accessibilityIdentifier("voice-caption-options")
        Spacer(minLength: 8)
        VoiceTranscriptionChoice(store: store)
      }
      if holding && !locked && !typeSize.isAccessibilitySize {
        HStack(spacing: 12) {
          Label(cancelArmed ? "Release to cancel" : "Slide to cancel", systemImage: "chevron.left")
            .foregroundStyle(cancelArmed ? Color.red : .secondary)
          Spacer(minLength: 0)
          ZStack {
            Circle().stroke(.primary.opacity(0.08), lineWidth: 2)
            Circle().trim(from: 0, to: progress.lock).stroke(liveGreen, lineWidth: 2).rotationEffect(.degrees(-90))
            Image(systemName: "lock").foregroundStyle(liveGreen)
          }.frame(width: 32, height: 32)
          Text("Slide up").foregroundStyle(.secondary)
        }.font(.caption).frame(minHeight: 44)
      } else if typeSize.isAccessibilitySize {
        VStack(spacing: 12) { finishButton; cancelButton }
      } else { HStack(spacing: 12) { cancelButton; finishButton } }
    }.buttonStyle(TormiePressStyle())
  }
  private var status: some View {
    HStack(spacing: 10) {
      Image(systemName: cancelArmed ? "trash" : (locked ? "lock.fill" : "mic.fill"))
        .foregroundStyle(cancelArmed ? .red : liveGreen).accessibilityHidden(true)
      Text(cancelArmed ? "Release to cancel" : (capture.recording ? (locked ? "Hands-free" : "Listening") : "Starting…"))
        .font(.subheadline.weight(.medium)).fixedSize(horizontal: false, vertical: true)
    }
  }
  @ViewBuilder private var timer: some View {
    if let startedAt = capture.startedAt {
      Text(startedAt, style: .timer).font(.title3.monospacedDigit()).contentTransition(.identity)
        .fixedSize()
    }
  }
  private var cancelButton: some View {
    Button("Cancel", role: .cancel, action: cancel)
      .fixedSize(horizontal: false, vertical: true).padding(.vertical, 4)
      .frame(maxWidth: .infinity, minHeight: 44).background(.quaternary, in: Capsule())
      .accessibilityIdentifier("capture-voice-cancel")
  }
  private var finishButton: some View {
    Button(action: finish) {
      Label("Send", systemImage: "arrow.up").fontWeight(.semibold)
        .fixedSize(horizontal: false, vertical: true).padding(.vertical, 4)
        .frame(maxWidth: .infinity, minHeight: 44)
    }.foregroundStyle(.white).background(liveGreen, in: Capsule()).disabled(!capture.recording)
      .accessibilityLabel("Send recording").accessibilityIdentifier("capture-voice-finish")
  }
}

/// Only this small view refreshes for metering; every bar is measured microphone
/// power. Silence stays flat, and no decorative waveform claims to be audio.
private struct VoiceInputLevel: View {
  var capture: VoiceCapture
  var cancelArmed: Bool
  @State private var levels = Array(repeating: 0.0, count: 24)
  var body: some View {
    HStack(alignment: .center, spacing: 4) {
      ForEach(levels.indices, id: \.self) { index in
        Capsule().fill(cancelArmed ? Color.red : liveGreen)
          .frame(maxWidth: .infinity).frame(height: 3 + levels[index] * 29)
      }
    }.frame(height: 36).accessibilityLabel("Microphone input level")
      .task(id: capture.recording) {
        levels = Array(repeating: 0, count: 24)
        while capture.recording && !Task.isCancelled {
          levels.removeFirst(); levels.append(capture.microphoneLevel())
          do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
        }
      }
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

struct LiveCaptionPreview: View {
  @Bindable var capture: VoiceCapture
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Toggle("Live captions", isOn: Binding(get: { capture.liveCaptions }, set: { capture.setLiveCaptions($0) }))
          .font(.subheadline).tint(liveGreen)
        Menu { CaptionOptions(capture: capture) } label: { Image(systemName: "globe").frame(width: 44, height: 44) }
          .accessibilityLabel("Caption language")
      }
      if !capture.liveTranscript.isEmpty {
        Text(capture.liveTranscript).font(.body).lineSpacing(4).textSelection(.enabled)
          .accessibilityIdentifier("voice-live-transcript")
      }
      if let notice = capture.speechNotice { Text(notice).font(.caption).foregroundStyle(.secondary) }
    }
  }
}

private struct CaptionOptions: View {
  @Bindable var capture: VoiceCapture
  var body: some View {
    Toggle("Live captions", isOn: Binding(get: { capture.liveCaptions }, set: { capture.setLiveCaptions($0) }))
    Picker("Caption language", selection: Binding(get: { capture.captionLanguage }, set: { capture.setCaptionLanguage($0) })) {
      ForEach(VoiceCaptionLanguage.allCases) { language in Text(language.title).tag(language) }
    }
    Text("Live captions stay on this device.")
  }
}

struct VoiceTranscriptionChoice: View {
  @Bindable var store: WorkspaceStore
  var body: some View {
    if store.canTranscribeVoice {
      Toggle(isOn: $store.transcribeNewVoice) {
        Label("Transcribe · Doubao", systemImage: "text.bubble")
      }.font(.caption).toggleStyle(.button).tint(liveGreen).frame(minHeight: 44)
        .accessibilityHint("Sends this new recording to Doubao after it is saved on this device.")
        .accessibilityIdentifier("voice-transcribe-choice")
        .onChange(of: store.transcribeNewVoice) { _, value in UserDefaults.standard.set(value, forKey: "tormie.voice.transcribe") }
    }
  }
}
