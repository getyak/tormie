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
  var body: some View {
    VStack(spacing: 8) {
      ScrollView {
        VStack(spacing: 9) { content }
          .frame(maxWidth: .infinity, minHeight: 128)
          .padding(.top, 4).padding(.bottom, 4)
      }.scrollIndicators(.hidden)
      footer.allowsHitTesting(!dimmed)
    }.padding(.horizontal, 10).padding(.bottom, 4)
      .background(.black).foregroundStyle(.white)
  }
  #if os(macOS)
  // ImageRenderer cannot capture the AppKit-backed ScrollView. Render its same
  // production content and footer directly for the labeled offline gallery.
  var nativeSnapshot: some View {
    GeometryReader { geometry in
      VStack(spacing: 8) {
        VStack(spacing: 9) { content }
          .frame(maxWidth: .infinity).frame(height: max(0, geometry.size.height - 56), alignment: .top).clipped()
        footer.frame(height: 44)
      }.padding(.horizontal, 10).padding(.bottom, 4)
    }.background(.black).foregroundStyle(.white)
  }
  #endif
  @ViewBuilder private var content: some View {
    switch state.mode {
    case .ready:
      Button(action: primary) {
        Image(systemName: "mic.fill").font(.system(size: 34, weight: .medium))
          .frame(width: 88, height: 88).foregroundStyle(.black)
          .background(WatchPalette.sage, in: Circle())
      }.buttonStyle(.plain).accessibilityLabel("Start recording").accessibilityIdentifier("watch-record")
      Text("Record").font(.headline)
      if state.liveText { Text("Live text · Doubao").font(.caption2).foregroundStyle(WatchPalette.secondary) }
      if let note = state.note { Text(note).font(.caption2).foregroundStyle(WatchPalette.secondary).multilineTextAlignment(.center) }
    case .starting:
      ProgressView().tint(WatchPalette.sage)
      Text("Starting…").font(.headline)
    case .recording:
      Text(state.elapsed >= 270 ? "\(max(0, 300 - Int(state.elapsed)))s left" : "Recording")
        .font(.caption).foregroundStyle(WatchPalette.secondary)
      Text(Self.time(state.elapsed)).font(.system(.title2, design: .rounded).monospacedDigit())
        .accessibilityLabel("Recording duration, " + Self.time(state.elapsed))
      if !dimmed { WatchLevelMeter(level: state.level).frame(height: 16).accessibilityHidden(true) }
      if state.liveText, !dimmed {
        VStack(alignment: .leading, spacing: 5) {
          Text(state.caption.isEmpty ? previewStatus : WatchCaptionPreview.tail(state.caption))
            .font(.body).lineLimit(3).truncationMode(.head)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .topLeading)
            .transaction { $0.animation = nil }
          if state.captionPhase == .paused {
            if state.canRetryText {
              Button("Retry live text", action: retryText).font(.caption).foregroundStyle(WatchPalette.sage)
                .buttonStyle(.plain).frame(minHeight: 44).accessibilityIdentifier("watch-retry-text")
            } else { Text("Live text is off on iPhone.").font(.caption2).foregroundStyle(WatchPalette.secondary) }
            Text("Audio is still recording.").font(.caption2).foregroundStyle(WatchPalette.secondary)
          } else if !state.caption.isEmpty {
            Text("Live text").font(.caption2).foregroundStyle(WatchPalette.secondary)
          }
        }.privacySensitive()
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
      Image(systemName: "applewatch").font(.system(size: 30)).foregroundStyle(WatchPalette.sage)
      Text("Open Tormie\non iPhone").font(.headline).multilineTextAlignment(.center)
      Text("Connect your account in Settings → Apple Watch.").font(.caption).foregroundStyle(WatchPalette.secondary).multilineTextAlignment(.center)
    }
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
    case .saved, .interrupted:
      WatchPill("Record again", style: .primary, action: primary).accessibilityIdentifier("watch-record-again")
    case .recovery: WatchPill("Try saving again", style: .primary, action: primary)
    case .connect: WatchPill("Check connection", action: primary)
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
        if let symbol { Image(systemName: symbol).font(.caption) }
        Text(label).font(.body.weight(.semibold)).multilineTextAlignment(.center)
      }.frame(maxWidth: .infinity, minHeight: 44).contentShape(Capsule())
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
