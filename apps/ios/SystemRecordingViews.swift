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
      Group {
        if let review, !review.isSaved, let url = recording.originalURL(review.draft) {
          RecordingDraftReview(url: url, duration: review.duration, transcript: review.transcript,
            preview: review.draft.preview, destination: review.destination, saving: recording.savingDraft,
            failure: recording.error, needsCheckpoint: review.needsReviewCheckpoint,
            savedEdit: review.draft.voice?.reviewed == true,
            saveID: "system-recording-save", discardID: "system-recording-discard",
            keep: { try recording.updateDraftTranscript($0, id: review.id) },
            complete: {
              let currentWriter = review.destination == .writing && review.allowsTranscriptionOnSave &&
                recording.writingTarget != nil && recording.writingTarget == store?.writingRecordingTarget
              let transcribe = (finishedHere == review.id || currentWriter) && store?.shouldTranscribeNewVoice == true
              await recording.saveReview(id: review.id, transcribe: transcribe)
              if recording.result?.id == review.id, recording.result?.isSaved == true {
                if review.destination == .notes, finishedHere == review.id,
                  store?.identity?.origin == review.draft.account.origin, store?.identity?.userID == review.draft.account.userID {
                  store?.reviewedRecordingID = review.id.uuidString.lowercased()
                }
                dismiss()
              }
            }, minimize: { dismiss() }, discard: { askToDiscard(review.id) })
            .id(review.id)
        } else {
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
              let minimizing = inSession
              Button(language.text(minimizing ? .iosMinimizeRecording : .notesClose), systemImage: minimizing ? "chevron.down" : "xmark") { dismiss() }
                .labelStyle(.iconOnly).disabled(recording.savingDraft)
            }
          }
        }
      }
      .task {
        recording.language = language
        recording.reloadDrafts(store: store)
        if sessionID == nil { sessionID = recording.state.id ?? (recording.result?.isSaved == false ? recording.result?.id : nil) }
        startIfRequested()
      }
      .onChange(of: language) { _, next in recording.language = next }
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
          RecordingReview(result: review, store: store)
        }
        else if recording.state.waitingForUnlock != nil { pending(language.text(.iosRecordingUnlock)) }
        else if recording.state.phase == .finishing || recording.savingDraft { pending(language.text(recording.savingDraft ? .iosSavingRecording : .iosPreparingRecording)) }
        else if !currentSession && recording.isActive { message(language.text(.iosRecordingEnded), symbol: "mic") }
        else if recording.isActive || startRequestID != nil { pending(language.text(.iosStartingMicrophone)) }
        else if !visibleDrafts.isEmpty { recoveredOriginals }
        else { message(language.text(sessionID == nil ? .iosReadyToRecord : .iosRecordingEnded), symbol: "mic") }
        if review == nil && (recording.unreadableDrafts > 0 || recording.draftScanFailed) {
          VStack(spacing: 2) {
            Text(language.text(recording.draftScanFailed ? .iosSysRecListFailed : .iosRecordingRecoveryPartial))
              .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Button(language.text(.authRetry)) { recording.reloadDrafts() }.frame(minHeight: 44)
          }.accessibilityIdentifier("recording-recovery-partial")
        }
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
      }.pickerStyle(.inline)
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
          }.buttonStyle(TormiePressStyle()).accessibilityLabel(language.text(.iosStopAndReview))
            .accessibilityIdentifier("system-recording-finish")
            .frame(maxWidth: .infinity)
            .overlay(alignment: .leading) {
              Button { if let id = recording.state.id { askToDiscard(id) } } label: {
                Image(systemName: "trash").font(.body.weight(.medium))
                  .frame(width: 48, height: 48).background(liveInk.opacity(0.07), in: .circle)
              }.buttonStyle(TormiePressStyle()).foregroundStyle(liveInk)
                .accessibilityLabel(language.text(.iosRecDiscard)).accessibilityIdentifier("system-recording-discard")
            }
          Button {
            do {
              try withAnimation(reduceMotion ? nil : .smooth(duration: 0.24)) { try recording.togglePause() }
            }
            catch { recording.error = recording.localizedError(error) }
          } label: {
            Image(systemName: paused ? "play.fill" : "pause.fill")
              .font(.body.weight(.semibold)).foregroundStyle(liveInk)
              .contentTransition(reduceMotion ? .identity : .symbolEffect(.replace))
              .frame(width: 48, height: 48).background(liveInk.opacity(0.07), in: .circle)
          }.buttonStyle(TormiePressStyle()).accessibilityLabel(language.text(paused ? .iosResumeRecording : .iosPauseRecording))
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
      } else if review?.isSaved == true {
        primaryButton(language.text(.iosDone), identifier: "system-recording-done") { dismiss() }
      } else if !currentSession && recording.isActive {
        primaryButton(language.text(.iosOpenActiveRecording), identifier: "system-recording-open-active") { sessionID = recording.state.id }
      } else if !recording.isActive, startRequestID == nil, !recording.savingDraft {
        primaryButton(language.text(sessionID == nil ? .watchStart : .iosNewRecording), identifier: "system-recording-start", action: beginRecording)
      }
    }
    .padding(.horizontal, 28).padding(.bottom, 18).padding(.top, 8)
    .frame(maxWidth: 490).frame(maxWidth: .infinity).background(notesCanvas)
    .sensoryFeedback(.selection, trigger: recording.isPaused)
    .sensoryFeedback(.success, trigger: review?.isSaved == true) { _, saved in saved }
  }

  private var destinationLabel: some View {
    let label = recording.destination == .writing ? language.text(.iosRecWriting)
      : language.text(recording.destination == .notes ? .navNotes : .navConversation)
    return Text(language.text(.iosRecReview) + " · " + label)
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
            Button(language.text(.iosCardReview), systemImage: "play.circle") {
              recording.openDraft(draft)
              if recording.result?.id == draft.id { sessionID = draft.id }
            }.frame(minHeight: 44)
              .accessibilityIdentifier("review-recording-" + draft.id.uuidString.lowercased())
            Spacer()
            Button(language.text(.iosDiscard), role: .destructive) { askToDiscard(draft.id) }.frame(minHeight: 44)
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
      catch { if !Task.isCancelled { recording.error = recording.localizedError(error) } }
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
      catch { if recording.error == nil { recording.error = recording.localizedError(error) } }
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
  @Environment(\.interfaceLanguage) private var language
  var body: some View {
    TimelineView(.periodic(from: .now, by: 0.25)) { _ in
      let clock = Duration.seconds(Int(recording.elapsedSeconds)).formatted(.time(pattern: .minuteSecond(padMinuteToLength: 2)))
      Text(clock)
        .monospacedDigit().contentTransition(.numericText(countsDown: false))
        .animation(reduceMotion ? nil : .smooth(duration: 0.18), value: clock)
        .accessibilityLabel(language.text(.iosElapsedTime)).accessibilityValue(clock)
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

/// The audio stays mounted while the same Notes editor moves between reading
/// and writing. Only edits or an explicit choice can accept a partial preview.
struct RecordingDraftReview: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.scenePhase) private var scene
  @Environment(\.verticalSizeClass) private var heightClass
  let url: URL
  let duration: TimeInterval
  let destination: SystemRecordingDestination
  let saving: Bool
  let failure: String?
  let needsCheckpoint: Bool
  let saveID: String
  let discardID: String
  let keep: (String) throws -> Void
  let complete: () async -> Void
  let minimize: () -> Void
  let discard: () -> Void
  @State private var words: String
  @State private var retained: String
  @State private var provisional: Bool
  @State private var focused = false
  @State private var control = WritingEditorControl()
  @State private var writeFailed = false
  @State private var outOfSpace = false
  @State private var pendingKeep = false
  @State private var savedEdit: Bool
  @State private var finishing = false

  init(url: URL, duration: TimeInterval, transcript: String?, preview: String?,
       destination: SystemRecordingDestination, saving: Bool, failure: String?, needsCheckpoint: Bool = false,
       savedEdit: Bool = false, saveID: String, discardID: String,
       keep: @escaping (String) throws -> Void, complete: @escaping () async -> Void,
       minimize: @escaping () -> Void, discard: @escaping () -> Void) {
    self.url = url; self.duration = duration; self.destination = destination
    self.saving = saving; self.failure = failure; self.saveID = saveID; self.discardID = discardID
    self.needsCheckpoint = needsCheckpoint
    self.keep = keep; self.complete = complete; self.minimize = minimize; self.discard = discard
    let initial = transcript ?? preview ?? ""
    _words = State(initialValue: initial)
    _retained = State(initialValue: initial)
    _savedEdit = State(initialValue: savedEdit)
    _provisional = State(initialValue: transcript == nil && !initial.isEmpty)
  }

  private var busy: Bool { saving || finishing }
  private var dirty: Bool { !words.utf8.elementsEqual(retained.utf8) }
  private var needsSpace: Bool { needsCheckpoint || (writeFailed && outOfSpace) }
  private var keepPreview: some View {
    Button(language.text(.iosRecKeepText)) { _ = flush(acceptPreview: true) }
      .font(.subheadline.weight(.medium)).frame(minHeight: 44)
      .accessibilityHint(language.text(.iosRecKeepTextHint))
      .accessibilityIdentifier("recording-draft-keep-preview")
  }
  var body: some View {
    VStack(spacing: 0) {
      if heightClass != .compact || !focused {
        ChatAudioPlayer(localURL: url, title: "Original recording", durationHint: duration > 0 ? duration : nil,
          showLocalWaveform: true)
          .fixedSize(horizontal: false, vertical: true)
          .padding(.top, focused ? 8 : 24).padding(.bottom, focused ? 12 : 24)
        Divider()
      }
      HStack {
        Text(language.text(provisional ? .iosRecPartial : .iosRecText))
          .font(.subheadline.weight(.semibold)).foregroundStyle(liveReadingAnnotation)
          .accessibilityAddTraits(.isHeader)
          .contentTransition(.opacity)
        Spacer()
        if provisional && !focused && !typeSize.isAccessibilitySize {
          keepPreview.padding(.trailing, 8).transition(.opacity)
        } else if savedEdit && !needsCheckpoint && !writeFailed && !provisional && failure == nil {
          // Keep the header's height and the keyboard action in place while
          // typing. Only a durable checkpoint can display the confirmation.
          ViewThatFits(in: .horizontal) {
            Label(language.text(.iosRecordingDraftSaved), systemImage: "checkmark")
              .fixedSize(horizontal: true, vertical: false)
            Image(systemName: "checkmark")
          }
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(language.text(.iosRecordingDraftSaved))
          .accessibilityIdentifier("recording-draft-checkpoint")
          .accessibilityHidden(dirty)
          .font(.caption).foregroundStyle(liveGreen)
          .opacity(dirty ? 0 : 1)
          .animation(reduceMotion || dirty ? nil : .easeOut(duration: 0.16), value: dirty)
          .transition(reduceMotion ? .identity : .opacity)
        }
        // Change UIKit focus in the action. Resigning from updateUIView while
        // the keyboard inset is being removed can re-enter SwiftUI layout.
        Button {
          if focused { _ = flush() }
          else { control.view?.becomeFirstResponder() }
        } label: {
          if focused {
            Label(language.text(.iosRecHide), systemImage: "keyboard.chevron.compact.down")
              .labelStyle(.iconOnly).frame(width: 44, height: 44)
          } else {
            Label(language.text(.iosRecEdit), systemImage: "pencil")
              .labelStyle(.titleAndIcon).font(.subheadline.weight(.medium)).frame(minHeight: 44)
          }
        }.accessibilityIdentifier(focused ? "recording-draft-hide-keyboard" : "recording-draft-edit-transcript")
      }.padding(.top, focused ? 0 : 8)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: provisional)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: savedEdit)
      if provisional && !focused && typeSize.isAccessibilitySize {
        keepPreview.frame(maxWidth: .infinity, alignment: .leading)
      }
      MarkdownEditor(text: $words, focused: $focused, control: control, tagTint: liveVoiceTint,
        accessibilityName: language.text(.iosRecText), accessibilityID: "recording-draft-text")
        .padding(.horizontal, -4)
        .overlay(alignment: .topLeading) {
          if words.isEmpty {
            Text(language.text(.iosRecWrite)).foregroundStyle(.tertiary).padding(.top, 8)
              .allowsHitTesting(false).accessibilityHidden(true)
          }
        }
      if let message = needsSpace ? language.text(.iosRecNoSpace) : (writeFailed ? language.text(.iosRecFailed) : failure) {
        VStack(alignment: .leading, spacing: 2) {
          Text(language.workspaceMessageText(message)).font(.footnote)
            .foregroundStyle(.primary).fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("voice-review-error")
          if needsSpace {
            ShareLink(item: url) {
              Label(language.text(.iosRecShare), systemImage: "square.and.arrow.up")
                .font(.footnote.weight(.medium)).frame(minHeight: 44)
            }.accessibilityIdentifier("voice-review-share-original")
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 8)
          .transition(.opacity)
      }
    }
    .padding(.horizontal, 24).frame(maxWidth: 560).frame(maxWidth: .infinity)
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if focused {
        RecordWritingToolbar(control: control) { EmptyView() }
          .background(notesCanvas)
      }
    }
    .background(notesCanvas).tint(liveGreen)
    .navigationTitle(language.text(destination == .writing ? .iosRecWriting : destination == .notes ? .iosRecNote : .iosRecChat))
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .topBarLeading) {
        Menu {
          Button(language.text(.iosRecDraft), systemImage: "chevron.down") {
            if flush() { minimize() }
          }.disabled(needsCheckpoint)
          ShareLink(item: url) { Label(language.text(.iosRecShare), systemImage: "square.and.arrow.up") }
          Divider()
          Button(language.text(.iosRecDiscard), systemImage: "trash", role: .destructive, action: discard)
            .accessibilityIdentifier(discardID)
        } label: { Label(language.text(.iosNoteActions), systemImage: "ellipsis") }
          .accessibilityIdentifier("recording-draft-options")
      }
      ToolbarItem(placement: .confirmationAction) {
        Button {
          guard !busy, flush() else { return }
          finishing = true
          Task { await complete(); finishing = false }
        } label: {
          if busy { ProgressView() }
          else { Label(language.text(.iosDone), systemImage: "checkmark").labelStyle(.iconOnly) }
        }.buttonStyle(.borderedProminent).tint(liveGreen)
          .accessibilityHint(language.text(destination == .writing ? .iosAttachWritingAudio : destination == .notes ? .iosRecSave : .iosRecAdd))
          .accessibilityIdentifier(saveID)
      }
    }
    .disabled(busy)
    .interactiveDismissDisabled(busy || writeFailed || dirty || needsCheckpoint)
    .task(id: Data(words.utf8)) {
      guard dirty else { return }
      do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
      if !Task.isCancelled && !busy && control.view?.markedTextRange == nil { _ = persist() }
    }
    .onChange(of: focused) { _, active in
      if !active { if !busy { _ = persist() } }
    }
    .onChange(of: scene) { _, state in
      guard !busy else { return }
      if state == .inactive && dirty && control.view?.markedTextRange == nil {
        // A voice call or lock can suspend the normal debounce. Do not end
        // composition or dismiss the keyboard for a transient interruption.
        _ = persist()
      } else if state == .background { _ = flush() }
    }
  }

  private func flush(acceptPreview: Bool = false) -> Bool {
    guard let current = control.finishInput(fallback: words) else { writeFailed = true; return false }
    words = current
    focused = false
    return persist(acceptPreview: acceptPreview)
  }

  private func persist(acceptPreview: Bool = false) -> Bool {
    // A failed explicit Keep is still the person's choice when they tap
    // Done to retry. Simply opening the preview never grants that choice.
    if acceptPreview && provisional { pendingKeep = true }
    guard dirty || pendingKeep else { writeFailed = false; return true }
    do {
      try keep(words)
      retained = words; provisional = false; writeFailed = false; pendingKeep = false; savedEdit = true
      return true
    } catch {
      outOfSpace = SystemRecordingDraftStore.isOutOfSpace(error)
      writeFailed = true
      return false
    }
  }
}

private struct RecordingReview: View {
  var result: SystemRecordingResult
  var store: WorkspaceStore?
  @Environment(\.interfaceLanguage) private var language
  @State private var recording = SystemRecordingCoordinator.shared
  @State private var editorRegistration = RecordEditorRegistration()
  @State private var editSource: ServiceRecord?
  @State private var editSession: UUID?
  @State private var working = false
  @State private var failed = false

  private var record: ServiceRecord? {
    guard let store, store.identity?.storageKey == result.draft.account.key else { return nil }
    if let editSource, editSession == store.writingSessionID { return editSource }
    let id = result.id.uuidString.lowercased()
    if let local = store.localNoteCaptures.first(where: { $0.recordID == id }) { return local.localRecord }
    return store.records.first { $0.id == id }
  }
  private func endEditing() {
    editorRegistration.close()
    editSource = nil
    editSession = nil
    failed = false
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      Label(language.text(result.destination == .writing ? .iosWritingAudioAttached :
        result.destination == .notes ? .iosSavedToNotes : .iosAttachedToChatDraft), systemImage: "checkmark")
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
      .onChange(of: store?.writingSessionID) { _, _ in endEditing() }
      .sheet(item: $editSource, onDismiss: endEditing) { source in
        if let store, editSession == store.writingSessionID,
          store.identity?.storageKey == result.draft.account.key {
          // Notes and the recording result must recover the same unsaved
          // correction. A spoken body and an attached transcript stay distinct.
          if source.bodyIsDerivedTranscript {
            LiveRecordEditor(store: store, record: source, registration: editorRegistration).presentationDragIndicator(.visible)
          } else {
            LiveRecordDetail(registration: editorRegistration, store: store, record: source, correctOnOpen: true)
              .presentationDragIndicator(.visible)
          }
        }
      }
  }

  @ViewBuilder private func transcript(for record: ServiceRecord, store: WorkspaceStore) -> some View {
    let displayedText = record.bodyIsDerivedTranscript ? record.text : record.attachedTranscriptText
    if !working && VoiceCardStatus(record, state: store.voiceTextState(for: record)) == .noSpeech {
      Label(language.text((record.voiceProcessing?.sourceAssetIDs.count ?? 0) > 1
        ? .iosVoiceOneUnclear : .iosVoiceNoSpeech), systemImage: "waveform.slash")
        .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
    if let text = displayedText, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      HStack {
        Text(language.text(.viewTranscript)).font(.headline)
        Spacer()
        Button(language.text(.iosRecEdit)) {
          editSession = store.writingSessionID
          editSource = record
        }.frame(minHeight: 44).disabled(working || editSource != nil)
          .accessibilityIdentifier("recording-correct-saved-text")
      }
      Text(text).font(.body).lineSpacing(5).textSelection(.enabled)
    } else if case .waiting(let deadline) = store.voiceTextState(for: record) {
      Label(language.retryMessage(at: deadline, speech: true), systemImage: "clock")
        .font(.footnote).foregroundStyle(.secondary)
    } else if store.voiceTextState(for: record) == .inProgress || working {
      ProgressView(language.text(.iosCardTranscribing))
    } else if store.voiceCardAccess(for: record) == .choose {
      Button(language.text(.iosChooseRecording)) {
        editSession = store.writingSessionID
        editSource = record
      }.frame(minHeight: 44)
    } else if store.voiceCardAccess(for: record) == .available {
      Button(language.text(.iosRecTranscribe), systemImage: "quote.bubble") {
        guard !working, store.identity?.storageKey == result.draft.account.key else { return }
        let session = store.writingSessionID
        working = true
        Task {
          defer { working = false }
          guard session == store.writingSessionID else { return }
          failed = !(await store.transcribeSavedVoice(record, requestID: UUID()))
        }
      }.frame(minHeight: 44)
    }
    if failed { Text(language.text(.iosTranscriptUpdateFailed)).font(.footnote).foregroundStyle(.secondary) }
  }
}

struct SystemRecordingBanner: View {
  @Environment(\.interfaceLanguage) private var language
  @State private var recording = SystemRecordingCoordinator.shared
  let open: () -> Void
  var body: some View {
    if recording.isActive || recording.result?.isSaved == false {
      Button(action: open) {
        HStack(spacing: 10) {
          Image(systemName: recording.isPaused ? "pause.fill" : "waveform")
            .foregroundStyle(recording.isPaused ? liveReadingAnnotation : recordingRed)
          Text(recording.result?.isSaved == false ? language.text(.iosRecCheck) : language.text(recording.isPaused ? .iosRecPaused : recording.isRecording ? .iosRecordingState :
            (recording.state.phase == .finishing ? .iosPreparing : .iosStarting)))
          if recording.isRecording || recording.isPaused { RecordingElapsed(recording: recording) }
          Image(systemName: "chevron.up").font(.caption.weight(.semibold))
        }.font(.subheadline).padding(.horizontal, 16).frame(minHeight: 44)
          .glassEffect(.regular.interactive(), in: .capsule)
      }.buttonStyle(.plain).accessibilityLabel(recording.result?.isSaved == false ? language.text(.iosRecCheck) : language.text(.iosOpenActiveRecording))
    }
  }
}
