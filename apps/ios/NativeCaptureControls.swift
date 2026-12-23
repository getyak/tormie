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
  @Environment(\.interfaceLanguage) private var language
  func makeUIView(context: Context) -> VoiceTrackingButton { VoiceTrackingButton() }
  func updateUIView(_ view: VoiceTrackingButton, context: Context) {
    view.shortcut = shortcut; view.active = active; view.action = action
    view.cancelArmed = cancelArmed; view.holding = holding; view.tap = tap
    view.progress = progress
    view.activation = activation; view.interrupted = interrupted
    view.highlightsOnPress = highlightsOnPress
    view.acceptsNewTouches = acceptsNewTouches
    view.isAccessibilityElement = acceptsNewTouches
    view.accessibilityElementsHidden = !acceptsNewTouches
    if highlightsOnPress { view.layer.cornerRadius = 12 }
    view.isEnabled = context.environment.isEnabled
    view.setImage(showsSymbol ? UIImage(systemName: active && shortcut == .voice ? "stop.fill" : shortcut.symbol,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 19)) : nil, for: .normal)
    view.tintColor = symbolTint ?? UIColor(liveInk)
    guard acceptsNewTouches else {
      view.accessibilityLabel = nil
      view.accessibilityHint = nil
      view.accessibilityValue = nil
      view.accessibilityIdentifier = nil
      return
    }
    view.accessibilityLabel = label ?? (active ? language.text(.iosCaptureFinish) : shortcut.title(language))
    view.accessibilityHint = hint ?? (active ? language.text(.iosCaptureSavedHint)
      : language.text(shortcut == .voice ? .iosCaptureVoiceHint : .iosCaptureShortcutHint))
    view.accessibilityValue = language.text(recording ? .iosCaptureRecordingValue
      : (active ? .iosCaptureStartingValue : .iosCaptureReadyValue))
    view.accessibilityIdentifier = identifier ?? (shortcut == .voice ? "capture-direct-voice" : "capture-shortcut-" + shortcut.rawValue)
  }
  static func dismantleUIView(_ view: VoiceTrackingButton, coordinator: ()) { view.interrupt() }
}

struct VoiceRecordingModule: View {
  enum Destination {
    case notes, chat, draft

    var actionTitle: InterfaceMessage { self == .draft ? .iosRecTranscribe : self == .notes ? .iosRecPreview : .chatSend }
    func accessibilityTitle(_ language: InterfaceLanguage) -> String {
      switch self {
      case .draft: language.text(.iosRecTranscribe)
      case .notes: language.text(.iosCaptureStopReview)
      case .chat: language.text(.iosCaptureSendRecording)
      }
    }
    func detail(_ language: InterfaceLanguage) -> String {
      switch self {
      case .draft: language.text(.iosRecDraftDetail)
      case .notes: language.text(.iosCaptureStopReviewDetail)
      case .chat: language.text(.iosCaptureSendDetail)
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
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.interfaceLanguage) private var language
  @State private var contentHeight: CGFloat = 62
  @State private var footerHeight: CGFloat = 44
  @State private var showingOptions = false

  private var cloudOn: Bool { capture.liveCaptionsAvailable && capture.liveCaptions }
  private var liveTextOn: Bool { cloudOn || capture.devicePreviewEnabled }
  private var waitingText: String {
    if !capture.recording { return language.text(.watchStarting) }
    if cloudOn && (!capture.devicePreviewEnabled || capture.devicePreview.unavailable) {
      return language.text(.iosRecWait)
    }
    if capture.devicePreview.unavailable { return language.text(.iosRecUnavailable) }
    return language.text(.watchListening)
  }
  private var deferredChoice: VoiceTranscriptionChoice {
    VoiceTranscriptionChoice(store: store, allowDeferred: allowDeferredTranscription,
      allowAuthorizedOffline: allowAuthorizedOfflineTranscription)
  }
  private var trackingGesture: Bool { holding && !locked && !voiceOver && !typeSize.isAccessibilitySize }
  private var recordingStatus: String {
    if cancelArmed { return language.text(.iosRecReleaseCancel) }
    if finishing { return language.text(destination == .draft ? .watchProgress : destination == .notes ? .prefsSaving : .iosRecSending) }
    return language.text(capture.recording ? .watchRecording : .watchStarting)
  }

  var body: some View {
    VStack(spacing: 8) {
      ScrollView {
        content.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { contentHeight = $0 }
      }
      .scrollBounceBehavior(.basedOnSize)
      .frame(height: min(contentHeight, max(0, maximumHeight - footerHeight - 32)))
      .accessibilityIdentifier("voice-recording-content")
      footer.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { footerHeight = $0 }
    }
    .padding(.horizontal, 18).padding(.vertical, 12)
    .background(livePaper, in: .rect(cornerRadius: 22))
    .shadow(color: .black.opacity(0.10), radius: 14, y: 4)
    .accessibilityElement(children: .contain).accessibilityIdentifier("capture-voice-module")
    .sensoryFeedback(.selection, trigger: cancelArmed)
    .sensoryFeedback(.impact(weight: .light), trigger: locked) { _, next in next }
  }

  private var content: some View {
    VStack(alignment: .leading, spacing: 8) {
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline) { status.fixedSize(); Spacer(minLength: 8); timer }
        VStack(alignment: .leading, spacing: 2) { status; timer }
      }
      RecordingTrace(isSampling: capture.recording && scenePhase == .active, readLevel: capture.microphoneLevel)
        .frame(height: 38).id(capture.selectedID)
      if liveTextOn || !capture.visiblePreview.isEmpty {
        VoiceCaptionViewport(text: capture.visiblePreview, placeholder: waitingText)
      }
      if let notice = capture.speechNotice { captionFailure(notice) }
      if showingOptions { transcriptionOptions }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  private func captionFailure(_ notice: String) -> some View {
    let canRetry = capture.recording && cloudOn && notice != capture.error
    return HStack(spacing: 8) {
      Text(canRetry ? "Doubao paused" : notice).font(.footnote)
        .foregroundStyle(liveReadingAnnotation).fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("voice-live-failure")
      Spacer(minLength: 0)
      if canRetry {
        Button(action: capture.retryLiveCaptions) {
          Image(systemName: "arrow.clockwise").font(.subheadline.weight(.medium))
            .foregroundStyle(liveVoiceTint).frame(width: 44, height: 44)
        }.buttonStyle(TormiePressStyle())
          .accessibilityLabel(language.text(.watchRetry)).accessibilityIdentifier("voice-live-retry")
      }
    }
  }

  private var transcriptionOptions: some View {
    VStack(alignment: .leading, spacing: 0) {
      Divider()
      LiveCaptionControl(capture: capture)
      if destination != .draft { deferredChoice }
      if capture.liveCaptionsAvailable {
        Text(language.text(.iosRecWait)).font(.caption)
          .foregroundStyle(liveReadingAnnotation)
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
      .padding(.top, 5)
      .transition(.opacity)
  }

  private var status: some View {
    HStack(spacing: 7) {
      Circle().fill(cancelArmed || capture.recording ? recordingRed : liveReadingAnnotation)
        .frame(width: 6, height: 6).accessibilityHidden(true)
      Text(recordingStatus).font(.subheadline.weight(.semibold)).foregroundStyle(liveInk)
        .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("voice-recording-state")
      if locked && capture.recording && !cancelArmed {
        Image(systemName: "lock.fill").font(.caption2).foregroundStyle(liveReadingAnnotation)
          .accessibilityLabel(language.text(.iosVoiceHandsFree)).accessibilityIdentifier("voice-hands-free")
      }
    }
  }

  private var timer: some View {
    Group {
      if let startedAt = capture.startedAt { Text(startedAt, style: .timer) }
      else { Text(Duration.seconds(capture.duration).formatted(.time(pattern: .minuteSecond))) }
    }.font(.subheadline.monospacedDigit()).foregroundStyle(liveReadingAnnotation)
      .fixedSize().contentTransition(reduceMotion ? .identity : .numericText())
      .accessibilityIdentifier("voice-recording-elapsed")
  }

  @ViewBuilder private var footer: some View {
    if trackingGesture {
      HStack(spacing: 8) {
        Label(language.text(.iosRecSlideCancel), systemImage: "chevron.left")
          .foregroundStyle(cancelArmed ? recordingRed : liveReadingAnnotation)
        Spacer(minLength: 0)
        Label(language.text(.iosRecLock), systemImage: "lock").foregroundStyle(liveVoiceTint)
          .symbolEffect(.bounce, value: !reduceMotion && progress.lock >= 0.85)
      }.font(.footnote).frame(minHeight: 44)
    } else if typeSize.isAccessibilitySize {
      VStack(alignment: .leading, spacing: 4) {
        optionsButton
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 6) { cancelButton; Spacer(minLength: 4); finishButton }
          VStack(alignment: .leading, spacing: 4) { finishButton; cancelButton }
        }
      }
    } else {
      HStack(spacing: 8) {
        optionsButton.layoutPriority(1)
        Spacer(minLength: 0)
        cancelButton
        finishButton
      }
    }
  }

  private var optionsButton: some View {
    let title = language.text(liveTextOn ? .iosRecLive : (deferredChoice.isAvailable && store.transcribeNewVoice ? .iosRecTranscribe : .notesTypeText))
    return Button {
      withAnimation(reduceMotion ? nil : .smooth(duration: 0.20)) { showingOptions.toggle() }
    } label: {
      Label(title, systemImage: "captions.bubble")
        .font(.footnote.weight(.medium)).foregroundStyle(liveTextOn || showingOptions ? liveVoiceTint : liveReadingAnnotation)
        .frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(.rect)
    }.buttonStyle(TormiePressStyle())
      .accessibilityLabel(language.text(.iosVoiceOptions))
      .accessibilityValue(language.text(showingOptions ? .iosExpanded : .iosCollapsed))
      .accessibilityHint(language.text(cloudOn ? .iosVoiceOptionsStream : .iosVoiceOptionsChoose))
      .accessibilityIdentifier("voice-transcription-options")
  }

  private var cancelButton: some View {
    Button(role: .cancel, action: cancel) {
      Text(language.text(.prefsCancel)).font(.subheadline.weight(.medium)).foregroundStyle(liveReadingAnnotation)
        .padding(.horizontal, 5).frame(minWidth: 44, minHeight: 44).contentShape(.rect)
    }.buttonStyle(TormiePressStyle())
      .accessibilityIdentifier("capture-voice-cancel")
  }

  private var finishButton: some View {
    Button(action: finish) {
      Text(language.text(destination.actionTitle)).font(.subheadline.weight(.semibold))
        .padding(.horizontal, 20).frame(minWidth: 62, minHeight: 44).contentShape(.capsule)
    }.buttonStyle(TormiePressStyle())
      .foregroundStyle(Color(.systemBackground)).background(liveVoiceTint, in: .capsule)
      .disabled(!capture.recording || finishing).opacity(capture.recording && !finishing ? 1 : 0.5)
      .accessibilityLabel(destination.accessibilityTitle(language)).accessibilityHint(destination.detail(language))
      .accessibilityIdentifier("capture-voice-finish")
  }
}

/// A fixed reading window follows the newest words without repositioning the
/// controls. An explicit scroll keeps the newest line visible after revisions
/// of equal length, where a default scroll anchor alone would not run.
struct VoiceCaptionViewport: View {
  let text: String
  let placeholder: String
  @ScaledMetric(relativeTo: .subheadline) private var lineHeight: CGFloat = 22
  @State private var scrolled = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  var body: some View {
    let tail = LiveCaptionWindow.preview(text)
    ScrollViewReader { reader in
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          if tail.isEmpty {
            Text(placeholder).foregroundStyle(liveReadingAnnotation)
              .accessibilityIdentifier("voice-live-awaiting")
          } else {
            Text(tail).foregroundStyle(liveInk)
              .accessibilityIdentifier("voice-live-transcript")
          }
          Color.clear.frame(height: 1).id("latest-phrase").accessibilityHidden(true)
        }.font(.subheadline).lineSpacing(4)
          .fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, alignment: .leading)
      }.defaultScrollAnchor(.bottom)
        .defaultScrollAnchor(.topLeading, for: .alignment)
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: lineHeight * 3)
        .onScrollGeometryChange(for: Bool.self, of: { $0.contentOffset.y + $0.contentInsets.top > 1 }) { _, value in
          scrolled = value
        }
        .mask {
          LinearGradient(stops: [.init(color: scrolled ? .clear : .black, location: 0),
            .init(color: .black, location: 0.09)], startPoint: .top, endPoint: .bottom)
        }
        .accessibilityIdentifier("voice-transcript-viewport")
        .onChange(of: tail) { _, _ in
          guard !voiceOver else { return }
          withAnimation(reduceMotion ? nil : .easeOut(duration: 0.14)) {
            reader.scrollTo("latest-phrase", anchor: .bottom)
          }
        }
    }
  }
}

struct CaptureShortcutSettings: View {
  @Environment(\.interfaceLanguage) private var language
  @AppStorage(CaptureShortcuts.key) private var stored = ""
  private var shortcuts: [CaptureShortcut] { CaptureShortcuts.decode(stored) }
  private func sideTitle(_ slot: Int) -> String {
    language.text([.iosCaptureSideLeft, .iosCaptureSideMiddle, .iosCaptureSideRight][slot])
  }
  private func shortcut(at slot: Int) -> Binding<CaptureShortcut> {
    Binding(get: { shortcuts[slot] }, set: { next in
      stored = CaptureShortcuts.encode(CaptureShortcuts.replacing(slot, with: next, in: shortcuts))
    })
  }
  var body: some View {
    Section {
      HStack(spacing: 4) {
        ForEach(Array(shortcuts.enumerated()), id: \.offset) { slot, action in
          Menu {
            Picker(action.title(language), selection: shortcut(at: slot)) {
              ForEach(CaptureShortcut.allCases) { next in
                Label(next.title(language), systemImage: next.symbol).tag(next)
                  .accessibilityIdentifier("capture-choice-\(slot)-\(next.rawValue)")
              }
            }.pickerStyle(.inline)
          } label: {
            Image(systemName: action.symbol).font(.title3)
              .foregroundStyle(slot == 1 ? liveGreen : liveInk)
              .frame(width: 52, height: 52)
              .background(slot == 1 ? liveGreen.opacity(0.08) : .clear, in: Circle())
          }.accessibilityLabel(language.text(.iosCaptureSlotLabel)
            .replacingOccurrences(of: "{side}", with: sideTitle(slot))
            .replacingOccurrences(of: "{action}", with: action.title(language)))
            .accessibilityHint(language.text(.iosCaptureChooseAction))
            .accessibilityIdentifier("capture-preview-\(slot)")
        }
      }.padding(4).background(liveSurface, in: Capsule())
        .frame(maxWidth: .infinity).padding(.vertical, 8)
      ForEach(0..<3) { slot in
        Picker(sideTitle(slot), selection: shortcut(at: slot)) {
          ForEach(CaptureShortcut.allCases) { action in
            Label(action.title(language), systemImage: action.symbol).tag(action)
          }
        }.accessibilityIdentifier("capture-shortcut-\(slot)")
      }
      Button(language.text(.iosCaptureRestore)) { stored = CaptureShortcuts.encode(CaptureShortcuts.defaults) }
    } header: {
      Text(language.text(.iosCaptureShortcuts))
    } footer: {
      Text(language.text(.iosCaptureShortcutsFooter))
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

/// The button owns its accessibility value because Toggle's button style
/// announces the same value in both states on the supported OS.
private struct VoiceOptionRow: View {
  let title: String
  let isOn: Bool
  let hint: String
  let identifier: String
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 10) {
        Text(title).font(.subheadline).foregroundStyle(liveInk)
          .fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        Image(systemName: isOn ? "checkmark.circle.fill" : "circle")
          .font(.body).foregroundStyle(isOn ? liveVoiceTint : liveReadingAnnotation)
      }.frame(minHeight: 44).contentShape(.rect)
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
    VoiceOptionRow(title: "Live text on device", isOn: capture.devicePreviewEnabled,
      hint: "Uses installed dictation languages for a local preview.", identifier: "voice-device-captions") {
        capture.setDevicePreview(!capture.devicePreviewEnabled)
      }
    if capture.liveCaptionsAvailable {
      VoiceOptionRow(title: "Live text with Doubao", isOn: capture.liveCaptions,
        hint: "Streams this recording to Doubao after the first five seconds. Language is recognized automatically.",
        identifier: "voice-live-captions") { capture.setLiveCaptions(!capture.liveCaptions) }
    }
  }
}

struct VoiceTranscriptionChoice: View {
  @Environment(\.interfaceLanguage) private var language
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
      VoiceOptionRow(title: language.text(store.canTranscribeVoice ? .iosRecAfterSave : .iosRecDeferred),
        isOn: store.transcribeNewVoice, hint: hint, identifier: "voice-transcribe-choice") {
        store.transcribeNewVoice.toggle()
      }
      .onChange(of: store.transcribeNewVoice) { _, value in UserDefaults.standard.set(value, forKey: "tormie.voice.transcribe") }
    }
  }
}
