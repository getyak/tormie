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
  var highlightsOnPress = false
  var acceptsNewTouches = true
  func makeUIView(context: Context) -> VoiceTrackingButton { VoiceTrackingButton() }
  func updateUIView(_ view: VoiceTrackingButton, context: Context) {
    view.shortcut = shortcut; view.active = active; view.action = action
    view.cancelArmed = cancelArmed; view.holding = holding; view.tap = tap
    view.progress = progress
    view.activation = activation; view.interrupted = interrupted
    view.highlightsOnPress = highlightsOnPress
    view.acceptsNewTouches = acceptsNewTouches
    if highlightsOnPress { view.layer.cornerRadius = 12 }
    view.isEnabled = context.environment.isEnabled
    view.setImage(showsSymbol ? UIImage(systemName: active && shortcut == .voice ? "stop.fill" : shortcut.symbol,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 19)) : nil, for: .normal)
    view.tintColor = symbolTint ?? UIColor(liveInk)
    view.accessibilityLabel = label ?? (active ? "Finish recording" : shortcut.title)
    view.accessibilityHint = hint ?? (active ? "Saves the original to Notes on this device."
      : (shortcut == .voice ? "Tap to record hands-free. Hold and release to save. Slide up to lock or left to cancel."
        : "Tap for this shortcut. Hold to record audio; slide up to lock or left to cancel."))
    view.accessibilityValue = recording ? "Recording" : (active ? "Starting" : "Ready")
    view.accessibilityIdentifier = identifier ?? (shortcut == .voice ? "capture-direct-voice" : "capture-shortcut-" + shortcut.rawValue)
  }
  static func dismantleUIView(_ view: VoiceTrackingButton, coordinator: ()) { view.interrupt() }
}

struct VoiceRecordingModule: View {
  enum Destination {
    case notes, chat

    var actionTitle: String { self == .notes ? "Save" : "Send" }
    var actionSymbol: String { self == .notes ? "checkmark" : "arrow.up" }
    var accessibilityTitle: String { self == .notes ? "Save recording" : "Send recording" }
    var detail: String {
      switch self {
      case .notes: "Saves the original to Notes on this device."
      case .chat: "Saves on this device first, then sends to this chat."
      }
    }
  }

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
  var allowAuthorizedOfflineTranscription = false
  var finishing = false
  var destination: Destination = .notes
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @ScaledMetric(relativeTo: .body) private var readingHeight: CGFloat = 236
  @ScaledMetric(relativeTo: .body) private var transcriptHeight: CGFloat = 80
  @State private var contentHeight: CGFloat = 0
  @AppStorage("tormie.voice.live-text-explanation-seen") private var hasSeenLiveExplanation = false
  @AppStorage("tormie.voice.transcription-explanation-seen") private var hasSeenDeferredExplanation = false
  @State private var showedLiveExplanation = false
  @State private var showedDeferredExplanation = false
  @State private var showingOptions = false
  @State private var footerHeight: CGFloat = 72
  private var compactHeight: Bool { maximumHeight < 260 }

  var body: some View {
    VStack(spacing: 10) {
      ScrollView { content.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { contentHeight = $0 } }
        .scrollBounceBehavior(.basedOnSize)
        // A caption notice or the expanded options grow the content past the reading
        // height. A fixed height pushed the options row out of the panel, so the
        // panel now takes the height its content actually needs and only scrolls
        // once the available space is genuinely exhausted.
        .frame(height: min(max(contentHeight, readingHeight), max(0, maximumHeight - footerHeight - 42)))
        .accessibilityIdentifier("voice-recording-content")
      footer.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { footerHeight = $0 }
    }.padding(16)
      .background(livePaper, in: RoundedRectangle(cornerRadius: 26))
      .overlay { RoundedRectangle(cornerRadius: 26).strokeBorder(liveInk.opacity(0.10), lineWidth: 0.5).allowsHitTesting(false) }
      .shadow(color: .black.opacity(0.08), radius: 16, y: 6)
      .accessibilityElement(children: .contain).accessibilityIdentifier("capture-voice-module")
      .sensoryFeedback(.selection, trigger: cancelArmed)
      .sensoryFeedback(.impact(weight: .light), trigger: locked) { _, next in next }
      .onDisappear {
        if showedLiveExplanation { hasSeenLiveExplanation = true }
        if showedDeferredExplanation { hasSeenDeferredExplanation = true }
      }
  }

  private var content: some View {
    VStack(alignment: .leading, spacing: 8) {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 12) { status; recordingMode; Spacer(minLength: 0); timer }
        VStack(alignment: .leading, spacing: 4) {
          HStack(spacing: 12) { status; Spacer(minLength: 0); timer }
          recordingMode
        }
        VStack(alignment: .leading, spacing: 4) { status; recordingMode; timer }
      }
      VoiceInputLevel(capture: capture, cancelArmed: cancelArmed)
      if capture.liveCaptionsAvailable && capture.liveCaptions {
        Text("Live text · Doubao").font(.caption.weight(.medium)).foregroundStyle(liveReadingAnnotation)
          .accessibilityIdentifier("voice-live-provider")
      }
      if compactHeight { destinationNotice }
      transcriptViewport
      if let notice = capture.speechNotice { captionFailure(notice) }
      transcriptionOptions
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  private var transcriptViewport: some View {
    ScrollView {
      Group {
        if !capture.liveTranscript.isEmpty {
          Text(LiveCaptionWindow.preview(capture.liveTranscript)).foregroundStyle(liveInk)
            .accessibilityIdentifier("voice-live-transcript")
        } else {
          Text(capture.liveCaptionsAvailable && capture.liveCaptions ? "Live words will appear here." : "Audio only.")
            .foregroundStyle(liveReadingAnnotation)
        }
      }
      .font(.body).lineSpacing(4).fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 12).padding(.vertical, 10)
    }.defaultScrollAnchor(.bottom)
      .defaultScrollAnchor(.topLeading, for: .alignment)
      .scrollBounceBehavior(.basedOnSize)
      .frame(height: transcriptHeight).background(liveSurface, in: RoundedRectangle(cornerRadius: 12))
      .clipShape(RoundedRectangle(cornerRadius: 12))
      .accessibilityIdentifier("voice-transcript-viewport")
  }

  private func captionFailure(_ notice: String) -> some View {
    HStack(alignment: .center, spacing: 8) {
      Text(notice).font(.footnote).foregroundStyle(liveInk)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("voice-live-failure")
      Spacer(minLength: 0)
      if capture.recording && capture.liveCaptionsAvailable && capture.liveCaptions && notice != capture.error {
        Button(action: capture.retryLiveCaptions) {
          Image(systemName: "arrow.clockwise").foregroundStyle(liveVoiceTint).frame(width: 44, height: 44)
        }.buttonStyle(TormiePressStyle())
          .accessibilityLabel("Retry live text").accessibilityIdentifier("voice-live-retry")
      }
    }
  }

  private var transcriptionOptions: some View {
    let deferredChoice = VoiceTranscriptionChoice(store: store, allowDeferred: allowDeferredTranscription,
      allowAuthorizedOffline: allowAuthorizedOfflineTranscription)
    let hasChoices = capture.liveCaptionsAvailable || deferredChoice.isAvailable
    return VStack(alignment: .leading, spacing: 6) {
      Button { showingOptions.toggle() } label: {
        HStack(alignment: .center, spacing: 8) {
          VStack(alignment: .leading, spacing: 4) {
            Text("Transcription options").font(.footnote.weight(.medium))
            if capture.liveCaptionsAvailable && !hasSeenLiveExplanation {
              Text("Live text streams audio to Doubao while you speak.")
                .font(.caption).onAppear { showedLiveExplanation = true }
            } else if !capture.liveCaptionsAvailable && deferredChoice.isAvailable && !hasSeenDeferredExplanation {
              Text("Choose whether Doubao transcribes new recordings.")
                .font(.caption).onAppear { showedDeferredExplanation = true }
            }
          }.fixedSize(horizontal: false, vertical: true)
          Spacer(minLength: 0)
          Image(systemName: showingOptions ? "chevron.up" : "chevron.down").font(.caption.weight(.medium))
            .accessibilityHidden(true)
        }.frame(minHeight: 44).contentShape(Rectangle()).foregroundStyle(liveReadingAnnotation)
      }.buttonStyle(TormiePressStyle())
        .accessibilityValue(showingOptions ? "Expanded" : "Collapsed")
        .accessibilityIdentifier("voice-transcription-options")

      if showingOptions {
        if hasChoices {
          LiveCaptionControl(capture: capture)
          deferredChoice
        } else {
          Text("Transcription is unavailable for this recording.").font(.footnote)
            .foregroundStyle(liveReadingAnnotation).fixedSize(horizontal: false, vertical: true)
        }
      }
    }
  }

  private var footer: some View {
    VStack(alignment: .leading, spacing: 6) {
      if !compactHeight { destinationNotice }
      actions
    }
  }

  private var destinationNotice: some View {
    Text(destination.detail).font(.caption).foregroundStyle(liveReadingAnnotation)
      .fixedSize(horizontal: false, vertical: true)
      .accessibilityIdentifier("voice-save-destination")
  }

  @ViewBuilder private var actions: some View {
    if holding && !locked && !typeSize.isAccessibilitySize && !voiceOver {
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
    } else if typeSize.isAccessibilitySize && !compactHeight {
      VStack(spacing: 8) { finishButton; cancelButton }
    } else { HStack(spacing: 12) { cancelButton; finishButton } }
  }
  private var status: some View {
    HStack(spacing: 8) {
      Circle().fill(cancelArmed ? Color.red : liveVoiceTint).frame(width: 7, height: 7).accessibilityHidden(true)
      Text(finishing ? "Saving original…" : (capture.recording ? "Recording" : "Starting microphone…"))
        .font(.headline).foregroundStyle(liveInk).fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("voice-recording-state")
    }
  }
  @ViewBuilder private var recordingMode: some View {
    if cancelArmed && (typeSize.isAccessibilitySize || voiceOver) {
      Text("Release to cancel").font(.caption).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
    } else if locked && capture.recording {
      Text("Hands-free").font(.caption).foregroundStyle(liveReadingAnnotation).fixedSize(horizontal: false, vertical: true)
    }
  }
  private var timer: some View {
    Group {
      if let startedAt = capture.startedAt { Text(startedAt, style: .timer) }
      else { Text(Duration.seconds(capture.duration).formatted(.time(pattern: .minuteSecond))) }
    }.font(.subheadline.monospacedDigit()).foregroundStyle(liveReadingAnnotation)
      .contentTransition(.identity).fixedSize()
      .accessibilityIdentifier("voice-recording-elapsed")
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
      Label(destination.actionTitle, systemImage: destination.actionSymbol).font(.subheadline.weight(.semibold))
        .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, minHeight: 48)
        .contentShape(Capsule())
    }.buttonStyle(TormiePressStyle()).foregroundStyle(Color(.systemBackground)).background(liveVoiceTint, in: Capsule()).disabled(!capture.recording)
      .accessibilityLabel(destination.accessibilityTitle).accessibilityIdentifier("capture-voice-finish")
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
          .frame(maxWidth: .infinity).frame(height: 3 + pow(max(0, min(1, levels[index])), 0.7) * 29 * edge)
      }
    }.frame(height: 36).padding(.horizontal, 4)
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

/// A recording option drawn as a check chip. `Toggle` with `.toggleStyle(.button)` never
/// published its state to accessibility on this OS build — VoiceOver read "0" whether the
/// option was on or off — so the chip is a plain button that owns its own value. Both states
/// keep the same padding, so switching an option no longer shifts the rows below it.
private struct VoiceOptionChip: View {
  let title: String
  let isOn: Bool
  let hint: String
  let identifier: String
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      Label(title, systemImage: isOn ? "checkmark.circle.fill" : "circle")
        .font(.caption)
        .foregroundStyle(isOn ? liveVoiceTint : Color.secondary)
        .fixedSize(horizontal: false, vertical: true).frame(minHeight: 44)
        .padding(.horizontal, 12).padding(.vertical, 7)
        .background(Capsule().fill(isOn ? liveVoiceTint.opacity(0.2) : Color.clear))
        .contentShape(Capsule())
    }.buttonStyle(TormiePressStyle())
      .accessibilityLabel(title)
      .accessibilityHint(hint)
      .accessibilityIdentifier(identifier)
      .accessibilityValue(isOn ? "On" : "Off")
  }
}

private struct LiveCaptionControl: View {
  @Bindable var capture: VoiceCapture
  var body: some View {
    if capture.liveCaptionsAvailable {
      VoiceOptionChip(title: "Live text · Doubao", isOn: capture.liveCaptions,
        hint: "Streams this recording to Doubao while you speak. Language is recognized automatically.",
        identifier: "voice-live-captions") { capture.setLiveCaptions(!capture.liveCaptions) }
    }
  }
}

struct VoiceTranscriptionChoice: View {
  @Bindable var store: WorkspaceStore
  var allowDeferred = false
  var allowAuthorizedOffline = false
  var isAvailable: Bool {
    store.canTranscribeVoice || (allowDeferred && store.config == nil) ||
      (allowAuthorizedOffline && store.canQueueVoiceTranscription)
  }
  private var hint: String {
    if store.canTranscribeVoice { return "Sends this new recording to Doubao after it is saved on this device." }
    if allowAuthorizedOffline && store.canQueueVoiceTranscription {
      return "Keeps this new original’s transcription choice until the service is available."
    }
    return "Saves your transcription preference for when the service is available."
  }
  var body: some View {
    if isAvailable {
      VoiceOptionChip(title: store.canTranscribeVoice ? "Transcribe · Doubao" : "Transcribe when available",
        isOn: store.transcribeNewVoice, hint: hint, identifier: "voice-transcribe-choice") {
        store.transcribeNewVoice.toggle()
      }
      .onChange(of: store.transcribeNewVoice) { _, value in UserDefaults.standard.set(value, forKey: "tormie.voice.transcribe") }
    }
  }
}
