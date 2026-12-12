import AVFoundation
import Observation
import SwiftUI

struct WatchRootView: View {
  @State private var session = WatchSession.shared
  @Environment(\.scenePhase) private var scenePhase
  var body: some View {
    @Bindable var session = self.session
    NavigationStack {
      TimelineView(.animation(minimumInterval: 0.2, paused: session.recorder.policy.phase != .recording)) { _ in
        WatchCaptureFace(state: face, primary: {
          if [.recording, .recovery].contains(session.recorder.policy.phase) { session.primary() }
          else if session.binding == nil { Task { await session.refreshConnection() } }
          else { session.primary() }
        }, recents: session.openRecents, retryText: session.retryPreview)
      }
      .navigationTitle("").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if session.recorder.policy.canNavigate, session.recorder.saved != nil {
          ToolbarItem(placement: .topBarTrailing) {
            Button(action: session.openRecents) { Image(systemName: "clock") }.accessibilityLabel("Recent recordings")
          }
        }
      }
      .safeAreaInset(edge: .top) {
        if session.pendingReminder != nil, session.recorder.policy.canNavigate {
          Button("Review reminder", action: session.reviewPendingReminder).font(.caption).frame(minHeight: 44)
        }
      }
    }
      .sheet(item: $session.route) { route in
        NavigationStack {
          switch route {
          case .recents: WatchRecentsView(session: session)
          case .original(let id): WatchOriginalView(session: session, id: id)
          case .reminder: WatchReminderView(session: session)
          }
        }
      }
      .tint(WatchPalette.sage)
      .onChange(of: scenePhase) { _, next in
        if next == .active { session.foreground() }
        else if next == .background { session.background() }
      }
      .task { session.foreground() }
  }
  private var face: WatchFaceState {
    let recorder = session.recorder
    let mode: WatchFaceState.Mode
    switch recorder.policy.phase {
    case .preparing: mode = .starting
    case .recording: mode = .recording
    case .finishing: mode = .saving
    case .recovery: mode = .recovery
    case .saved: mode = recorder.interrupted ? .interrupted : .saved
    case .idle: mode = session.binding == nil ? .connect : .ready
    }
    let latest = session.recordings.first { $0.id == recorder.saved?.id } ?? recorder.saved
    return WatchFaceState(mode: mode, elapsed: recorder.elapsed, level: recorder.level,
      liveText: session.binding?.allowsLiveText(for: recorder.active) == true,
      canRetryText: session.binding?.allowsLiveText(for: recorder.active) == true,
      caption: session.captionText, captionPhase: session.captionPhase,
      savedScope: latest.map { $0.phase == .onWatch ? "Saved on Watch" : $0.phase.label } ?? "Saved on Watch",
      note: recorder.error ?? session.error ?? (mode == .ready && !session.reachable ? "Works offline." : nil),
      checkingConnection: session.connectionCheck.isChecking)
  }
}

struct WatchRecentsView: View {
  let session: WatchSession
  var body: some View {
    List {
      if session.recordings.isEmpty { Text("Recordings made on this Watch appear here.").foregroundStyle(WatchPalette.secondary) }
      ForEach(session.recordings) { item in
        NavigationLink { WatchOriginalView(session: session, id: item.id) } label: {
          VStack(alignment: .leading, spacing: 4) {
            Text(item.createdAt, format: .dateTime.month(.abbreviated).day().hour().minute()).font(.headline)
            Text("\(WatchCaptureFace.time(item.duration)) · \(item.phase.label)").font(.caption2).foregroundStyle(WatchPalette.secondary)
          }.padding(.vertical, 4).frame(minHeight: 44, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
      }
    }.navigationTitle("Recents").privacySensitive()
  }
}

@MainActor @Observable private final class WatchPlayback {
  var playing = false
  var error: String?
  private var player: AVAudioPlayer?
  private var completion: Task<Void, Never>?
  func toggle(_ item: WatchCaptureManifest) {
    if playing { stop(); return }
    do {
      let url = WatchJournal.live().audioURL(item)
      let actual = try WatchJournal.fingerprint(url)
      guard actual.sha256 == item.sha256, actual.bytes == item.bytes else { throw WatchCaptureError.conflict }
      try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
      try AVAudioSession.sharedInstance().setActive(true)
      let next = try AVAudioPlayer(contentsOf: url)
      guard next.play() else { throw WatchCaptureError.unavailable }
      player = next; playing = true; error = nil
      completion = Task { [weak self] in
        while !Task.isCancelled {
          try? await Task.sleep(for: .milliseconds(200))
          guard let self, self.player?.isPlaying == true else { self?.stop(); return }
        }
      }
    } catch { stop(); self.error = "Playback is unavailable here. The saved original can be opened on iPhone after sync." }
  }
  func stop() {
    completion?.cancel(); completion = nil; player?.stop(); player = nil; playing = false
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
struct WatchOriginalView: View {
  let session: WatchSession
  let id: UUID
  @State private var playback = WatchPlayback()
  private var item: WatchCaptureManifest? { session.recordings.first { $0.id == id } }
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        if let item {
          Text(item.createdAt, format: .dateTime.month(.abbreviated).day().hour().minute()).font(.headline)
          Text(item.phase.label).font(.caption).foregroundStyle(WatchPalette.sage)
          Text("Original audio · \(WatchCaptureFace.time(item.duration))").font(.caption)
          if FileManager.default.fileExists(atPath: WatchJournal.live().audioURL(item).path) {
            WatchPill(playback.playing ? "Stop playback" : "Play original", symbol: playback.playing ? "stop.fill" : "play.fill") { playback.toggle(item) }
          } else { Text("Original available in Tormie on iPhone.").font(.caption).foregroundStyle(WatchPalette.secondary) }
          if let text = item.transcript, item.textPhase == .ready {
            Divider()
            Text("Transcript · v\(item.recordVersion ?? 1)").font(.caption).foregroundStyle(WatchPalette.secondary)
            Text(text).font(.body)
            Text("Derived from audio. Review or correct it on iPhone.").font(.caption2).foregroundStyle(WatchPalette.secondary)
          } else {
            Text(textStatus(item)).font(.caption).foregroundStyle(WatchPalette.secondary)
          }
          if let error = playback.error { Text(error).font(.caption).foregroundStyle(WatchPalette.secondary) }
          WatchPill("Check sync") { session.queueOriginals(); Task { await session.refreshConnection() } }
        } else { Text("Open this account on iPhone to view its saved recordings.").font(.caption) }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8)
    }.navigationTitle("Recording").privacySensitive().onDisappear { playback.stop() }
      .onChange(of: session.binding) { _, _ in playback.stop() }
  }
  private func textStatus(_ item: WatchCaptureManifest) -> String {
    if item.wasRecovered { return "Recovered original kept. Choose Transcribe on iPhone if you want text." }
    switch item.textPhase {
    case .off: return "Original audio kept. Text can be requested on iPhone."
    case .queued: return "Text will be prepared after the original syncs."
    case .transcribing: return "Preparing transcript. You can leave this screen."
    case .failed: return "Text could not be prepared. Retry on iPhone; the original is safe."
    case .ready: return "Open iPhone to view text."
    }
  }
}
struct WatchReminderView: View {
  let session: WatchSession
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        if session.reminderBusy { ProgressView().accessibilityLabel("Updating reminder") }
        if let snapshot = session.reminder, let binding = session.binding,
          let selected = session.selectedReminder, snapshot.valid(for: selected, binding: binding) {
          Text("Saved version \(snapshot.version)").font(.caption).foregroundStyle(WatchPalette.secondary)
          Text(snapshot.text.isEmpty ? "This version has no text. Open its original on iPhone." : snapshot.text).font(.body)
          if snapshot.derived { Text("Transcript · original audio kept").font(.caption2).foregroundStyle(WatchPalette.secondary) }
        }
        if let notice = session.reminderNotice { Text(notice).font(.caption).foregroundStyle(WatchPalette.secondary) }
        if session.selectedReminder != nil {
          WatchPill("Snooze 1 hour") { Task { await session.reminderAction(.snooze) } }.disabled(session.reminderBusy)
          WatchPill("Mark reviewed", style: .primary) { Task { await session.reminderAction(.reviewed) } }.disabled(session.reminderBusy)
          if session.reminder == nil {
            WatchPill("Try viewing again") { if let pointer = session.selectedReminder { Task { await session.review(pointer) } } }.disabled(session.reminderBusy)
          }
        }
      }.padding(.horizontal, 8)
    }.navigationTitle("Reminder").privacySensitive()
  }
}
