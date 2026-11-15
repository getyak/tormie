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
  var activation: VoicePressIntent.Activation? = nil
  var interrupted: (() -> Void)? = nil
  var symbolTint: UIColor? = nil
  var label: String? = nil
  var hint: String? = nil
  var identifier: String? = nil
  var showsSymbol = true
  func makeUIView(context: Context) -> VoiceTrackingButton { VoiceTrackingButton() }
  func updateUIView(_ view: VoiceTrackingButton, context: Context) {
    view.shortcut = shortcut; view.active = active; view.action = action
    view.cancelArmed = cancelArmed; view.holding = holding; view.tap = tap
    view.progress = progress
    view.activation = activation; view.interrupted = interrupted
    view.isEnabled = context.environment.isEnabled
    view.setImage(showsSymbol ? UIImage(systemName: active && shortcut == .voice ? "stop.fill" : shortcut.symbol,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 19)) : nil, for: .normal)
    view.tintColor = symbolTint ?? UIColor(liveInk)
    view.accessibilityLabel = label ?? (active ? "Finish recording" : shortcut.title)
    view.accessibilityHint = hint ?? (active ? "Saves the recording and sends it in the background."
      : (shortcut == .voice ? "Tap to record hands-free. Hold and release to send. Slide up to lock; left to cancel."
        : "Tap for this shortcut. Hold to record audio; slide up to lock or left to cancel."))
    view.accessibilityValue = recording ? "Recording" : (active ? "Starting" : "Ready")
    view.accessibilityIdentifier = identifier ?? (shortcut == .voice ? "capture-direct-voice" : "capture-shortcut-" + shortcut.rawValue)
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
  var activation: VoicePressIntent.Activation?
  var interrupted: (() -> Void)?
  private var holdTask: Task<Void, Never>?
  private var intent = VoicePressIntent()
  private var origin = CGPoint.zero
  private var didStart = false
  override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
    origin = touch.location(in: window)
    let beganAt = ProcessInfo.processInfo.systemUptime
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
    send(intent.end(at: ProcessInfo.processInfo.systemUptime))
    cancelArmed?(false)
    progress?(VoiceGestureProgress())
  }
  override func cancelTracking(with event: UIEvent?) { super.cancelTracking(with: event); interrupt() }
  override func accessibilityActivate() -> Bool {
    if active { send(.finish) }
    else if shortcut == .voice { send(.start); send(.lock) }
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
  var allowDeferredTranscription = false
  var finishing = false
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var contentHeight: CGFloat = 240
  @State private var actionHeight: CGFloat = 52
  var body: some View {
    VStack(spacing: 12) {
      ScrollView {
        content.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { contentHeight = $0 }
      }.scrollBounceBehavior(.basedOnSize).scrollIndicators(.hidden)
        .frame(height: min(contentHeight, max(0, maximumHeight - actionHeight - 48)))
      actions.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { actionHeight = $0 }
    }.padding(18)
      .modifier(VoiceModuleSurface())
      .accessibilityElement(children: .contain).accessibilityIdentifier("capture-voice-module")
      .sensoryFeedback(.selection, trigger: cancelArmed)
      .sensoryFeedback(.impact(weight: .light), trigger: locked) { _, next in next }
  }
  private var content: some View {
    VStack(spacing: 14) {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 12) { status; Spacer(minLength: 0); timer }
        VStack(alignment: .leading, spacing: 8) { status; timer }.frame(maxWidth: .infinity, alignment: .leading)
      }
      VoiceInputLevel(capture: capture, cancelArmed: cancelArmed)
      VStack(alignment: .leading, spacing: 8) {
        if !capture.liveTranscript.isEmpty {
          Text(LiveCaptionWindow.preview(capture.liveTranscript)).font(.body).lineSpacing(4)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("voice-live-transcript")
        } else {
          Text(capture.liveCaptions && capture.liveCaptionsAvailable
            ? "Speak naturally. Your words appear here." : "Keep a thought, in your own voice.")
            .font(.body).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
        }
        if let notice = capture.speechNotice {
          HStack(alignment: .center, spacing: 8) {
            Text(notice).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button(action: capture.retryLiveCaptions) { Image(systemName: "arrow.clockwise").frame(width: 44, height: 44) }
              .accessibilityLabel("Retry live text").accessibilityIdentifier("voice-live-retry")
          }
        }
      }.padding(.vertical, 4)
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 8) { LiveCaptionControl(capture: capture); Spacer(minLength: 0); VoiceTranscriptionChoice(store: store, allowDeferred: allowDeferredTranscription) }
        VStack(alignment: .leading, spacing: 0) { LiveCaptionControl(capture: capture); VoiceTranscriptionChoice(store: store, allowDeferred: allowDeferredTranscription) }
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      if !capture.liveCaptionsAvailable {
        Text("Live text is unavailable. Your original audio will still be saved.")
          .font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
      }
    }.buttonStyle(TormiePressStyle())
  }
  @ViewBuilder private var actions: some View {
    if holding && !locked && !typeSize.isAccessibilitySize {
      HStack(spacing: 12) {
        Label(cancelArmed ? "Release to cancel" : "Slide to cancel", systemImage: "chevron.left")
          .foregroundStyle(cancelArmed ? Color.red : .secondary)
        Spacer(minLength: 0)
        ZStack {
          Circle().stroke(.primary.opacity(0.08), lineWidth: 2)
          Circle().trim(from: 0, to: progress.lock).stroke(liveVoiceTint, lineWidth: 2).rotationEffect(.degrees(-90))
          Image(systemName: "lock").foregroundStyle(liveVoiceTint)
        }.frame(width: 32, height: 32)
        Text("Slide up").foregroundStyle(.secondary)
      }.font(.caption).frame(minHeight: 48)
    } else if typeSize.isAccessibilitySize {
      VStack(spacing: 8) { finishButton; cancelButton }
    } else { HStack(spacing: 12) { cancelButton; finishButton } }
  }
  private var status: some View {
    HStack(spacing: 8) {
      Circle().fill(cancelArmed ? Color.red : liveVoiceTint).frame(width: 6, height: 6).accessibilityHidden(true)
      Text(finishing ? "Saving on this device…" : (cancelArmed ? "Release to cancel" : (capture.recording ? (locked ? "Hands-free" : "Listening") : "Starting…")))
        .font(.subheadline.weight(.medium)).fixedSize(horizontal: false, vertical: true)
    }
  }
  @ViewBuilder private var timer: some View {
    if let startedAt = capture.startedAt {
      Text(startedAt, style: .timer).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
        .contentTransition(.identity).fixedSize()
    }
  }
  private var cancelButton: some View {
    Button(role: .cancel, action: cancel) {
      Text("Cancel").font(.subheadline).fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, minHeight: 48).contentShape(Capsule())
    }.buttonStyle(TormiePressStyle()).foregroundStyle(.primary).background(.quaternary, in: Capsule())
      .accessibilityIdentifier("capture-voice-cancel")
  }
  private var finishButton: some View {
    Button(action: finish) {
      Label("Send", systemImage: "arrow.up").font(.subheadline.weight(.semibold))
        .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, minHeight: 48)
        .contentShape(Capsule())
    }.buttonStyle(TormiePressStyle()).foregroundStyle(Color(.systemBackground)).background(liveVoiceTint, in: Capsule()).disabled(!capture.recording)
      .accessibilityLabel("Send recording").accessibilityIdentifier("capture-voice-finish")
  }
}

private struct VoiceModuleSurface: ViewModifier {
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  func body(content: Content) -> some View {
    if #available(iOS 26, *), !reduceTransparency {
      content.glassEffect(.regular.tint(liveVoiceTint.opacity(0.04)), in: .rect(cornerRadius: 30))
        .shadow(color: .black.opacity(0.06), radius: 20, y: 8)
    } else {
      content.background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 30))
        .overlay { RoundedRectangle(cornerRadius: 30).stroke(.primary.opacity(0.08), lineWidth: 0.5) }
    }
  }
}

/// A tapered history of measured microphone power. Silence stays flat. Meter
/// updates are isolated from live text, layout and the workspace feed.
private struct VoiceInputLevel: View {
  var capture: VoiceCapture
  var cancelArmed: Bool
  @State private var levels = Array(repeating: 0.0, count: 44)
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    HStack(alignment: .center, spacing: 3) {
      ForEach(levels.indices, id: \.self) { index in
        let edge = 0.3 + 0.7 * sin(Double(index + 1) / Double(levels.count + 1) * .pi)
        Capsule().fill(cancelArmed ? Color.red : liveVoiceTint)
          .opacity(0.28 + edge * 0.65)
          .frame(maxWidth: .infinity).frame(height: 3 + pow(max(0, min(1, levels[index])), 0.7) * 41 * edge)
      }
    }.frame(height: 52).padding(.horizontal, 8)
      .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: levels)
      .accessibilityElement(children: .ignore).accessibilityLabel("Microphone input level")
      .task(id: capture.recording) {
        levels = Array(repeating: 0, count: 44)
        while capture.recording && !Task.isCancelled {
          levels.removeFirst(); levels.append(capture.microphoneLevel())
          do { try await Task.sleep(for: .milliseconds(80)) } catch { return }
        }
      }
  }
}

struct CaptureShortcutSettings: View {
  @AppStorage(CaptureShortcuts.key) private var stored = ""
  private var shortcuts: [CaptureShortcut] { CaptureShortcuts.decode(stored) }
  var body: some View {
    Section("Capture shortcuts") {
      HStack(spacing: 4) {
        ForEach(Array(shortcuts.enumerated()), id: \.offset) { slot, action in
          Menu {
            ForEach(CaptureShortcut.allCases) { next in
              Button {
                stored = CaptureShortcuts.encode(CaptureShortcuts.replacing(slot, with: next, in: shortcuts))
              } label: {
                Label(next.title, systemImage: next == action ? "checkmark" : next.symbol)
              }
              .accessibilityIdentifier("capture-choice-\(slot)-\(next.rawValue)")
            }
          } label: {
            Image(systemName: action.symbol).font(.title3)
              .foregroundStyle(slot == 1 ? liveGreen : liveInk)
              .frame(width: 52, height: 52)
              .background(slot == 1 ? liveGreen.opacity(0.08) : .clear, in: Circle())
          }.accessibilityLabel("\(["Left", "Middle", "Right"][slot]) capture button, \(action.title)")
            .accessibilityHint("Choose a different action")
            .accessibilityIdentifier("capture-preview-\(slot)")
        }
      }.padding(4).background(.thinMaterial, in: Capsule())
        .frame(maxWidth: .infinity).padding(.vertical, 12)
        .listRowBackground(Color.clear)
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
      Text("Choose what each of the three buttons does. The middle button stays visible while reading; every action is also in the menu.")
        .font(.footnote).foregroundStyle(.secondary)
    }
  }
}

struct LiveCaptionPreview: View {
  @Bindable var capture: VoiceCapture
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      LiveCaptionControl(capture: capture)
      if !capture.liveTranscript.isEmpty {
        Text(capture.liveTranscript).font(.body).lineSpacing(4).textSelection(.enabled)
          .accessibilityIdentifier("voice-live-transcript")
      }
      if let notice = capture.speechNotice { Text(notice).font(.caption).foregroundStyle(.secondary) }
    }
  }
}

private struct LiveCaptionControl: View {
  @Bindable var capture: VoiceCapture
  var body: some View {
    if capture.liveCaptionsAvailable {
      Toggle(isOn: Binding(get: { capture.liveCaptions }, set: { capture.setLiveCaptions($0) })) {
        Label("Live text · Doubao", systemImage: capture.liveCaptions ? "checkmark.circle.fill" : "circle")
          .foregroundStyle(capture.liveCaptions ? liveVoiceTint : Color.secondary).frame(minHeight: 44)
      }.font(.caption).toggleStyle(.button).tint(liveVoiceTint)
        .accessibilityHint("Streams this recording to Doubao while you speak. Language is recognized automatically.")
        .accessibilityIdentifier("voice-live-captions")
        .accessibilityValue(capture.liveCaptions ? "On" : "Off")
    }
  }
}

struct VoiceTranscriptionChoice: View {
  @Bindable var store: WorkspaceStore
  var allowDeferred = false
  var body: some View {
    if store.canTranscribeVoice || (allowDeferred && store.config == nil) {
      Toggle(isOn: $store.transcribeNewVoice) {
        Label(store.config == nil ? "Transcribe when available" : "Transcribe · Doubao", systemImage: store.transcribeNewVoice ? "checkmark.circle.fill" : "circle")
          .foregroundStyle(store.transcribeNewVoice ? liveVoiceTint : Color.secondary).frame(minHeight: 44)
      }.font(.caption).toggleStyle(.button).tint(liveVoiceTint)
        .accessibilityHint(store.config == nil ? "Keeps this new original's transcription choice until the service is available." : "Sends this new recording to Doubao after it is saved on this device.")
        .accessibilityIdentifier("voice-transcribe-choice")
        .accessibilityValue(store.transcribeNewVoice ? "On" : "Off")
        .onChange(of: store.transcribeNewVoice) { _, value in UserDefaults.standard.set(value, forKey: "tormie.voice.transcribe") }
    }
  }
}
