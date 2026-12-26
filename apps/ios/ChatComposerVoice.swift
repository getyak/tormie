import Foundation
import Observation

/// Shared by direct held entry and the explicit attachment-panel voice route.
/// UI lifecycle cancellation never deletes an original or a durable outbox item.
@MainActor @Observable final class ChatVoiceController {
  let capture = VoiceCapture()
  private(set) var active = false
  private(set) var finishing = false
  var locked = false
  var holding = false
  var cancelArmed = false
  var progress = VoiceGestureProgress()
  var notice: String?
  var language: InterfaceLanguage = .english
  private(set) var sentRevision = 0
  @ObservationIgnored private var handoff: ChatVoiceHandoff?
  @ObservationIgnored private var startTask: Task<Void, Never>?
  @ObservationIgnored private var finishTask: Task<Void, Never>?

  func bind(_ store: WorkspaceStore, discussion: CardDiscussion? = nil) {
    capture.bind(identity: store.identity, client: store.client,
      liveCaptionsAvailable: store.canUseLiveCaptions,
      source: discussion.map { .discussion($0.key) } ?? store.chatRecordingSource)
  }
  func handle(_ action: VoicePressIntent.Action, store: WorkspaceStore) {
    switch action {
    case .start: start(store)
    case .finish: finish(store)
    case .cancel: interrupt(explicitCancel: true)
    case .lock: if active { locked = true; cancelArmed = false }
    case .none, .shortcut: break
    }
  }
  func handsFree(_ store: WorkspaceStore) { start(store); if active { locked = true } }
  private func start(_ store: WorkspaceStore) {
    guard !active, !finishing, !store.savingMessage, !store.preparingChatMedia,
      store.canRecordChatVoice, store.chatMedia.count < ChatMediaStore.maximumItems,
      let context = store.chatVoiceContext else { return }
    bind(store)
    let token = ChatVoiceHandoff(context: context)
    handoff = token; active = true; locked = false; cancelArmed = false; notice = nil
    startTask = Task {
      await capture.start(authorized: { [weak self, weak store] in
        guard let self, let store else { return false }
        return self.handoff === token && token.permitsStart && store.acceptsChatVoice(context)
      })
      guard handoff === token else { return }
      guard capture.recording, let draft = capture.selected,
        token.didStart(draft.id, owner: draft.identity) else {
        interrupt(); return
      }
    }
  }
  private var retainedNotice: String {
    capture.savedURL != nil
      ? language.text(.iosRecKeptOnDevice)
      : language.text(.iosRecCheckSavedMenu)
  }
  func finish(_ store: WorkspaceStore) {
    guard active, !finishing else { return }
    // Invalidate permission/start as well as its task; finish() alone cannot
    // stop a microphone that has not started yet.
    guard capture.recording, let token = handoff, let draft = capture.selected,
      token.beginFinish(recordingID: draft.id, owner: draft.identity) else { interrupt(); return }
    finishing = true
    startTask?.cancel(); resetGesture()
    let transcribe = store.shouldTranscribeNewVoice
    let preview = capture.visiblePreview
    finishTask = Task {
      let final = await capture.finish()
      guard handoff === token, !Task.isCancelled else { return }
      guard let finished = capture.selected, finished.id == draft.id, finished.finishedCleanly, let original = capture.savedURL else {
        interrupt(); notice = retainedNotice; return
      }
      let admission = await FinishedVoiceRecording.inspect(original, language: capture.dictationLanguage)
      guard handoff === token, !Task.isCancelled, store.identity == draft.identity else { return }
      let result: ChatVoiceFinishResult
      let evidence = final ?? capture.selected?.reviewedTranscript
      let retainedPreview = capture.selected?.transcript ?? preview
      switch admission.preservingCaptions(final: evidence, preview: retainedPreview) {
      case let .ready(duration, text):
        let transcript = ChatTranscript.heldVoice(final: final, local: text, transcribe: transcribe)
        result = await store.finishChatVoice(token, original: original, draft: finished,
          duration: duration, transcribe: transcribe && transcript == nil, transcript: transcript)
      case .noWords:
        notice = capture.skipEmptyRecording(draft) ? language.text(.iosRecSkipped) : retainedNotice
        handoff = nil; active = false; finishing = false
        return
      case .needsReview:
        result = .retained
      }
      guard handoff === token else { return }
      handoff = nil; active = false; finishing = false
      switch result {
      case .sent: notice = nil; sentRevision &+= 1
      case .attached: notice = language.text(.iosRecAttached)
      case .retained: notice = retainedNotice
      }
    }
  }
  // A card owns its own controller. Never admit its audio into Main's outbox.
  func handleDraft(_ action: VoicePressIntent.Action, store: WorkspaceStore, card: CardDiscussion) {
    switch action {
    case .start:
      guard !active, !finishing, card.visible, store.currentDiscussion(card), store.canTranscribeVoice else { return }
      bind(store, discussion: card)
      active = true; notice = nil
      startTask = Task {
        await capture.start { !Task.isCancelled && self.active && card.visible && store.currentDiscussion(card) && store.canTranscribeVoice }
        guard !Task.isCancelled else { return }
        if !capture.recording { interrupt() }
      }
    case .lock: if active { locked = true; cancelArmed = false }
    case .cancel: interrupt(explicitCancel: true)
    case .finish:
      guard !finishing else { return }
      guard active, capture.recording, let id = capture.selectedID, let client = store.client,
        store.currentDiscussion(card), card.visible, store.canTranscribeVoice else { interrupt(); return }
      let explicit = locked
      finishing = true; resetGesture()
      finishTask = Task {
        defer { if !Task.isCancelled { active = false; finishing = false } }
        var words = await capture.finish()
        guard !Task.isCancelled, card.visible, store.currentDiscussion(card), store.canTranscribeVoice,
          capture.selectedID == id, let stopped = capture.selected, stopped.source == .discussion(card.key),
          stopped.finishedCleanly, let url = capture.savedURL else { return }
        if words == nil, explicit || store.shouldTranscribeNewVoice {
          do {
            let data = try await Task.detached { try Data(contentsOf: url) }.value
            guard !Task.isCancelled, card.visible, store.currentDiscussion(card), store.canTranscribeVoice,
              capture.selectedID == id, capture.savedURL == url else { return }
            guard stopped.handoffBytes == data.count, !data.isEmpty else {
              capture.reload()
              notice = language.text(.iosRecInterrupted)
              return
            }
            let response = try await client.transcribe(data: data, filename: url.lastPathComponent)
            if response.transcript.derived, response.transcript.provider == "doubao" { words = response.transcript.text }
          } catch { words = nil }
        }
        guard !Task.isCancelled, card.visible, store.currentDiscussion(card), capture.selectedID == id else { return }
        guard let words, !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
          notice = language.text(.iosRecSavedNoTranscript)
          return
        }
        card.draft += (card.draft.isEmpty ? "" : " ") + words
      }
    case .none, .shortcut: break
    }
  }

  func interrupt(explicitCancel: Bool = false) {
    startTask?.cancel(); startTask = nil
    let disposition = handoff?.interrupt(explicitCancel: explicitCancel) ?? .preserve
    // Cancelling a staging task leaves the capture recovery file intact. Once
    // submitted, sendMessage owns the independent durable queue operation.
    if disposition != .none { finishTask?.cancel() }
    if disposition == .cancel || (explicitCancel && handoff == nil && active && !finishing) { capture.cancel(); notice = language.text(.iosLiveRecordingCanceled) }
    else { capture.stop() }
    handoff = nil; active = false; finishing = false; resetGesture()
  }
  private func resetGesture() {
    locked = false; holding = false; cancelArmed = false; progress = VoiceGestureProgress()
  }
}
