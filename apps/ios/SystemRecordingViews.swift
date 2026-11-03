import SwiftUI
import QuickLook

struct SystemRecordingView: View {
  var requestedID: UUID?
  var foreground: (() -> Void)?
  @State private var showingActive = false
  @State private var startTask: Task<Void, Never>?
  @State private var preview: URL?
  @State private var recording = SystemRecordingCoordinator.shared
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      List {
        Section {
          if let requestedID, requestedID != recording.state.id, recording.isActive, !showingActive {
            Text("This recording ended. Another recording is active.")
            Button("Open Active Recording") { showingActive = true }
          } else if recording.isRecording, let startedAt = recording.startedAt {
            Label("Recording", systemImage: "mic.fill").font(.headline)
            Text(startedAt, style: .timer).font(.largeTitle.monospacedDigit())
            Button("Finish & Save") { finish() }.frame(minHeight: 44).accessibilityIdentifier("system-recording-finish")
            Text("Recording continues when you leave. Use the Live Activity to finish.").font(.footnote).foregroundStyle(.secondary)
          } else if recording.isActive { ProgressView("Preparing original…") }
          else {
            Button(requestedID == nil ? "Start Recording" : "Start New Recording", systemImage: "mic") { showingActive = true; startTask = Task { await start() } }
              .disabled(recording.savingDraft).frame(minHeight: 44).accessibilityIdentifier("system-recording-start")
          }
          Text("Original audio only. No AI or transcription request. A recording stops at one hour and stays available here.")
            .font(.footnote).foregroundStyle(.secondary)
        }
        if let error = recording.error { Section { Text(error).foregroundStyle(.red) } }
        if !recording.isActive, let foreground {
          Section { Button("Use Foreground Recorder", action: foreground).frame(minHeight: 44) }
        }
        if let notice = recording.notice { Section { Text(notice).foregroundStyle(.secondary) } }
        if !recording.drafts.isEmpty {
          Section("Saved Recordings") {
            ForEach(recording.drafts.filter { requestedID == nil || showingActive || $0.id == requestedID }) { draft in
              VStack(alignment: .leading, spacing: 8) {
                Text(draft.createdAt, format: .dateTime.year().month().day().hour().minute())
                Button("Listen to Original") {
                  if (try? SystemCaptureJournal.live().currentContext().account) == draft.account {
                    preview = SystemRecordingDraftStore().audioURL(draft)
                  }
                }.disabled(recording.isActive).frame(minHeight: 44)
                Button("Save Original") { Task { await recording.saveOriginal(draft) } }
                  .disabled(recording.savingDraft || recording.isActive).frame(minHeight: 44)
              }
            }
          }
        }
      }.navigationTitle("Voice Recording").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        .task { recording.reloadDrafts() }
        .quickLookPreview($preview)
        .onDisappear {
          if recording.state.phase == .preparing { startTask?.cancel(); recording.cancelPendingStart() }
        }
    }
  }
  private func start() async {
    do { try await recording.start(allowPermissionRequest: true) }
    catch { recording.error = error.localizedDescription }
  }
  private func finish() {
    guard let id = recording.state.id else { return }
    Task { do { try await recording.finish(id: id) } catch { recording.error = error.localizedDescription } }
  }
}

struct SystemRecordingBanner: View {
  @State private var recording = SystemRecordingCoordinator.shared
  let open: () -> Void
  var body: some View {
    if recording.isActive {
      Button(action: open) {
        HStack(spacing: 10) {
          Image(systemName: "mic.fill")
          Text(recording.isRecording ? "Recording" : "Preparing original…")
          if let startedAt = recording.startedAt { Text(startedAt, style: .timer).monospacedDigit() }
          Image(systemName: "chevron.up")
        }.font(.subheadline).padding(.horizontal, 16).frame(minHeight: 44)
          .glassEffect(.regular.interactive(), in: .capsule)
      }.buttonStyle(.plain).accessibilityLabel("Open active recording")
    }
  }
}
