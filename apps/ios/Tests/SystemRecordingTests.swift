import Foundation

@main struct SystemRecordingTests {
  @MainActor final class CaptionOwner { var permitted = true }
  @MainActor static func main() throws {
    let a = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    let b = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    var entry = SystemRecordingEntry(startImmediately: true)
    precondition(!entry.claimStart(isForeground: false, phase: .idle, savingDraft: false))
    precondition(entry.claimStart(isForeground: true, phase: .idle, savingDraft: false))
    precondition(!entry.claimStart(isForeground: true, phase: .idle, savingDraft: false))
    var inspection = SystemRecordingEntry(startImmediately: true, requestedID: UUID())
    precondition(!inspection.claimStart(isForeground: true, phase: .idle, savingDraft: false))
    var passive = SystemRecordingEntry(startImmediately: false)
    precondition(!passive.claimStart(isForeground: true, phase: .idle, savingDraft: false))
    for phase: SystemRecordingState.Phase in [.preparing, .recording, .paused, .finishing] {
      var active = SystemRecordingEntry(startImmediately: true)
      precondition(!active.claimStart(isForeground: true, phase: phase, savingDraft: false))
      precondition(!active.claimStart(isForeground: true, phase: .idle, savingDraft: false))
    }
    var saving = SystemRecordingEntry(startImmediately: true)
    precondition(!saving.claimStart(isForeground: true, phase: .idle, savingDraft: true))
    precondition(!saving.claimStart(isForeground: true, phase: .idle, savingDraft: false))
    var state = SystemRecordingState()
    let id = UUID()
    precondition(SystemRecordingLink.sessionID(url: SystemRecordingLink.url(id: id.uuidString)) == id)
    precondition(SystemRecordingLink.sessionID(url: URL(string: "tormie://recording/\(id)?start=true")!) == nil)
    precondition(state.begin(id: id, account: a))
    precondition(!state.begin(id: UUID(), account: a))
    precondition(!state.started(id: UUID()))
    precondition(state.started(id: id))
    precondition(!state.claimFinish(id: id, account: b))
    precondition(!state.claimFinish(id: UUID(), account: a))
    precondition(!state.pause(id: UUID()))
    precondition(state.pause(id: id) && state.phase == .paused)
    precondition(!state.pause(id: id))
    precondition(!state.resume(id: UUID()))
    precondition(state.resume(id: id) && state.phase == .recording)
    precondition(state.pause(id: id))
    precondition(state.claimFinish(id: id, account: a))
    precondition(!state.claimFinish(id: id, account: a))
    let lockedContext = SystemCaptureContext(account: a, generation: UUID(), expiresAt: .distantFuture)
    let sameUserAgain = SystemCaptureContext(account: a, generation: UUID(), expiresAt: .distantFuture)
    var lockedFinish = SystemRecordingFinish(id: id, context: lockedContext, forReview: true,
      preview: "Synthetic fragment", usedCloud: true, deviceOnly: false, requested: false, accountAllows: true)
    lockedFinish.terminalCaption = "Synthetic final words"
    var signedIn: CaptionOwner? = CaptionOwner()
    weak var microphoneOwner = signedIn
    lockedFinish.bindCaptionOwner(microphoneOwner!) { $0.permitted }
    microphoneOwner = nil
    precondition(state.waitForUnlock(lockedFinish))
    precondition(!state.waitForUnlock(lockedFinish))
    precondition(!state.completeFinish(id: id, account: a))
    precondition(state.takeAfterUnlock(current: nil) == nil)
    precondition(state.takeAfterUnlock(current: sameUserAgain) == nil)
    precondition(state.takeAfterUnlock(current: .init(account: b, generation: lockedContext.generation, expiresAt: .distantFuture)) == nil)
    let resumedFinish = state.takeAfterUnlock(current: lockedContext)
    precondition(resumedFinish?.terminalCaption == "Synthetic final words" && resumedFinish?.sealed == nil)
    precondition(resumedFinish?.permittedFinal == "Synthetic final words")
    signedIn?.permitted = false
    precondition(resumedFinish?.permittedFinal == nil)
    signedIn?.permitted = true
    var noDuplicate = SystemRecordingFinish(id: id, context: lockedContext, forReview: false, preview: "",
      usedCloud: true, deviceOnly: false, requested: true, accountAllows: true)
    noDuplicate.terminalCaption = resumedFinish?.permittedFinal
    noDuplicate.seal(duration: 445, text: nil, streamFinal: false)
    precondition(noDuplicate.sealed?.transcribe == false)
    signedIn = nil
    precondition(resumedFinish?.permittedFinal == nil)
    precondition(resumedFinish?.id == id && resumedFinish?.forReview == true && resumedFinish?.allowsFileTranscription == false)
    for _ in 0..<10 { precondition(state.takeAfterUnlock(current: lockedContext) == nil) }
    // A second lock between inspection and handoff must not outlive sign-out.
    precondition(state.waitForUnlock(lockedFinish))
    state.end()
    precondition(state.waitingForUnlock == nil && state.takeAfterUnlock(current: lockedContext) == nil)
    var coldLaunch = SystemRecordingState()
    precondition(coldLaunch.takeAfterUnlock(current: lockedContext) == nil)
    precondition(!coldLaunch.waitForUnlock(lockedFinish))
    print("B-01/B-09/B-10 protected stop resumes once, pinned to the same login and recording.")
    let replacement = UUID()
    precondition(state.begin(id: replacement, account: b))
    precondition(state.started(id: replacement))
    precondition(!state.completeFinish(id: id, account: a))
    precondition(state.id == replacement && state.phase == .recording)
    precondition(state.claimFinish(id: replacement, account: b))
    precondition(!state.waitForUnlock(lockedFinish))
    var saveRequest = SystemRecordingFinish(id: replacement,
      context: .init(account: b, generation: UUID(), expiresAt: .distantFuture),
      forReview: false, preview: "", usedCloud: false, deviceOnly: false, requested: true, accountAllows: true)
    saveRequest.seal(duration: 445, text: nil, streamFinal: false)
    precondition(state.waitForUnlock(saveRequest))
    var beforeWrite = state.takeAfterUnlock(current: saveRequest.context)!
    precondition(!beforeWrite.forReview && beforeWrite.sealed?.transcribe == true && !beforeWrite.handedOff)
    beforeWrite.handedOff = true
    precondition(state.waitForUnlock(beforeWrite))
    let afterWrite = state.takeAfterUnlock(current: saveRequest.context)!
    precondition(afterWrite.handedOff && afterWrite.sealed == saveRequest.sealed)
    for (local, requested, accountAllows) in [(true, true, true), (false, false, true), (false, true, false)] {
      var denied = SystemRecordingFinish(id: replacement, context: saveRequest.context,
        forReview: false, preview: "", usedCloud: false, deviceOnly: local, requested: requested, accountAllows: accountAllows)
      denied.seal(duration: 445, text: nil, streamFinal: false)
      precondition(state.waitForUnlock(denied))
      precondition(state.takeAfterUnlock(current: saveRequest.context)?.sealed?.transcribe == false)
    }
    precondition(!state.completeFinish(id: replacement, account: a))
    precondition(state.completeFinish(id: replacement, account: b))
    precondition(state.phase == .idle)
    var clock = SystemRecordingClock()
    clock.resume(at: 100)
    clock.pause(at: 108)
    precondition(clock.elapsed(at: 200) == 8)
    clock.resume(at: 250)
    clock.pause(at: 264)
    precondition(clock.elapsed(at: 300) == 22)
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = SystemRecordingDraftStore(root: root)
    let draft = try store.begin(account: a)
    let url = store.audioURL(draft)
    try Data([1,2,3,4]).write(to: url)
    try store.ready(draft)
    let recovered = try store.recover(account: a)
    precondition(recovered.count == 1 && recovered[0].id == draft.id)
    precondition(recovered[0].voice == nil && recovered[0].finishedBytes == 4)
    try Data([1,2]).write(to: url)
    do {
      try store.ready(recovered[0])
      preconditionFailure("An open review must not recertify a shortened file")
    } catch SystemCaptureError.damaged {}
    do {
      _ = try store.measured(draft, expecting: recovered[0].finishedBytes)
      preconditionFailure("Unlock must not replace the measured length of a stopped file")
    } catch SystemCaptureError.damaged {}
    do {
      try store.discardEmptyRecording(recovered[0])
      preconditionFailure("No automatic removal after the file changes while waiting for a final transcript")
    } catch SystemCaptureError.damaged {}
    var lockedStop = SystemRecordingFinish(id: draft.id, context: lockedContext, forReview: false,
      preview: "", usedCloud: false, deviceOnly: false, requested: true, accountAllows: true)
    lockedStop.recordClosedSize(nil)
    lockedStop.seal(duration: 5, text: nil, streamFinal: false)
    precondition(lockedStop.forReview && !lockedStop.allowsFileTranscription && lockedStop.sealed == nil)
    let surviving = try Data(contentsOf: url)
    precondition(surviving == Data([1,2]))
    try Data([1,2,3,4]).write(to: url)
    let voice = SystemVoiceCapture(duration: 2, onDeviceText: "Synthetic transcript", transcribe: false)
    try store.ready(draft, voice: voice)
    let prepared = try store.recover(account: a)
    precondition(prepared.first?.voice == voice)
    let others = try store.recover(account: b)
    precondition(others.isEmpty)
    var review = draft
    review.preview = "明天 review the first draft."
    try store.ready(review)
    let reopened = try store.recover(account: a)
    precondition(reopened.first?.preview == review.preview && reopened.first?.voice == nil)
    review.review("明天 **review** 第二版。", duration: 8)
    try store.ready(review)
    let edited = try store.recover(account: a)
    precondition(edited.first?.voice?.onDeviceText == "明天 **review** 第二版。")
    precondition(edited.first?.voice?.provider == "user-edited" && edited.first?.preview == nil)
    review.review("  ", duration: 8)
    try store.ready(review)
    let cleared = try store.recover(account: a)
    precondition(cleared.first?.voice?.reviewed == true && cleared.first?.voice?.onDeviceText == nil)
    precondition(cleared.first?.preview == nil)
    precondition(!cleared[0].shouldTranscribeOnSave(fresh: true, requested: true))
    precondition(!edited[0].shouldTranscribeOnSave(fresh: true, requested: true))

    var interrupted = draft
    interrupted.prepareReview(duration: 445, terminal: "Synthetic C", continuous: false,
      localText: nil, provisional: "Synthetic A C")
    precondition(interrupted.voice?.onDeviceText == nil && interrupted.preview == "Synthetic A C")
    precondition(interrupted.shouldTranscribeOnSave(fresh: true, requested: true))
    precondition(!interrupted.shouldTranscribeOnSave(fresh: true, requested: false))
    precondition(!interrupted.shouldTranscribeOnSave(fresh: false, requested: true))
    try store.ready(interrupted)
    let restoredGap = try store.recover(account: a)[0]
    precondition(restoredGap.preview == "Synthetic A C" && restoredGap.voice?.onDeviceText == nil)
    precondition(!restoredGap.shouldTranscribeOnSave(fresh: false, requested: true))
    var complete = draft
    complete.prepareReview(duration: 445, terminal: "Synthetic A B C", continuous: true,
      localText: nil, provisional: "Synthetic A C")
    precondition(complete.voice?.provider == "doubao" && complete.preview == nil)
    precondition(complete.voice?.onDeviceText == "Synthetic A B C")
    precondition(!complete.shouldTranscribeOnSave(fresh: true, requested: true))
    var short = draft
    short.prepareReview(duration: 2, terminal: nil, continuous: false, localText: "Buy tickets", provisional: "")
    precondition(short.voice?.provider == "apple-on-device" && short.voice?.onDeviceText == "Buy tickets")
    precondition(!short.shouldTranscribeOnSave(fresh: true, requested: true))
    print("V-03 V-04 V-07 A-01 A-03 A-04 V-11 K-01 review transcript boundaries passed.")
    let retainedBytes = try Data(contentsOf: url)
    precondition(retainedBytes == Data([1,2,3,4]))
    // Simulate a full volume only at the atomic metadata write. Never fill a
    // simulator or the shared machine, and compare the entire original twice.
    var full = store
    full.writeManifest = { _, _ in throw CocoaError(.fileWriteOutOfSpace) }
    let checkpoint = try full.checkpointForReview(short)
    precondition(checkpoint == .needsSpace)
    let held = try full.recover(account: a)
    precondition(held.count == 1 && held.first?.id == short.id && held.first?.voice != short.voice)
    let duringFailure = try Data(contentsOf: url)
    precondition(duringFailure == retainedBytes)
    do { try full.ready(short); preconditionFailure("Never claim a successful save when the write fails") }
    catch { precondition(SystemRecordingDraftStore.isOutOfSpace(error)) }
    let nested = NSError(domain: NSCocoaErrorDomain, code: CocoaError.fileWriteUnknown.rawValue,
      userInfo: [NSUnderlyingErrorKey: POSIXError(.ENOSPC)])
    precondition(SystemRecordingDraftStore.isOutOfSpace(nested))
    precondition(!SystemRecordingDraftStore.isOutOfSpace(CocoaError(.fileWriteNoPermission)))
    let retried = try store.checkpointForReview(short)
    let restored = try store.recover(account: a)
    let afterRetry = try Data(contentsOf: url)
    precondition(retried == .written && restored.count == 1 && restored.first?.voice == short.voice)
    precondition(afterRetry == retainedBytes)
    print("S-01 full storage keeps one readable original. Retry commits the pending review once.")
    try store.markStaged(draft)
    let staged = try store.recover(account: a)
    precondition(staged.isEmpty)
    precondition(FileManager.default.fileExists(atPath: url.path))
    let handedOff = try store.begin(account: a)
    try retainedBytes.write(to: store.audioURL(handedOff))
    try store.ready(handedOff)
    try full.markStaged(handedOff)
    let afterHandoff = try SystemRecordingDraftStore(root: root).inspect(account: a)
    let originalAfterHandoff = try Data(contentsOf: store.audioURL(handedOff))
    precondition(afterHandoff.drafts.isEmpty && afterHandoff.unreadable == 0 && originalAfterHandoff == retainedBytes)
    print("S-01 a full volume after durable handoff does not re-offer the recording as unsaved.")
    let claimed = try store.begin(account: a)
    try retainedBytes.write(to: store.audioURL(claimed))
    try store.ready(claimed)
    var unavailable = store
    unavailable.writeManifest = { _, _ in throw CocoaError(.fileWriteNoPermission) }
    let restart = SystemRecordingDraftStore(root: root)
    let candidates = try restart.recover(account: a)
    precondition(candidates.map(\.id) == [claimed.id])
    let invisible = restart.unclaimedDrafts(candidates, active: nil,
      claimed: { $0.account == a && $0.id == claimed.id }, retire: { try? unavailable.markStaged($0) })
    let retryCandidates = try restart.recover(account: a)
    precondition(invisible.isEmpty && retryCandidates.map(\.id) == [claimed.id])
    let unrelated = restart.unclaimedDrafts(retryCandidates, active: nil,
      claimed: { $0.account == b }, retire: { _ in preconditionFailure("wrong account") })
    precondition(unrelated.map(\.id) == [claimed.id])
    let hidden = restart.unclaimedDrafts(retryCandidates, active: nil,
      claimed: { $0.account == a && $0.id == claimed.id }, retire: { try? restart.markStaged($0) })
    let afterRetirement = try restart.recover(account: a)
    precondition(hidden.isEmpty && afterRetirement.isEmpty)
    print("K-10 a committed writing receipt survives a failed manifest write and a second launch")
    let empty = try store.begin(account: a)
    try Data([1, 2, 3, 4]).write(to: store.audioURL(empty))
    try store.ready(empty)
    try store.discard(empty)
    precondition(!FileManager.default.fileExists(atPath: store.audioURL(empty).path))
    let afterDiscard = try store.recover(account: a)
    precondition(afterDiscard.isEmpty)
    let intact = try store.begin(account: a)
    let damaged = try store.begin(account: a)
    let absent = try store.begin(account: a)
    for item in [intact, damaged, absent] {
      try Data([7, 2, 5]).write(to: store.audioURL(item))
      try store.ready(item, voice: SystemVoiceCapture(duration: 7, onDeviceText: nil, transcribe: true))
    }
    func manifest(_ item: SystemRecordingDraft) -> URL {
      store.audioURL(item).deletingPathExtension().appendingPathExtension("json")
    }
    try Data("partial".utf8).write(to: manifest(damaged))
    try FileManager.default.removeItem(at: manifest(absent))
    let scan = try store.inspect(account: a)
    precondition(scan.unreadable == 2 && Set(scan.drafts.map(\.id)) == [intact.id, damaged.id, absent.id])
    for item in scan.drafts where item.id != intact.id {
      precondition(item.voice == nil && item.preview == nil && !item.shouldTranscribeOnSave(fresh: false, requested: true))
      let data = try Data(contentsOf: store.audioURL(item))
      precondition(data == Data([7, 2, 5]))
    }
    let wrong = try store.begin(account: b)
    try FileManager.default.copyItem(at: manifest(wrong), to: manifest(absent))
    let foreign = try store.inspect(account: a)
    precondition(!foreign.drafts.contains { $0.id == absent.id })
    try FileManager.default.removeItem(at: store.audioURL(intact))
    let missing = try store.inspect(account: a)
    precondition(missing.unreadable == 3 && missing.drafts.map(\.id) == [damaged.id])
    let untouched = try Data(contentsOf: manifest(damaged))
    precondition(untouched == Data("partial".utf8))
    print("S-02 S-04 S-08 Q-02 interrupted manifests recover only owner-bound local audio. Missing audio stays unsent.")
    print("Recording session identity, single finish and account-bound original recovery passed.")
  }
}
