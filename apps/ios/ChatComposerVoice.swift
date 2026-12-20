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
  private(set) var sentRevision = 0
  @ObservationIgnored private var handoff: ChatVoiceHandoff?
  @ObservationIgnored private var startTask: Task<Void, Never>?
  @ObservationIgnored private var finishTask: Task<Void, Never>?

  func bind(_ store: WorkspaceStore) {
    capture.bind(identity: store.identity, client: store.client,
      liveCaptionsAvailable: store.canUseLiveCaptions)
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
      ? "Recording kept on this device. Tap Saved recording to review it."
      : "Check Voice in the + menu for saved recordings."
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
    finishTask = Task {
      let final = await capture.finish()
      guard handoff === token, !Task.isCancelled else { return }
      guard capture.selectedID == draft.id, let original = capture.savedURL else {
        interrupt(); notice = retainedNotice; return
      }
      let admission = await FinishedVoiceRecording.inspect(original)
      guard handoff === token, !Task.isCancelled, store.identity == draft.identity else { return }
      let result: ChatVoiceFinishResult
      switch admission {
      case let .ready(duration, text):
        let transcript = (final ?? text).map { ChatTranscript(text: $0, provider: final == nil ? FinishedVoiceRecording.transcriptProvider : "doubao") }
        result = await store.finishChatVoice(token, original: original, draft: draft,
          duration: duration, transcribe: transcribe && transcript == nil, transcript: transcript)
      case .noWords:
        capture.skipEmptyRecording(draft)
        notice = FinishedVoiceRecording.discardedNotice
        handoff = nil; active = false; finishing = false
        return
      case .needsReview:
        result = .retained
      }
      guard handoff === token else { return }
      handoff = nil; active = false; finishing = false
      switch result {
      case .sent: notice = nil; sentRevision &+= 1
      case .attached: notice = "Recording attached. Send when you’re ready."
      case .retained: notice = retainedNotice
      }
    }
  }
  func interrupt(explicitCancel: Bool = false) {
    startTask?.cancel(); startTask = nil
    let disposition = handoff?.interrupt(explicitCancel: explicitCancel) ?? .preserve
    // Cancelling a staging task leaves the capture recovery file intact. Once
    // submitted, sendMessage owns the independent durable queue operation.
    if disposition != .none { finishTask?.cancel() }
    if disposition == .cancel { capture.cancel(); notice = "Recording canceled" }
    else { capture.stop() }
    handoff = nil; active = false; finishing = false; resetGesture()
  }
  private func resetGesture() {
    locked = false; holding = false; cancelArmed = false; progress = VoiceGestureProgress()
  }
}
