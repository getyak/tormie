import SwiftUI

let recordingRed = Color(red: 0.71, green: 0.26, blue: 0.21)

struct SystemRecordingView: View {
  var requestedID: UUID?
  var destination: SystemRecordingDestination = .notes
  var delivery: SystemRecordingDelivery?
  var store: WorkspaceStore?
  @State private var entry: SystemRecordingEntry
  @State private var sessionID: UUID?
  @State private var startTask: Task<Void, Never>?
  @State private var startRequestID: UUID?
  @State private var listeningTo: UUID?
  @State private var recording = SystemRecordingCoordinator.shared
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @ScaledMetric(relativeTo: .largeTitle) private var timerSize = 76.0

  init(requestedID: UUID? = nil, startImmediately: Bool = false, destination: SystemRecordingDestination = .notes,
    delivery: SystemRecordingDelivery? = nil, store: WorkspaceStore? = nil) {
    self.requestedID = requestedID
    self.destination = destination
    self.delivery = delivery
    self.store = store
    _sessionID = State(initialValue: requestedID)
    _entry = State(initialValue: SystemRecordingEntry(startImmediately: startImmediately, requestedID: requestedID))
  }

  private var currentSession: Bool { sessionID == nil || sessionID == recording.state.id }
  private var inSession: Bool { currentSession && (recording.isRecording || recording.isPaused) }
  private var review: SystemRecordingResult? {
    guard let result = recording.result, result.id == sessionID, recording.originalURL(result.draft) != nil else { return nil }
    return result
  }
  private var visibleDrafts: [SystemRecordingDraft] {
    recording.drafts.filter { sessionID == nil || $0.id == sessionID }
  }

  var body: some View {
    NavigationStack {
      GeometryReader { geometry in
        ScrollView {
          VStack(spacing: 24) {
            Spacer(minLength: 20)
            if let review { RecordingReview(result: review, store: store) }
            else if inSession { activeFace }
            else if recording.state.phase == .finishing || recording.savingDraft { pending("Saving recording…") }
            else if !currentSession && recording.isActive { message("Recording ended", symbol: "mic") }
            else if recording.isActive || startRequestID != nil { pending("Starting microphone…") }
            else if !visibleDrafts.isEmpty { recoveredOriginals }
            else { message(sessionID == nil ? "Ready to record" : "Recording ended", symbol: "mic") }
            if review == nil, let notice = recording.notice {
              Text(notice).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
            if let error = recording.error {
              Text(error).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
            Spacer(minLength: 20)
          }
          .padding(.horizontal, 28).frame(maxWidth: 490)
          .frame(minHeight: geometry.size.height)
          .frame(maxWidth: .infinity)
        }.scrollBounceBehavior(.basedOnSize)
      }
      .background(notesCanvas)
      .safeAreaInset(edge: .bottom, spacing: 0) { transport }
      .navigationTitle("Voice recording").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button(inSession ? "Minimize recording" : "Close", systemImage: inSession ? "chevron.down" : "xmark") { dismiss() }
            .labelStyle(.iconOnly)
        }
      }
      .task {
        recording.reloadDrafts()
        if sessionID == nil { sessionID = recording.state.id }
        startIfRequested()
      }
      .onChange(of: scenePhase) { _, phase in
        if phase == .active { startIfRequested() }
        else if phase == .background { cancelPendingStart() }
      }
      .onChange(of: recording.state.id) { _, id in
        if let id, startRequestID != nil || sessionID == nil { sessionID = id; listeningTo = nil }
      }
      .animation(reduceMotion ? nil : .smooth(duration: 0.28), value: review?.id)
      .onDisappear { cancelPendingStart() }
    }
    .tint(liveGreen)
    .presentationBackground(notesCanvas)
  }

  private var activeFace: some View {
    VStack(alignment: .leading, spacing: 10) {
      Label {
        Text(recording.isPaused ? "Paused" : "Recording").contentTransition(.opacity)
      } icon: {
        Circle().fill(recording.isPaused ? liveReadingAnnotation : recordingRed).frame(width: 7, height: 7)
      }
      .font(.subheadline.weight(.semibold)).foregroundStyle(liveInk)
      RecordingElapsed(recording: recording)
        .font(.system(size: timerSize, weight: .light).monospacedDigit())
        .tracking(-3).lineLimit(1).minimumScaleFactor(0.48)
        .foregroundStyle(liveInk)
        .accessibilityIdentifier("system-recording-elapsed")
      RecordingTrace(isSampling: recording.isRecording && scenePhase == .active, readLevel: recording.microphoneLevel)
        .frame(height: 114).id(recording.state.id)
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  private func pending(_ title: String) -> some View {
    ProgressView(title).controlSize(.regular).foregroundStyle(liveReadingAnnotation)
  }

  private func message(_ title: String, symbol: String) -> some View {
    VStack(spacing: 12) {
      Image(systemName: symbol).font(.title2.weight(.medium)).foregroundStyle(liveGreen).accessibilityHidden(true)
      Text(title).font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
    }
  }

  private var transport: some View {
    VStack(spacing: 14) {
      if inSession {
        let paused = recording.isPaused
        let action = recording.destination == .notes ? "Finish and save" : "Finish and attach"
        ZStack(alignment: .trailing) {
          Button(action: finish) {
            Image(systemName: "stop.fill").font(.title3.weight(.semibold))
              .foregroundStyle(.white).frame(width: 72, height: 72)
              .background(recordingRed, in: .circle)
          }.buttonStyle(TormiePressStyle()).accessibilityLabel(action)
            .accessibilityIdentifier("system-recording-finish")
            .frame(maxWidth: .infinity)
          Button {
            do {
              try withAnimation(reduceMotion ? nil : .smooth(duration: 0.24)) { try recording.togglePause() }
            }
            catch { recording.error = error.localizedDescription }
          } label: {
            Image(systemName: paused ? "play.fill" : "pause.fill")
              .font(.body.weight(.semibold)).foregroundStyle(liveInk)
              .contentTransition(.symbolEffect(.replace))
              .frame(width: 48, height: 48).background(liveInk.opacity(0.07), in: .circle)
          }.buttonStyle(TormiePressStyle()).accessibilityLabel(paused ? "Resume recording" : "Pause recording")
            .accessibilityIdentifier("system-recording-pause")
        }.frame(maxWidth: 210)
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 8) {
            destinationLabel
            if recording.hasLiveActivity {
              Text("·").accessibilityHidden(true)
              Label("Works when locked", systemImage: "lock").labelStyle(.titleAndIcon)
            }
          }
          destinationLabel
        }.font(.footnote).foregroundStyle(liveReadingAnnotation)
      } else if review != nil {
        primaryButton("Done", identifier: "system-recording-done") { dismiss() }
      } else if !currentSession && recording.isActive {
        primaryButton("Open active recording", identifier: "system-recording-open-active") { sessionID = recording.state.id }
      } else if !recording.isActive, startRequestID == nil, !recording.savingDraft {
        primaryButton(sessionID == nil ? "Start recording" : "New recording", identifier: "system-recording-start", action: beginRecording)
      }
    }
    .padding(.horizontal, 28).padding(.bottom, 18).padding(.top, 8)
    .frame(maxWidth: 490).frame(maxWidth: .infinity).background(notesCanvas)
    .sensoryFeedback(.selection, trigger: recording.isPaused)
    .sensoryFeedback(.success, trigger: review?.id) { _, id in id != nil }
  }

  private var destinationLabel: some View {
    Text(recording.destination == .notes ? "Saves to Notes" : "Adds to Chat draft")
  }

  private func primaryButton(_ title: String, identifier: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(title).font(.body.weight(.semibold)).inverseFilledLabel().frame(maxWidth: .infinity, minHeight: 46)
    }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).accessibilityIdentifier(identifier)
  }

  private var recoveredOriginals: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("Saved originals").font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
      ForEach(visibleDrafts) { draft in
        VStack(alignment: .leading, spacing: 6) {
          Text(draft.createdAt, format: .dateTime.month().day().hour().minute()).font(.subheadline).foregroundStyle(.secondary)
          if listeningTo == draft.id, let url = recording.originalURL(draft), !recording.isActive {
            ChatAudioPlayer(localURL: url, title: "Original recording", showLocalWaveform: true)
              .fixedSize(horizontal: false, vertical: true)
          } else {
            Button("Listen to original", systemImage: "play.circle") { listeningTo = draft.id }.frame(minHeight: 44)
          }
          Button("Save to Notes") {
            Task {
              await recording.saveOriginal(draft)
              if recording.result?.id == draft.id { sessionID = draft.id }
            }
          }.disabled(recording.savingDraft || recording.isActive).frame(minHeight: 44)
          Divider()
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  private func startIfRequested() {
    guard entry.claimStart(isForeground: scenePhase == .active, phase: recording.state.phase, savingDraft: recording.savingDraft) else { return }
    beginRecording()
  }
  private func beginRecording() {
    guard startRequestID == nil else { return }
    sessionID = nil
    let id = UUID()
    startRequestID = id
    startTask = Task {
      defer { if startRequestID == id { startRequestID = nil } }
      do {
        try Task.checkCancellation()
        sessionID = try await recording.start(allowPermissionRequest: true, requestID: id,
          destination: destination, delivery: delivery)
      } catch is CancellationError {}
      catch { if !Task.isCancelled { recording.error = error.localizedDescription } }
    }
  }
  private func cancelPendingStart() {
    startTask?.cancel()
    if let startRequestID { recording.cancelPendingStart(requestID: startRequestID) }
  }
  private func finish() {
    guard let id = recording.state.id else { return }
    Task {
      do { try await recording.finish(id: id) }
      catch { if recording.error == nil { recording.error = error.localizedDescription } }
    }
  }
}

private struct RecordingElapsed: View {
  var recording: SystemRecordingCoordinator
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    TimelineView(.periodic(from: .now, by: 0.25)) { _ in
      let clock = Duration.seconds(Int(recording.elapsedSeconds)).formatted(.time(pattern: .minuteSecond(padMinuteToLength: 2)))
      Text(clock)
        .monospacedDigit().contentTransition(.numericText(countsDown: false))
        .animation(reduceMotion ? nil : .smooth(duration: 0.18), value: clock)
        .accessibilityLabel("Elapsed time").accessibilityValue(clock)
    }
  }
}

struct RecordingTrace: View {
  var isSampling: Bool
  var readLevel: () -> Double
  @State private var samples: [Double] = []
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    Canvas { context, size in
      let head = (size.width * 0.76).rounded()
      let center = size.height * 0.5
      let stride: CGFloat = 4
      var baseline = Path()
      baseline.move(to: CGPoint(x: 0, y: center))
      baseline.addLine(to: CGPoint(x: size.width, y: center))
      context.stroke(baseline, with: .color(liveInk.opacity(0.14)), lineWidth: 1)

      var trace = Path()
      for (offset, value) in samples.reversed().prefix(Int(head / stride)).enumerated() {
        let x = head - stride * CGFloat(offset + 1)
        let height = max(1, CGFloat(value) * size.height * 0.43)
        trace.move(to: CGPoint(x: x, y: center - height))
        trace.addLine(to: CGPoint(x: x, y: center + height))
      }
      context.stroke(trace, with: .color(liveGreen.opacity(0.77)), style: StrokeStyle(lineWidth: 2, lineCap: .round))
      var playhead = Path()
      playhead.move(to: CGPoint(x: head, y: 0))
      playhead.addLine(to: CGPoint(x: head, y: size.height))
      context.stroke(playhead, with: .color(recordingRed), lineWidth: 1)
    }
    .accessibilityHidden(true)
    .task(id: isSampling) {
      while isSampling && !Task.isCancelled {
        samples.append(readLevel())
        if samples.count > 120 { samples.removeFirst() }
        do { try await Task.sleep(for: .milliseconds(reduceMotion ? 160 : 40)) } catch { return }
      }
    }
  }
}

private struct RecordingReview: View {
  var result: SystemRecordingResult
  var store: WorkspaceStore?
  @State private var recording = SystemRecordingCoordinator.shared
  @State private var editText: String?
  @State private var working = false
  @State private var failed = false
  @State private var requestID = UUID()

  private var record: ServiceRecord? {
    store?.records.first { $0.id.caseInsensitiveCompare(result.id.uuidString) == .orderedSame }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      Label(result.destination == .notes ? "Saved to Notes" : "Attached to Chat draft", systemImage: "checkmark")
        .font(.title2.weight(.semibold)).foregroundStyle(liveInk).accessibilityAddTraits(.isHeader)
      if let url = recording.originalURL(result.draft) {
        ChatAudioPlayer(localURL: url, title: "Original recording", durationHint: result.duration > 0 ? result.duration : nil,
          showLocalWaveform: true)
          .fixedSize(horizontal: false, vertical: true)
          .padding(.vertical, 8)
      }
      if let store, let record {
        Divider()
        transcript(for: record, store: store)
      } else if let text = result.transcript {
        Divider()
        Text(text).font(.body).lineSpacing(5).textSelection(.enabled)
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  @ViewBuilder private func transcript(for record: ServiceRecord, store: WorkspaceStore) -> some View {
    let displayedText = record.bodyIsDerivedTranscript ? record.text : record.attachedTranscriptText
    if let text = displayedText, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      HStack {
        Text("Transcript").font(.headline)
        Spacer()
        if editText == nil { Button("Edit") { editText = text }.frame(minHeight: 44) }
      }
      if let current = editText {
        TextEditor(text: Binding(get: { editText ?? current }, set: { editText = $0 }))
          .scrollContentBackground(.hidden).frame(minHeight: 170).accessibilityLabel("Transcript")
        HStack {
          Button("Cancel") { editText = nil; failed = false }.frame(minHeight: 44)
          Spacer()
          Button("Save changes") {
            Task {
              working = true
              if record.bodyIsDerivedTranscript { failed = !(await store.edit(record: record, text: current)) }
              else { failed = !(await store.editTranscript(record: record, text: current)) }
              if !failed { editText = nil }
              working = false
            }
          }.frame(minHeight: 44).disabled(working || current.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      } else {
        Text(text).font(.body).lineSpacing(5).textSelection(.enabled)
      }
    } else if store.voiceTextState(for: record) == .inProgress || working {
      ProgressView("Transcribing…")
    } else if store.canTranscribeVoice && (record.canTranscribeOriginalAudio || (store.config?.capabilities.voiceJobs == true && record.hasOriginalAudio)) {
      Button("Transcribe", systemImage: "quote.bubble") {
        Task {
          working = true
          failed = !(await store.transcribeSavedVoice(record, requestID: requestID))
          working = false
        }
      }.frame(minHeight: 44)
    }
    if failed { Text("The transcript couldn’t be updated. Try again.").font(.footnote).foregroundStyle(.secondary) }
  }
}

struct SystemRecordingBanner: View {
  @State private var recording = SystemRecordingCoordinator.shared
  let open: () -> Void
  var body: some View {
    if recording.isActive {
      Button(action: open) {
        HStack(spacing: 10) {
          Image(systemName: recording.isPaused ? "pause.fill" : "waveform")
            .foregroundStyle(recording.isPaused ? liveReadingAnnotation : recordingRed)
          Text(recording.isPaused ? "Paused" : recording.isRecording ? "Recording" :
            (recording.state.phase == .finishing ? "Saving…" : "Starting…"))
          if recording.isRecording || recording.isPaused { RecordingElapsed(recording: recording) }
          Image(systemName: "chevron.up").font(.caption.weight(.semibold))
        }.font(.subheadline).padding(.horizontal, 16).frame(minHeight: 44)
          .glassEffect(.regular.interactive(), in: .capsule)
      }.buttonStyle(.plain).accessibilityLabel("Open active recording")
    }
  }
}
