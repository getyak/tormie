import SwiftUI

let recordingRed = Color(red: 0.71, green: 0.26, blue: 0.21)

struct SystemRecordingView: View {
  var requestedID: UUID?
  var destination: SystemRecordingDestination = .notes
  var delivery: SystemRecordingDelivery?
  var store: WorkspaceStore?
  @Environment(\.interfaceLanguage) private var language
  @State private var entry: SystemRecordingEntry
  @State private var sessionID: UUID?
  @State private var finishedHere: UUID?
  @State private var startTask: Task<Void, Never>?
  @State private var startRequestID: UUID?
  @State private var discardID: UUID?
  @State private var confirmDiscard = false
  @State private var editingTranscript = false
  @State private var transcribingDraft = false
  @State private var recording = SystemRecordingCoordinator.shared
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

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

  private var showsDrafts: Bool {
    review == nil && !recording.isActive && recording.state.phase != .finishing
      && !recording.savingDraft && startRequestID == nil && !visibleDrafts.isEmpty
  }

  var body: some View {
    NavigationStack {
      GeometryReader { geometry in
        if inSession {
          activeFace.frame(maxWidth: 560).frame(maxWidth: .infinity)
        } else {
          inactiveFace(height: geometry.size.height)
        }
      }
      .background(notesCanvas)
      .safeAreaInset(edge: .bottom, spacing: 0) { transport }
      .navigationTitle(inSession ? "" : showsDrafts ? language.text(.iosRecordings) : language.text(.iosRecTitle))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if inSession {
          ToolbarItem(placement: .principal) {
            HStack(spacing: 7) {
              Circle().fill(recording.isPaused ? liveReadingAnnotation : recordingRed).frame(width: 7, height: 7)
              Text(language.text(recording.isPaused ? .iosRecPaused : .watchRecording))
              RecordingElapsed(recording: recording).accessibilityIdentifier("system-recording-elapsed")
            }.font(.subheadline.weight(.medium)).foregroundStyle(liveInk)
          }
        }
        ToolbarItem(placement: showsDrafts || inSession ? .topBarLeading : .topBarTrailing) {
          let minimizing = inSession || review?.isSaved == false
          Button(minimizing ? "Minimize recording" : "Close", systemImage: minimizing ? "chevron.down" : "xmark") { dismiss() }
            .labelStyle(.iconOnly).disabled(recording.savingDraft || editingTranscript)
        }
      }
      .task {
        recording.reloadDrafts()
        if sessionID == nil { sessionID = recording.state.id ?? (recording.result?.isSaved == false ? recording.result?.id : nil) }
        startIfRequested()
      }
      .onChange(of: scenePhase) { _, phase in
        if phase == .active { startIfRequested() }
        else if phase == .background { cancelPendingStart() }
      }
      .onChange(of: recording.state.id) { _, id in
        if let id, startRequestID != nil || sessionID == nil { sessionID = id }
      }
      .alert(language.text(.iosRecConfirm), isPresented: $confirmDiscard, presenting: discardID) { id in
        Button(language.text(.iosRecDiscard), role: .destructive) {
          if recording.discard(id: id) { dismiss() }
          discardID = nil
        }
        Button(language.text(.authCancel), role: .cancel) { discardID = nil }
      } message: { _ in
        Text(language.text(.iosRecRemove))
      }
      .animation(reduceMotion ? nil : .smooth(duration: 0.28), value: review?.id)
      .onDisappear { cancelPendingStart() }
    }
    .tint(liveGreen)
    .presentationBackground(notesCanvas)
  }

  private func inactiveFace(height: CGFloat) -> some View {
    ScrollView {
      VStack(spacing: 24) {
        if !showsDrafts { Spacer(minLength: 20) }
        if let review {
          if review.isSaved { RecordingReview(result: review, store: store) }
          else {
            RecordingDraftReview(result: review, store: review.id == finishedHere ? store : nil,
              editing: $editingTranscript, transcribing: $transcribingDraft).id(review.id)
          }
        }
        else if recording.state.phase == .finishing || recording.savingDraft { pending(recording.savingDraft ? "Saving recording…" : "Preparing recording…") }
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
      .padding(.horizontal, showsDrafts ? 16 : 28).frame(maxWidth: 490)
      .frame(minHeight: height)
      .frame(maxWidth: .infinity)
    }.scrollBounceBehavior(.basedOnSize).scrollDismissesKeyboard(.interactively)
  }

  private var activeFace: some View {
    VStack(alignment: .leading, spacing: 12) {
      captionMenu
      RecordingWords(text: recording.preview, placeholder: placeholder)
      if let error = recording.error { Text(error).font(.footnote).foregroundStyle(.secondary) }
      if !recording.isPaused && (recording.cloudInterrupted || recording.deviceUnavailable) {
        HStack {
          Text(language.text(.iosRecUnavailable)).font(.footnote).foregroundStyle(.secondary)
          Spacer()
          Button(language.text(.authRetry)) { recording.selectCaptions(recording.captionSource) }
            .frame(minHeight: 44)
        }
      }
      RecordingTrace(isSampling: recording.isRecording && scenePhase == .active, readLevel: recording.microphoneLevel)
        .frame(height: 34).id(recording.state.id)
    }.padding(.horizontal, 24).padding(.bottom, 12)
  }

  private var placeholder: String {
    if recording.isPaused { return language.text(.iosRecPaused) }
    if recording.cloudInterrupted || recording.deviceUnavailable { return "" }
    switch recording.captionSource {
    case .doubao: return language.text(.iosRecWait)
    case .device: return language.text(.watchListening)
    case .off: return language.text(recording.canStream ? .iosRecOff : .iosRecLocalOnly)
    }
  }

  private var captionMenu: some View {
    let source = recording.captionSource
    let label = language.text(source == .doubao ? .iosRecDoubao : source == .device ? .iosRecDevice : .prefsOff)
    return Menu {
      Picker(language.text(.iosRecLive), selection: Binding(get: { recording.captionSource },
        set: { recording.selectCaptions($0) })) {
        if recording.canStream {
          Text(language.text(.iosRecDoubao)).tag(RecordingCaptionSource.doubao)
        }
        Text(language.text(.iosRecDevice)).tag(RecordingCaptionSource.device)
        Text(language.text(.prefsOff)).tag(RecordingCaptionSource.off)
      }
      if recording.canStream { Text(language.text(.iosRecWait)) }
    } label: {
      HStack(spacing: 6) {
        Text(language.text(.iosRecLive) + " · " + label)
        Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
      }.font(.subheadline.weight(.medium)).foregroundStyle(liveReadingAnnotation).frame(minHeight: 44)
    }.accessibilityIdentifier("system-recording-live-text")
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
        ZStack(alignment: .trailing) {
          Button(action: finish) {
            Image(systemName: "stop.fill").font(.title3.weight(.semibold))
              .foregroundStyle(.white).frame(width: 72, height: 72)
              .background(recordingRed, in: .circle)
          }.buttonStyle(TormiePressStyle()).accessibilityLabel("Stop and review")
            .accessibilityIdentifier("system-recording-finish")
            .frame(maxWidth: .infinity)
            .overlay(alignment: .leading) {
              Button { if let id = recording.state.id { askToDiscard(id) } } label: {
                Image(systemName: "trash").font(.body.weight(.medium))
                  .frame(width: 48, height: 48).background(liveInk.opacity(0.07), in: .circle)
              }.buttonStyle(TormiePressStyle()).foregroundStyle(liveInk)
                .accessibilityLabel("Discard recording").accessibilityIdentifier("system-recording-discard")
            }
          Button {
            do {
              try withAnimation(reduceMotion ? nil : .smooth(duration: 0.24)) { try recording.togglePause() }
            }
            catch { recording.error = error.localizedDescription }
          } label: {
            Image(systemName: paused ? "play.fill" : "pause.fill")
              .font(.body.weight(.semibold)).foregroundStyle(liveInk)
              .contentTransition(reduceMotion ? .identity : .symbolEffect(.replace))
              .frame(width: 48, height: 48).background(liveInk.opacity(0.07), in: .circle)
          }.buttonStyle(TormiePressStyle()).accessibilityLabel(paused ? "Resume recording" : "Pause recording")
            .accessibilityIdentifier("system-recording-pause")
        }.frame(maxWidth: 210)
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 8) {
            destinationLabel
            if recording.hasLiveActivity {
              Text("·").accessibilityHidden(true)
              Label(language.text(.iosRecLocked), systemImage: "lock").labelStyle(.titleAndIcon)
            }
          }
          destinationLabel
        }.font(.footnote).foregroundStyle(liveReadingAnnotation)
      } else if let review {
        if review.isSaved {
          primaryButton("Done", identifier: "system-recording-done") { dismiss() }
        } else {
          primaryButton(language.text(recording.savingDraft ? .iosRecSaving : review.destination == .notes ? .iosRecSave : .iosRecAdd),
            identifier: "system-recording-save") {
              let transcribe = finishedHere == review.id && store?.shouldTranscribeNewVoice == true
              Task { await recording.saveReview(id: review.id, transcribe: transcribe) }
            }
            .disabled(recording.savingDraft || editingTranscript || transcribingDraft)
          Button(language.text(.iosRecDiscard), role: .destructive) { askToDiscard(review.id) }
            .font(.footnote.weight(.medium)).frame(minHeight: 44)
            .disabled(recording.savingDraft)
            .accessibilityIdentifier("system-recording-discard")
        }
      } else if !currentSession && recording.isActive {
        primaryButton("Open active recording", identifier: "system-recording-open-active") { sessionID = recording.state.id }
      } else if !recording.isActive, startRequestID == nil, !recording.savingDraft {
        primaryButton(sessionID == nil ? "Start recording" : "New recording", identifier: "system-recording-start", action: beginRecording)
      }
    }
    .padding(.horizontal, 28).padding(.bottom, 18).padding(.top, 8)
    .frame(maxWidth: 490).frame(maxWidth: .infinity).background(notesCanvas)
    .sensoryFeedback(.selection, trigger: recording.isPaused)
    .sensoryFeedback(.success, trigger: review?.isSaved == true) { _, saved in saved }
  }

  private var destinationLabel: some View {
    Text(language.text(.iosRecReview) + " · " + language.text(recording.destination == .notes ? .navNotes : .navConversation))
  }

  private func primaryButton(_ title: String, identifier: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(title).font(.body.weight(.semibold)).inverseFilledLabel().frame(maxWidth: .infinity, minHeight: 46)
    }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).accessibilityIdentifier(identifier)
  }

  private var recoveredOriginals: some View {
    VStack(alignment: .leading, spacing: 16) {
      ForEach(visibleDrafts) { draft in
        VStack(alignment: .leading, spacing: 6) {
          Label {
            Text(draft.createdAt, format: .dateTime.month().day().hour().minute()).font(.headline)
          } icon: {
            Image(systemName: "waveform").foregroundStyle(liveGreen)
          }
          HStack {
            Button("Review", systemImage: "play.circle") {
              recording.openDraft(draft)
              if recording.result?.id == draft.id { sessionID = draft.id }
            }.frame(minHeight: 44)
            Spacer()
            Button("Discard", role: .destructive) { askToDiscard(draft.id) }.frame(minHeight: 44)
          }.disabled(recording.savingDraft || recording.isActive)
        }.padding(.horizontal, 18).padding(.top, 16).padding(.bottom, 6)
          .background(livePaper, in: RoundedRectangle(cornerRadius: 20))
      }
    }.padding(.top, 12).frame(maxWidth: .infinity, alignment: .leading)
  }

  private func askToDiscard(_ id: UUID) {
    discardID = id
    confirmDiscard = true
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
          destination: destination, delivery: delivery, captionStore: store)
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
    finishedHere = id
    Task {
      do { try await recording.finish(id: id, forReview: true) }
      catch { if recording.error == nil { recording.error = error.localizedDescription } }
    }
  }
}

/// Revisions may replace the entire current sentence. Keep the full take
/// readable and only follow the last line while the reader is at the bottom.
private struct RecordingWords: View {
  let text: String
  let placeholder: String
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @State private var following = true
  @State private var browsing = false
  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          if text.isEmpty {
            Text(placeholder).font(.body).foregroundStyle(liveReadingAnnotation)
              .accessibilityIdentifier("voice-live-awaiting")
          } else {
            Text(text).font(.title2).foregroundStyle(liveInk)
              .accessibilityIdentifier("voice-live-transcript")
          }
          Color.clear.frame(height: 16).id("end").accessibilityHidden(true)
        }.lineSpacing(7).fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .defaultScrollAnchor(.bottom, for: .initialOffset)
      .scrollBounceBehavior(.basedOnSize)
      .onScrollPhaseChange { _, phase, context in
        if phase == .interacting { browsing = true }
        if phase == .idle && browsing {
          let geometry = context.geometry
          following = geometry.visibleRect.maxY >= geometry.contentSize.height - 24
          browsing = false
        }
      }
      .onChange(of: text) { _, _ in
        if following && !browsing && !voiceOver { proxy.scrollTo("end", anchor: .bottom) }
      }
      .overlay(alignment: .bottomTrailing) {
        if !following && !browsing {
          Button(language.text(.iosRecLatest), systemImage: "arrow.down") {
            following = true
            proxy.scrollTo("end", anchor: .bottom)
          }.font(.subheadline).buttonStyle(.bordered).buttonBorderShape(.capsule)
            .background(notesCanvas, in: .capsule)
        }
      }
      .accessibilityIdentifier("voice-transcript-viewport")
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
  @State private var lastTick = Date.distantPast
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    TimelineView(.animation(minimumInterval: 1 / 45, paused: !isSampling || reduceMotion)) { time in
      Canvas { context, size in
        let center = size.height * 0.5
        let spacing: CGFloat = 4
        let phase = reduceMotion || !isSampling ? 0 : min(1, max(0, time.date.timeIntervalSince(lastTick) / 0.06))
        let head = size.width - 4
        var trace = Path()
        for (offset, value) in samples.reversed().prefix(max(0, Int(head / spacing))).enumerated() {
          let x = head - spacing * (CGFloat(offset) + phase)
          let height = max(0.5, CGFloat(value) * size.height * 0.44)
          trace.move(to: CGPoint(x: x, y: center - height))
          trace.addLine(to: CGPoint(x: x, y: center + height))
        }
        var baseline = Path()
        baseline.move(to: CGPoint(x: 0, y: center))
        baseline.addLine(to: CGPoint(x: head, y: center))
        context.stroke(baseline, with: .color(liveInk.opacity(0.12)), lineWidth: 1)
        let tint = isSampling ? liveVoiceTint : liveReadingAnnotation
        let gradient = Gradient(colors: [tint.opacity(0.24), tint.opacity(0.75), tint])
        context.stroke(trace, with: .linearGradient(gradient, startPoint: .zero, endPoint: CGPoint(x: head, y: 0)),
          style: StrokeStyle(lineWidth: 2.25, lineCap: .round))
      }
    }
    .accessibilityHidden(true)
    .task(id: isSampling) {
      while isSampling && !Task.isCancelled {
        lastTick = .now
        samples.append(readLevel())
        if samples.count > 120 { samples.removeFirst() }
        do { try await Task.sleep(for: .milliseconds(reduceMotion ? 200 : 60)) } catch { return }
      }
    }
  }
}

private struct RecordingDraftReview: View {
  @Environment(\.interfaceLanguage) private var language
  let result: SystemRecordingResult
  let store: WorkspaceStore?
  @Binding var editing: Bool
  @Binding var transcribing: Bool
  private var recording: SystemRecordingCoordinator { .shared }

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      VStack(alignment: .leading, spacing: 4) {
        Text(language.text(.iosRecCheck)).font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
        Text(language.text(.iosRecKeep)).font(.subheadline).foregroundStyle(.secondary)
      }
      if let url = recording.originalURL(result.draft) {
        ChatAudioPlayer(localURL: url, title: "Original recording", durationHint: result.duration > 0 ? result.duration : nil,
          showLocalWaveform: true)
          .fixedSize(horizontal: false, vertical: true)
        RecordingDraftTranscript(url: url, transcript: result.transcript, preview: result.preview, saving: recording.savingDraft,
          editing: $editing, transcribing: $transcribing) {
            try recording.updateDraftTranscript($0, id: result.id)
          }
        if result.allowsTranscriptionOnSave, result.transcript == nil, let store {
          VoiceTranscriptionChoice(store: store, allowAuthorizedOffline: true)
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct RecordingDraftTranscript: View {
  @Environment(\.interfaceLanguage) private var language
  let url: URL
  let transcript: String?
  var preview: String? = nil
  let saving: Bool
  @Binding var editing: Bool
  @Binding var transcribing: Bool
  let save: (String) throws -> Void
  @State private var words = ""
  @State private var error: String?
  @State private var transcription: Task<Void, Never>?
  @FocusState private var transcriptFocused: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text(language.text(transcript == nil && preview != nil && !transcribing ? .iosRecPreview : .iosRecText))
          .font(.headline).accessibilityAddTraits(.isHeader)
        Spacer()
        if let transcript, !editing {
          Button(language.text(.iosRecEdit)) { words = transcript; editing = true; transcriptFocused = true; error = nil }
            .frame(minHeight: 44).disabled(saving)
            .accessibilityIdentifier("recording-draft-edit-transcript")
        }
      }
      if editing {
        TextEditor(text: $words).font(.body).scrollContentBackground(.hidden)
          .frame(minHeight: 180).focused($transcriptFocused).accessibilityLabel("Transcript text")
        HStack {
          Button(language.text(.authCancel)) { editing = false; error = nil }.frame(minHeight: 44)
          Spacer()
          Button(language.text(.notesApply)) { apply(words) }.frame(minHeight: 44)
            .disabled(words.utf8.count > 256_000)
        }
      } else if let transcript {
        Text(transcript).font(.body).lineSpacing(5).textSelection(.enabled)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("recording-draft-transcript")
      } else if transcribing {
        ProgressView(language.text(.iosRecRecognizing))
        Button(language.text(.authCancel)) { transcription?.cancel(); transcription = nil; transcribing = false }
          .frame(minHeight: 44)
      } else {
        if let preview, !preview.isEmpty {
          ScrollView {
            Text(preview).font(.body).lineSpacing(5).textSelection(.enabled)
              .fixedSize(horizontal: false, vertical: true)
              .frame(maxWidth: .infinity, alignment: .leading)
              .accessibilityIdentifier("recording-draft-live-preview")
          }.scrollBounceBehavior(.basedOnSize).frame(maxHeight: 200)
          Text(language.text(.iosRecFull))
            .font(.footnote).foregroundStyle(liveReadingAnnotation)
        }
        Button(language.text(.iosRecLocal), systemImage: "quote.bubble", action: transcribe)
          .frame(minHeight: 44).disabled(saving)
          .accessibilityIdentifier("recording-draft-transcribe")
      }
      if let error { Text(error).font(.footnote).foregroundStyle(.secondary) }
    }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
      .background(.background, in: RoundedRectangle(cornerRadius: 16))
      .onDisappear {
        transcription?.cancel(); transcribing = false; editing = false
      }
  }

  private func apply(_ text: String) {
    do {
      try save(text)
      editing = false; transcriptFocused = false; error = nil
    } catch {
      self.error = "The transcript couldn’t be saved to this draft."
    }
  }

  private func transcribe() {
    transcribing = true; error = nil
    transcription = Task {
      do {
        let text = try await FinishedVoiceRecording.draftTranscript(url)
        guard !Task.isCancelled else { return }
        if let text { apply(text) }
        else { error = "No transcript is available. You can still save the audio." }
      } catch {
        guard !Task.isCancelled else { return }
        self.error = "Transcription couldn’t finish. Try again or save the audio."
      }
      transcribing = false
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
    if recording.isActive || recording.result?.isSaved == false {
      Button(action: open) {
        HStack(spacing: 10) {
          Image(systemName: recording.isPaused ? "pause.fill" : "waveform")
            .foregroundStyle(recording.isPaused ? liveReadingAnnotation : recordingRed)
          Text(recording.result?.isSaved == false ? "Review recording" : recording.isPaused ? "Paused" : recording.isRecording ? "Recording" :
            (recording.state.phase == .finishing ? "Preparing…" : "Starting…"))
          if recording.isRecording || recording.isPaused { RecordingElapsed(recording: recording) }
          Image(systemName: "chevron.up").font(.caption.weight(.semibold))
        }.font(.subheadline).padding(.horizontal, 16).frame(minHeight: 44)
          .glassEffect(.regular.interactive(), in: .capsule)
      }.buttonStyle(.plain).accessibilityLabel(recording.result?.isSaved == false ? "Review recording" : "Open active recording")
    }
  }
}
