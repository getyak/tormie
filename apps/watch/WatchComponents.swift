import SwiftUI

enum WatchPalette {
  static let sage = Color(red: 190 / 255, green: 218 / 255, blue: 197 / 255)
  static let secondary = Color(red: 170 / 255, green: 179 / 255, blue: 173 / 255)
  static let surface = Color(red: 32 / 255, green: 37 / 255, blue: 34 / 255)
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
  var savedScope = "Saved on Watch"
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
      }.buttonStyle(.plain).accessibilityLabel("Start recording").accessibilityIdentifier("watch-record")
      if !compact && (!typeSize.isAccessibilitySize || (!state.liveText && state.note == nil)) { Text("Record").font(.headline) }
      if state.liveText { Text("Live text · Doubao").font(.caption2).foregroundStyle(WatchPalette.secondary) }
      if let note = state.note { Text(note).font(.caption2).foregroundStyle(WatchPalette.secondary).multilineTextAlignment(.center) }
    case .starting:
      ProgressView().tint(WatchPalette.sage)
      Text("Starting…").font(.headline)
    case .recording:
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        if state.liveText, state.captionPhase == .paused {
          Image(systemName: "mic.fill").font(.caption2).foregroundStyle(WatchPalette.sage).accessibilityHidden(true)
          Text("Text paused").font(.caption2)
            .accessibilityLabel("Audio recording. Live text paused.")
        } else { Text(recordingLabel).font(.caption2) }
        Spacer(minLength: 4)
        Text(Self.time(state.elapsed)).font(.caption.monospacedDigit())
          .accessibilityLabel("Recording duration, " + Self.time(state.elapsed))
      }.foregroundStyle(WatchPalette.secondary).layoutPriority(1)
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
            WatchLevelMeter(level: state.level).frame(height: 16)
          }
        }.frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityHidden(true)
      }
    case .saving:
      ProgressView().tint(WatchPalette.sage)
      Text("Saving on Watch…").font(.headline).multilineTextAlignment(.center)
    case .saved, .interrupted:
      Image(systemName: state.mode == .interrupted ? "mic.slash.fill" : "checkmark")
        .font(.system(size: 29, weight: .medium)).foregroundStyle(WatchPalette.sage).accessibilityHidden(true)
      Text(state.mode == .interrupted ? "Recording stopped" : state.savedScope).font(.headline).multilineTextAlignment(.center)
      Text(state.mode == .interrupted ? "\(Self.time(state.elapsed)) saved on Watch." : Self.time(state.elapsed))
        .font(.caption).foregroundStyle(WatchPalette.secondary).monospacedDigit().multilineTextAlignment(.center)
      if let note = state.note { Text(note).font(.caption2).foregroundStyle(WatchPalette.secondary).multilineTextAlignment(.center) }
    case .recovery:
      Image(systemName: "exclamationmark.circle").font(.title2).foregroundStyle(WatchPalette.secondary)
      Text("Not saved yet").font(.headline)
      Text("Keep Tormie open. Try saving again.").font(.caption).foregroundStyle(WatchPalette.secondary).multilineTextAlignment(.center)
    case .connect:
      if !compact { Image(systemName: "applewatch").font(.system(size: 20)).foregroundStyle(WatchPalette.sage) }
      Text("Open Tormie\non iPhone").font(.headline).multilineTextAlignment(.center)
      Text("Sign in and leave it open.").font(.caption2).foregroundStyle(WatchPalette.secondary).multilineTextAlignment(.center)
        .accessibilityIdentifier("watch-connection-guidance")
    }
  }
  private var recordingLabel: String { state.elapsed >= 270 ? "\(max(0, 300 - Int(state.elapsed)))s left" : "Recording" }
  @ViewBuilder private func captionPanel(lines: Int) -> some View {
    if state.captionPhase == .paused, state.canRetryText {
      Button(action: retryText) {
        HStack(alignment: .top, spacing: 6) {
          captionWords(lines: lines)
          Image(systemName: "arrow.clockwise").font(.caption2).foregroundStyle(WatchPalette.sage).accessibilityHidden(true)
        }.frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
      }.buttonStyle(.plain).fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("watch-retry-text")
        .accessibilityLabel("Retry live text. " + (state.caption.isEmpty ? "Live text paused." : WatchCaptionPreview.tail(state.caption)))
        .accessibilityHint("Original audio is still recording.").privacySensitive()
    } else { captionWords(lines: lines).privacySensitive() }
  }
  private func captionWords(lines: Int) -> some View {
    Text(state.caption.isEmpty ? previewStatus : WatchCaptionPreview.tail(state.caption))
      .font(.body).lineLimit(lines).truncationMode(.head).fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .topLeading).transaction { $0.animation = nil }
  }
  private var previewStatus: String {
    switch state.captionPhase {
    case .connecting: "Connecting live text…"
    case .listening, .live: "Speak naturally."
    case .paused: "Live text paused."
    }
  }
  @ViewBuilder private var footer: some View {
    switch state.mode {
    case .ready: WatchPill("Recents", action: recents).accessibilityIdentifier("watch-recents")
    case .recording:
      WatchPill("Finish", symbol: "stop.fill", style: .finish, action: primary)
        .accessibilityIdentifier("watch-finish")
        .accessibilityHint("Saves the original audio on this Watch.")
    case .saved, .interrupted:
      WatchPill("Record again", style: .primary, action: primary).accessibilityIdentifier("watch-record-again")
    case .recovery: WatchPill("Try saving again", style: .primary, action: primary)
    case .connect:
      WatchPill(state.checkingConnection ? "Checking…" : "Check connection", action: primary)
        .disabled(state.checkingConnection).accessibilityIdentifier("watch-check-connection")
    case .starting, .saving: WatchPill(state.mode == .starting ? "Starting…" : "Saving…", action: {}).disabled(true)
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
    }.buttonStyle(.plain)
  }
}
struct WatchLevelMeter: View {
  let level: Double
  var body: some View {
    HStack(alignment: .center, spacing: 4) {
      ForEach(Array([0.45, 0.7, 0.9, 1.0, 0.85, 0.65, 0.4].enumerated()), id: \.offset) { _, weight in
        Capsule().fill(WatchPalette.sage).frame(width: 4, height: 2 + 14 * max(0, min(1, level)) * weight)
      }
    }
  }
}
