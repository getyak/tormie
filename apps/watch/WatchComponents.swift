import SwiftUI

enum WatchPalette {
  static let sage = Color(red: 190 / 255, green: 218 / 255, blue: 197 / 255)
  static let secondary = Color(red: 170 / 255, green: 179 / 255, blue: 173 / 255)
  static let surface = Color(red: 32 / 255, green: 37 / 255, blue: 34 / 255)
}

extension WatchTextPhase {
  var statusLabel: String? {
    switch self {
    case .off: nil
    case .queued: watchLabel(.watchQueued)
    case .transcribing: watchLabel(.watchProgress)
    case .ready: watchLabel(.watchRead)
    case .failed: watchLabel(.watchFailed)
    }
  }
}

private struct WatchCapturePress: ButtonStyle {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed && !reduceMotion ? 0.955 : 1)
      .opacity(configuration.isPressed ? 0.78 : 1)
      .animation(reduceMotion ? nil : configuration.isPressed ? .easeOut(duration: 0.08) :
        .spring(response: 0.24, dampingFraction: 0.83), value: configuration.isPressed)
  }
}

struct WatchFaceState {
  enum Mode { case ready, starting, recording, saving, saved, interrupted, recovery, connect }
  var mode: Mode = .ready
  var elapsed: Double = 0
  var level: Double = 0
  var liveText = false
  var canRetryText = true
  var caption = ""
  var captionPhase: WatchCaptionUpdate.Phase = .connecting
  var savedScope = watchLabel(.watchSaved)
  var savedText: WatchTextPhase?
  var note: String?
  var checkingConnection = false
}

/// Shared production content also used by the native offline layout gallery.
/// No custom fonts, glyph codepoints, simulated levels or timed target swaps.
struct WatchCaptureFace: View {
  let state: WatchFaceState
  var primary: () -> Void = {}
  var recents: () -> Void = {}
  var retryText: () -> Void = {}
  var review: () -> Void = {}
  #if os(watchOS)
  @Environment(\.isLuminanceReduced) private var dimmed
  #else
  private let dimmed = false
  #endif
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    VStack(spacing: 8) {
      if state.mode == .recording {
        VStack(spacing: 6) { content() }
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
      } else if state.mode == .ready || state.mode == .connect {
        // Keep the guidance visible above the pinned action on short displays.
        ViewThatFits(in: .vertical) {
          paddedContent()
          paddedContent(compact: true)
          scrollableContent(compact: true)
        }.frame(maxHeight: .infinity, alignment: .top)
      } else {
        scrollableContent()
      }
      footer.allowsHitTesting(!dimmed).layoutPriority(1)
    }.padding(.horizontal, 10).padding(.bottom, 4)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
      .background(.black).foregroundStyle(.white)
      #if os(watchOS)
      .toolbarVisibility(state.mode == .recording ? .hidden : .automatic, for: .navigationBar)
      .ignoresSafeArea(.container, edges: .bottom)
      #endif
  }
  private func paddedContent(compact: Bool = false) -> some View {
    VStack(spacing: 6) { content(compact: compact) }
      .frame(maxWidth: .infinity, alignment: .top)
      .padding(.vertical, 4)
  }
  private func scrollableContent(compact: Bool = false) -> some View {
    ScrollView { paddedContent(compact: compact) }
      .scrollIndicators(.hidden).contentMargins(.vertical, 0, for: .scrollContent)
  }
  #if os(macOS)
  // ImageRenderer cannot capture the AppKit-backed ScrollView. Render its same
  // production content and footer directly for the labeled offline gallery.
  var nativeSnapshot: some View {
    GeometryReader { geometry in
      VStack(spacing: 8) {
        VStack(spacing: 9) { content() }
          .frame(maxWidth: .infinity).frame(height: max(0, geometry.size.height - 56), alignment: .top).clipped()
        footer.frame(height: 44)
      }.padding(.horizontal, 10).padding(.bottom, 4)
    }.background(.black).foregroundStyle(.white)
  }
  #endif
  @ViewBuilder private func content(compact: Bool = false) -> some View {
    switch state.mode {
    case .ready:
      Button(action: primary) {
        Image(systemName: "mic.fill").font(.system(size: 28, weight: .medium))
          .frame(width: 56, height: 56).foregroundStyle(.black)
          .background(WatchPalette.sage, in: Circle())
      }.buttonStyle(WatchCapturePress()).accessibilityLabel(watchLabel(.watchStart)).accessibilityIdentifier("watch-record")
      if !compact && (!typeSize.isAccessibilitySize || (!state.liveText && state.note == nil)) { Text(watchLabel(.watchRecord)).font(.headline) }
      if state.liveText {
        Text(state.canRetryText ? "Live text · Doubao" : "Doubao when online")
          .font(.caption2).foregroundStyle(WatchPalette.secondary)
      }
      if let note = state.note { Text(note).font(.caption2).foregroundStyle(WatchPalette.secondary).multilineTextAlignment(.center) }
    case .starting:
      ProgressView().tint(WatchPalette.sage)
      Text(watchLabel(.watchStarting)).font(.headline)
    case .recording:
      HStack(spacing: 5) {
        if state.liveText && !dimmed && !reduceMotion {
          WatchLevelMeter(level: state.level, elapsed: state.elapsed, count: typeSize.isAccessibilitySize ? 4 : 7)
            .frame(height: 15).accessibilityHidden(true)
        }
        Text(recordingLabel).font(.caption2).foregroundStyle(WatchPalette.secondary)
          .lineLimit(1).minimumScaleFactor(0.75)
        Spacer(minLength: 0)
        Text(Self.time(state.elapsed)).font(.caption.weight(.semibold).monospacedDigit())
          .fixedSize().accessibilityLabel("Recording duration, " + Self.time(state.elapsed))
      }.layoutPriority(1)
      if state.liveText, !dimmed {
        ViewThatFits(in: .vertical) {
          captionPanel(lines: 3)
          captionPanel(lines: 2)
          captionPanel(lines: 1)
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
      } else if !dimmed {
        Group {
          if reduceMotion {
            Image(systemName: "waveform").font(.title2).foregroundStyle(WatchPalette.sage)
          } else {
            WatchLevelMeter(level: state.level, elapsed: state.elapsed, count: 29).frame(height: 42)
          }
        }.frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityHidden(true)
      }
    case .saving:
      ProgressView().tint(WatchPalette.sage)
      Text(watchLabel(.watchSaving)).font(.headline).multilineTextAlignment(.center)
    case .saved, .interrupted:
      HStack(spacing: 5) {
        Image(systemName: state.mode == .interrupted ? "mic.slash.fill" : "checkmark.circle.fill")
          .foregroundStyle(WatchPalette.sage).accessibilityHidden(true)
        Text(state.mode == .interrupted ? watchLabel(.watchStopped) : state.savedScope).multilineTextAlignment(.center)
      }.font(.headline)
      if let phase = state.savedText {
        Button(action: review) {
          HStack(spacing: 6) {
            VStack(alignment: .leading, spacing: 1) {
              Text(phase.statusLabel ?? watchLabel(.watchOriginal)).font(.caption.weight(.semibold))
              Text(state.mode == .interrupted ? "\(Self.time(state.elapsed)) saved on Watch" : "Audio · \(Self.time(state.elapsed))")
                .font(.caption2).monospacedDigit().foregroundStyle(WatchPalette.secondary)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(WatchPalette.sage)
          }.padding(.horizontal, 12).padding(.vertical, 3).frame(minHeight: 44)
            .background(WatchPalette.surface, in: RoundedRectangle(cornerRadius: 14))
        }.buttonStyle(WatchCapturePress()).accessibilityIdentifier("watch-review-saved")
          .accessibilityHint("Open recording details and playback.").disabled(dimmed)
      } else {
        Text(state.mode == .interrupted ? "\(Self.time(state.elapsed)) saved on Watch." : Self.time(state.elapsed))
          .font(.caption).foregroundStyle(WatchPalette.secondary).monospacedDigit().multilineTextAlignment(.center)
      }
      if let note = state.note { Text(note).font(.caption2).foregroundStyle(WatchPalette.secondary).multilineTextAlignment(.center) }
    case .recovery:
      Image(systemName: "exclamationmark.circle").font(.title2).foregroundStyle(WatchPalette.secondary)
      Text(watchLabel(.watchUnsaved)).font(.headline)
      Text(watchLabel(.watchKeep)).font(.caption).foregroundStyle(WatchPalette.secondary).multilineTextAlignment(.center)
    case .connect:
      if !compact { Image(systemName: "applewatch").font(.system(size: 20)).foregroundStyle(WatchPalette.sage) }
      Text(watchLabel(.watchOpen)).font(.headline).multilineTextAlignment(.center)
      Text(watchLabel(.watchSignin)).font(.caption2).foregroundStyle(WatchPalette.secondary).multilineTextAlignment(.center)
        .accessibilityIdentifier("watch-connection-guidance")
    }
  }
  private var recordingLabel: String {
    if state.elapsed >= 270 { return "\(max(0, 300 - Int(state.elapsed)))s left" }
    if state.liveText && state.captionPhase == .paused { return state.canRetryText ? watchLabel(.watchPaused) : watchLabel(.watchOffline) }
    return watchLabel(.watchRecording)
  }
  @ViewBuilder private func captionPanel(lines: Int) -> some View {
    if state.captionPhase == .paused, state.canRetryText {
      Button(action: retryText) {
        HStack(alignment: .top, spacing: 6) {
          captionWords(lines: lines)
          Image(systemName: "arrow.clockwise").font(.caption2).foregroundStyle(WatchPalette.sage).accessibilityHidden(true)
        }.frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
      }.buttonStyle(WatchCapturePress()).fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("watch-retry-text")
        .accessibilityLabel("Retry live text. " + (state.caption.isEmpty ? "Live text paused." : WatchCaptionPreview.tail(state.caption)))
        .accessibilityHint("Original audio is still recording.").privacySensitive()
    } else { captionWords(lines: lines).privacySensitive() }
  }
  private func captionWords(lines: Int) -> some View {
    Text(state.caption.isEmpty ? previewStatus : WatchCaptionPreview.tail(state.caption))
      .font(.body).lineLimit(lines).truncationMode(.head).fixedSize(horizontal: false, vertical: true)
      .foregroundStyle(state.caption.isEmpty ? WatchPalette.secondary : .white)
      .frame(maxWidth: .infinity, alignment: .topLeading).transaction { $0.animation = nil }
  }
  private var previewStatus: String {
    switch state.captionPhase {
    case .connecting: watchLabel(.watchConnecting)
    case .listening, .live: watchLabel(.watchListening)
    case .paused: state.canRetryText ? watchLabel(.watchRetry) : watchLabel(.watchPhone)
    }
  }
  @ViewBuilder private var footer: some View {
    switch state.mode {
    case .ready: WatchPill(watchLabel(.watchRecents), action: recents).accessibilityIdentifier("watch-recents")
    case .recording:
      WatchPill(watchLabel(.watchFinish), symbol: "stop.fill", style: .finish, action: primary)
        .accessibilityIdentifier("watch-finish")
        .accessibilityHint(watchLabel(.watchHint))
    case .saved, .interrupted:
      WatchPill(watchLabel(.watchAgain), style: .primary, action: primary).accessibilityIdentifier("watch-record-again")
    case .recovery: WatchPill(watchLabel(.watchSave), style: .primary, action: primary)
    case .connect:
      WatchPill(state.checkingConnection ? watchLabel(.watchChecking) : watchLabel(.watchCheck), action: primary)
        .disabled(state.checkingConnection).accessibilityIdentifier("watch-check-connection")
    case .starting: WatchPill(watchLabel(.authCancel), action: primary)
    case .saving: Color.clear.frame(height: 44).accessibilityHidden(true)
    }
  }
  static func time(_ interval: Double) -> String {
    let seconds = interval.isFinite ? Int(max(0, min(305, interval))) : 0
    return String(format: "%d:%02d", seconds / 60, seconds % 60)
  }
}
struct WatchPill: View {
  enum Style { case secondary, primary, finish }
  let label: String
  var symbol: String?
  var style: Style = .secondary
  let action: () -> Void
  init(_ label: String, symbol: String? = nil, style: Style = .secondary, action: @escaping () -> Void) {
    self.label = label; self.symbol = symbol; self.style = style; self.action = action
  }
  var body: some View {
    Button(action: action) {
      HStack(spacing: 7) {
        if let symbol { Image(systemName: symbol).font(.caption).accessibilityHidden(true) }
        Text(label).font(.body.weight(.semibold)).multilineTextAlignment(.center)
          .fixedSize(horizontal: false, vertical: true)
      }.padding(.horizontal, 6).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
        .foregroundStyle(style == .primary ? .black : style == .finish ? Color(red: 1, green: 0.73, blue: 0.7) : .white)
        .background(style == .primary ? WatchPalette.sage : style == .finish ? Color(red: 0.3, green: 0.13, blue: 0.12) : WatchPalette.surface, in: Capsule())
    }.buttonStyle(WatchCapturePress())
  }
}
struct WatchLevelMeter: View {
  let level: Double
  let elapsed: Double
  let count: Int
  @State private var history = WatchInputHistory()
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    let width: CGFloat = count > 8 ? 3 : 2
    HStack(alignment: .center, spacing: 2) {
      ForEach(0..<count, id: \.self) { index in
        let sampleIndex = history.samples.count + index - count
        let value = sampleIndex < 0 ? 0 : history.samples[sampleIndex]
        Capsule().fill(WatchPalette.sage.opacity(sampleIndex < 0 ? 0.28 : 0.55 + 0.45 * Double(index + 1) / Double(count)))
          .frame(width: width, height: width + (count > 8 ? 39 : 13) * value)
      }
    }.animation(reduceMotion ? nil : .easeOut(duration: 0.11), value: history.samples)
      .onChange(of: elapsed, initial: true) { _, time in history.sample(level, at: time, count: count) }
  }
}


func watchLabel(_ message: InterfaceMessage) -> String {
  InterfaceLanguage.resolve("system").text(message)
}

extension WatchSavedPhase {
  var displayLabel: String {
    switch self {
    case .recording: watchLabel(.watchRecording)
    case .recovery: watchLabel(.watchRecovery)
    case .recovered: watchLabel(.watchRecovered)
    case .onWatch: watchLabel(.watchOnWatch)
    case .onPhone: watchLabel(.watchOnPhone)
    case .synced: watchLabel(.watchSynced)
    }
  }
}
