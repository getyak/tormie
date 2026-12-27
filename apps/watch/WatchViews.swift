import AVFoundation
import Observation
import SwiftUI

struct WatchRootView: View {
  @State private var session = WatchSession.shared
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.isLuminanceReduced) private var dimmed
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    @Bindable var session = self.session
    NavigationStack {
      TimelineView(.animation(minimumInterval: dimmed ? 1 : reduceMotion ? 0.25 : 0.12,
        paused: session.recorder.policy.phase != .recording)) { _ in
        WatchCaptureFace(state: face, primary: {
          if [.recording, .recovery].contains(session.recorder.policy.phase) { session.primary() }
          else if session.binding == nil { Task { await session.refreshConnection() } }
          else { session.primary() }
        }, recents: session.openRecents, retryText: session.retryPreview, review: session.openSavedRecording)
      }
      .navigationTitle("").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if session.recorder.policy.canNavigate, session.recorder.saved != nil {
          ToolbarItem(placement: .topBarTrailing) {
            Button(action: session.openRecents) { Image(systemName: "clock") }.accessibilityLabel(watchLabel(.watchRecent))
          }
        }
      }
      .safeAreaInset(edge: .top) {
        if session.pendingReminder != nil, session.recorder.policy.canNavigate {
          Button(watchLabel(.watchReview), action: session.reviewPendingReminder).font(.caption).frame(minHeight: 44)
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
    let latest = recorder.saved.flatMap { saved in session.recordings.first { $0.id == saved.id } }
    let live = session.binding.map { $0.expiresAt > Date() && $0.allowsLiveText(for: recorder.active) } ?? false
    return WatchFaceState(mode: mode, elapsed: recorder.elapsed, level: recorder.level,
      liveText: live, canRetryText: live && session.reachable,
      caption: session.captionText, captionPhase: session.captionPhase,
      savedScope: latest.map { $0.phase == .onWatch ? watchLabel(.watchSaved) : $0.phase.displayLabel } ?? watchLabel(.watchSaved),
      savedText: latest?.displayedTextPhase(binding: session.binding),
      note: recorder.error ?? session.error ?? (mode == .ready && !session.reachable ? "Works offline." : nil),
      checkingConnection: session.connectionCheck.isChecking)
  }
}

struct WatchRecentsView: View {
  let session: WatchSession
  var body: some View {
    List {
      if session.recordings.isEmpty { Text(watchLabel(.watchEmpty)).foregroundStyle(WatchPalette.secondary) }
      ForEach(session.recordings) { item in
        NavigationLink { WatchOriginalView(session: session, id: item.id) } label: {
          VStack(alignment: .leading, spacing: 4) {
            Text(item.createdAt, format: .dateTime.month(.abbreviated).day().hour().minute()).font(.headline)
            Text("\(WatchCaptureFace.time(item.duration)) · \(item.phase.displayLabel)").font(.caption2).foregroundStyle(WatchPalette.secondary)
            if let label = item.displayedTextPhase(binding: session.binding).statusLabel {
              Text(label).font(.caption2).foregroundStyle(WatchPalette.sage)
            }
          }.padding(.vertical, 4).frame(minHeight: 44, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
      }
      // Generic guidance only. Never expose another account's existence,
      // recording count, times, titles, speech or transfer state.
      Text(watchLabel(.watchAccountHint))
        .font(.footnote).foregroundStyle(WatchPalette.secondary)
        .fixedSize(horizontal: false, vertical: true)
        .listRowBackground(Color.clear)
    }.navigationTitle(watchLabel(.watchRecents)).privacySensitive()
  }
}

@MainActor @Observable private final class WatchPlayback {
  var playing = false
  var position: TimeInterval = 0
  var error: String?
  private var player: AVAudioPlayer?
  private var completion: Task<Void, Never>?
  private var ownsSession = false
  var title: String { playing ? "Pause" : player == nil ? "Play original" : "Resume" }
  func toggle(_ item: WatchCaptureManifest) {
    if playing {
      player?.pause()
      position = player?.currentTime ?? position
      releaseSession()
      return
    }
    do {
      if player == nil {
        let url = WatchJournal.live().audioURL(item)
        let actual = try WatchJournal.fingerprint(url)
        guard actual.sha256 == item.sha256, actual.bytes == item.bytes else { throw WatchCaptureError.conflict }
        player = try AVAudioPlayer(contentsOf: url)
      }
      try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
      try AVAudioSession.sharedInstance().setActive(true)
      ownsSession = true
      guard player?.play() == true else { throw WatchCaptureError.unavailable }
      playing = true; error = nil
      completion = Task { [weak self] in
        while !Task.isCancelled {
          do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
          guard !Task.isCancelled, let self else { return }
          guard let player = self.player, player.isPlaying else { self.stop(); return }
          self.position = player.currentTime
        }
      }
    } catch { stop(); self.error = "Playback is unavailable here. The saved original can be opened on iPhone after sync." }
  }
  func stop() {
    player?.stop(); player = nil; position = 0
    releaseSession()
  }
  private func releaseSession() {
    completion?.cancel(); completion = nil; playing = false
    guard ownsSession else { return }
    ownsSession = false
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
private struct WatchPlaybackControls: View {
  let item: WatchCaptureManifest
  let playback: WatchPlayback
  var body: some View {
    let elapsed = WatchCaptureFace.time(playback.position)
    let duration = WatchCaptureFace.time(item.duration)
    let fraction = min(1.0, playback.position / max(0.01, item.duration))
    VStack(spacing: 5) {
      ViewThatFits(in: .horizontal) {
        HStack {
          Text(watchLabel(.watchAudio))
          Spacer(minLength: 4)
          Text("\(elapsed) / \(duration)").monospacedDigit()
        }
        Text("\(elapsed) / \(duration)").monospacedDigit()
      }.font(.caption2)
      ProgressView(value: fraction)
        .progressViewStyle(.linear).tint(WatchPalette.sage).accessibilityHidden(true)
      WatchPill(playback.title, symbol: playback.playing ? "pause.fill" : "play.fill") { playback.toggle(item) }
    }
  }
}

struct WatchOriginalView: View {
  let session: WatchSession
  let id: UUID
  @State private var playback = WatchPlayback()
  @State private var editVersion: Int?
  @State private var draft = ""
  @State private var saving = false
  @State private var failed = false
  private var item: WatchCaptureManifest? { session.recordings.first { $0.id == id } }
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        if let item {
          Text(item.createdAt, format: .dateTime.month(.abbreviated).day().hour().minute()).font(.headline)
          Text(item.phase.displayLabel).font(.caption).foregroundStyle(WatchPalette.sage)
          if FileManager.default.fileExists(atPath: WatchJournal.live().audioURL(item).path) {
            WatchPlaybackControls(item: item, playback: playback)
          } else {
            Text("Original audio · \(WatchCaptureFace.time(item.duration))").font(.caption)
            Text("Original available in Tormie on iPhone.").font(.caption).foregroundStyle(WatchPalette.secondary)
          }
          if let text = item.transcript, item.displayedTextPhase(binding: session.binding) == .ready {
            Divider()
            if let version = editVersion {
              TextField("Transcript", text: $draft).disabled(saving)
              if failed { Text("Check the saved version on iPhone. Your edit is still here.").font(.caption) }
              WatchPill(saving ? "Saving…" : "Save changes", style: .primary) {
                saving = true
                Task {
                  failed = !(await session.correct(item, version: version, text: draft))
                  if !failed { editVersion = nil; draft = "" }
                  saving = false
                }
              }.disabled(saving || draft == text || draft.utf8.count > WatchWire.maximumTextBytes - 3)
              WatchPill("Cancel") { editVersion = nil; draft = ""; failed = false }.disabled(saving)
            } else {
              Text(text).font(.body)
              if let version = item.recordVersion, item.phase == .synced, !text.hasSuffix("…") {
                WatchPill("Edit") { draft = text; editVersion = version; failed = false }
              } else { Text("Open the full version on iPhone to edit.").font(.caption) }
            }
          } else {
            Text(textStatus(item)).font(.caption).foregroundStyle(WatchPalette.secondary)
          }
          if let error = playback.error { Text(error).font(.caption).foregroundStyle(WatchPalette.secondary) }
          WatchPill("Check sync") { session.queueOriginals(); Task { await session.refreshConnection() } }
        } else { Text("Open this account on iPhone to view its saved recordings.").font(.caption) }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8)
    }.navigationTitle(watchLabel(.watchRecord)).privacySensitive().onDisappear { playback.stop() }
      .onChange(of: session.binding) { _, _ in playback.stop(); draft = ""; editVersion = nil; failed = false }
  }
  private func textStatus(_ item: WatchCaptureManifest) -> String {
    if item.wasRecovered { return "Recovered original kept. Choose Transcribe on iPhone if you want text." }
    switch item.displayedTextPhase(binding: session.binding) {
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
    }.navigationTitle(watchLabel(.watchReminder)).privacySensitive()
  }
}
