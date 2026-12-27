import Foundation

@main struct AudioDraftTests {
  static func main() throws {
    var checks = 0
    var failures = 0
    func check(_ value: Bool, _ name: String) {
      checks += 1
      if value {
        print("PASS \(name)")
      } else {
        failures += 1
        print("FAIL \(name)")
      }
    }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(
      "tormie-audio-tests-" + UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let owner = try WorkspaceIdentity(
      baseURL: URL(string: "https://service.example")!, userID: UUID())
    let otherUser = try WorkspaceIdentity(
      baseURL: URL(string: "https://service.example")!, userID: UUID())
    let otherServer = try WorkspaceIdentity(
      baseURL: URL(string: "https://elsewhere.example")!, userID: owner.userID)
    let drafts = AudioDraftStore(root: root)
    let first = try drafts.begin(identity: owner)
    let firstURL = try drafts.audioURL(identity: owner, draft: first)
    check(
      try drafts.load(identity: owner, id: first.id).identity == owner,
      "Recording manifest is durable and owner-bound before audio starts")
    let bytes = Data(repeating: 0x61, count: 256)
    try bytes.write(to: firstURL)
    check(!first.allowsAutomaticTranscription(freshRecordingID: first.id),
      "An unfinished original cannot use automatic transcription")
    try drafts.finish(identity: owner, id: first.id)
    let ready = try drafts.load(identity: owner, id: first.id)
    check(ready.allowsAutomaticTranscription(freshRecordingID: first.id),
      "A just-finished recording can use the visible automatic transcription choice")
    let reopened = AudioDraftStore(root: root)
    let recovered = try reopened.load(identity: owner, id: first.id)
    check(!recovered.allowsAutomaticTranscription(freshRecordingID: nil)
      && !recovered.allowsAutomaticTranscription(freshRecordingID: UUID()),
      "Reopening an original does not use the automatic choice for new recordings")
    check(
      try reopened.recoverable(identity: owner).first?.id == first.id,
      "Reopening the same account finds the retained original")
    check(
      try reopened.recoverable(identity: otherUser).isEmpty
        && reopened.recoverable(identity: otherServer).isEmpty,
      "Another user or origin never enumerates the previous account recordings")
    do {
      _ = try reopened.audioURL(identity: otherUser, draft: first)
      check(false, "Foreign draft handles cannot expose another owner audio URL")
    } catch { check(true, "Foreign draft handles cannot expose another owner audio URL") }
    let legacy = root.appendingPathComponent("legacy-global.m4a")
    try bytes.write(to: legacy)
    check(
      try reopened.recoverable(identity: otherUser).isEmpty && Data(contentsOf: legacy) == bytes,
      "Unbound legacy audio is left untouched and never assigned to a signed-in account")
    let newDraft = try drafts.begin(identity: owner)
    let newURL = try drafts.audioURL(identity: owner, draft: newDraft)
    try bytes.write(to: newURL)
    try drafts.finish(identity: owner, id: newDraft.id)
    try drafts.keepTranscript(identity: owner, id: newDraft.id, text: "Temporary preview")
    try drafts.keepStreamFinal(identity: owner, id: newDraft.id, text: "Complete words")
    try drafts.keepTranscript(identity: owner, id: newDraft.id, text: "Late preview")
    let final = try reopened.load(identity: owner, id: newDraft.id)
    check(!final.canSkipEmptyRecording, "An empty later check cannot hide a completed live caption")
    check(final.reviewedTranscript == "Complete words" && final.streamFinal == true && final.transcript == nil &&
      !final.allowsAutomaticTranscription(freshRecordingID: final.id), "A terminal caption survives restart without a second recognition job")
    try drafts.keepReviewedTranscript(identity: owner, id: newDraft.id, text: "**Corrected**")
    try drafts.keepStreamFinal(identity: owner, id: newDraft.id, text: "Late result")
    let edited = try reopened.load(identity: owner, id: newDraft.id)
    check(edited.reviewedTranscript == "**Corrected**" && edited.transcript == nil,
      "Inline corrections replace the provisional text on this draft")
    try drafts.keepReviewedTranscript(identity: owner, id: newDraft.id, text: "")
    try drafts.keepStreamFinal(identity: owner, id: newDraft.id, text: "Late result")
    try drafts.keepTranscript(identity: owner, id: newDraft.id, text: "Late preview")
    let cleared = try reopened.load(identity: owner, id: newDraft.id)
    check(!cleared.canSkipEmptyRecording, "Deliberately clearing words never clears the original")
    check(cleared.reviewedTranscript == nil && cleared.transcript == nil &&
      !cleared.allowsAutomaticTranscription(freshRecordingID: newDraft.id),
      "Clearing text preserves the original without scheduling replacement words")
    check(try Data(contentsOf: newURL) == bytes, "Editing leaves the original audio intact")
    try drafts.discard(identity: owner, id: newDraft.id)
    let interrupted = try drafts.begin(identity: owner)
    try bytes.write(to: drafts.audioURL(identity: owner, draft: interrupted))
    check(
      try reopened.recoverable(identity: owner).contains(where: {
        $0.id == interrupted.id && $0.phase == "recording"
      }), "Interrupted recordings remain recoverable after restart")
    let pending = QueuedCapture(
      id: first.id, text: "Synthetic derived transcript.", createdAt: first.createdAt,
      kind: "audio", asset: ServiceAsset(id: "synthetic-audio-asset"),
      transcriptProvider: "synthetic-ASR")
    try drafts.keepPending(identity: owner, id: first.id, capture: pending)
    let frozen = try reopened.load(identity: owner, id: first.id)
    try drafts.keepTranscript(identity: owner, id: first.id, text: "Late preview")
    let retry = try reopened.load(identity: owner, id: first.id)
    check(retry.transcript == frozen.transcript, "Provisional words cannot change the frozen draft")
    check(!retry.allowsAutomaticTranscription(freshRecordingID: first.id),
      "A pending save keeps its frozen transcription choice")
    check(
      retry.pendingCapture?.id == first.id && retry.pendingCapture?.text == pending.text
        && retry.linkedRecordID == nil,
      "A failed service save reopens the same retry identity and transcript without claiming sync")
    check(
      try Data(contentsOf: firstURL) == bytes,
      "Pending or failed network saves never change original audio bytes")
    let canceled = try drafts.begin(identity: owner)
    let canceledURL = try drafts.audioURL(identity: owner, draft: canceled)
    try bytes.write(to: canceledURL)
    try drafts.cancel(identity: owner, id: canceled.id)
    check(try !reopened.recoverable(identity: owner).contains(where: { $0.id == canceled.id })
      && Data(contentsOf: canceledURL) == bytes,
      "Explicit cancel removes only that draft from recovery while retaining its original bytes")
    do {
      try drafts.cancel(identity: owner, id: first.id)
      check(false, "A queued save cannot be canceled as a new recording")
    } catch { check(true, "A queued save cannot be canceled as a new recording") }
    check(try reopened.recoverable(identity: owner).contains(where: { $0.id == interrupted.id }),
      "Cancel leaves other recoverable originals visible")
    let ownerFolder = firstURL.deletingLastPathComponent()
    try FileManager.default.setAttributes(
      [.posixPermissions: 0o500], ofItemAtPath: ownerFolder.path)
    var failed = false
    do {
      try drafts.confirmLinked(
        identity: owner, id: first.id, recordID: "synthetic-confirmed-record")
    } catch { failed = true }
    try FileManager.default.setAttributes(
      [.posixPermissions: 0o700], ofItemAtPath: ownerFolder.path)
    let afterFailure = try reopened.load(identity: owner, id: first.id)
    let afterFailureBytes = try Data(contentsOf: firstURL)
    check(
      failed && afterFailure.linkedRecordID == nil && afterFailureBytes == bytes,
      "Failed manifest commits preserve the prior recoverable state and original bytes")
    try drafts.confirmLinked(identity: owner, id: first.id, recordID: "synthetic-confirmed-record")
    check(
      try !reopened.recoverable(identity: owner).contains(where: { $0.id == first.id })
        && Data(contentsOf: firstURL) == bytes,
      "Confirmed service capture links the manifest while retaining original audio")
    check(
      try reopened.recoverable(identity: owner).contains(where: { $0.id == interrupted.id }),
      "Confirming one recording cannot hide another pending original")
    let corrupted = try drafts.begin(identity: owner)
    let damagedAudio = try drafts.audioURL(identity: owner, draft: corrupted)
    try bytes.write(to: damagedAudio)
    let damagedManifest = damagedAudio.deletingPathExtension().appendingPathExtension("json")
    try Data("synthetic broken index".utf8).write(to: damagedManifest)
    let isolated = try reopened.inspect(identity: owner)
    check(isolated.unreadable >= 1 && isolated.drafts.contains(where: { $0.id == interrupted.id }) &&
      !isolated.drafts.contains(where: { $0.id == corrupted.id }),
      "S-04 a damaged manifest does not hide healthy originals or recover unverified media")
    check(try Data(contentsOf: damagedAudio) == bytes, "S-04 scanning a broken recording never deletes its original")
    let partial = try drafts.begin(identity: owner)
    let url = try drafts.audioURL(identity: owner, draft: partial)
    try bytes.write(to: url)
    try drafts.finish(identity: owner, id: partial.id, interrupted: true)
    try drafts.keepStreamFinal(identity: owner, id: partial.id, text: "Synthetic late result")
    let retained = try reopened.load(identity: owner, id: partial.id)
    check(!retained.finishedCleanly && !retained.canSkipEmptyRecording &&
      !retained.allowsAutomaticTranscription(freshRecordingID: partial.id) && retained.reviewedTranscript == nil,
      "B-04 stopping before the input monitor runs cannot send, auto-transcribe, finalize or skip an interrupted take")
    check(try Data(contentsOf: url) == bytes, "The interrupted take remains available for explicit review")
    do {
      let lowPower = AudioDraftStore(root: root.appendingPathComponent("J07"))
      let take = try lowPower.begin(identity: owner)
      let recording = try lowPower.audioURL(identity: owner, draft: take)
      try bytes.write(to: recording)
      try lowPower.finish(identity: owner, id: take.id)
      let nextBoot = AudioDraftStore(root: lowPower.root)
      let afterBoot = try nextBoot.recoverable(identity: owner)
      check(afterBoot.first?.finishedBytes == bytes.count && afterBoot.first?.finishedCleanly == true
        && afterBoot.first?.allowsAutomaticTranscription(freshRecordingID: nil) == false,
        "A complete file survives reopening without renewed permission to start recognition")
      let fragment = Data(bytes.prefix(17))
      try fragment.write(to: recording)
      let recovered = try nextBoot.recoverable(identity: owner)
      check(recovered.first?.interrupted == true && recovered.first?.finishedCleanly == false
        && recovered.first?.allowsAutomaticTranscription(freshRecordingID: take.id) == false,
        "Changed length retains the partial original for inspection without automatic recognition")
      try nextBoot.keepStreamFinal(identity: owner, id: take.id, text: "Synthetic delayed final")
      try nextBoot.finish(identity: owner, id: take.id)
      let interruptedAgain = try nextBoot.load(identity: owner, id: take.id)
      check(try Data(contentsOf: recording) == fragment && interruptedAgain.reviewedTranscript == nil
        && interruptedAgain.interrupted == true && interruptedAgain.finishedBytes == bytes.count,
        "Late final words and another stop cannot recertify a changed recording")
      try nextBoot.cancel(identity: owner, id: take.id)
      do {
        try nextBoot.finish(identity: owner, id: take.id)
        check(false, "A stale stop cannot revive a cancelled recording")
      } catch AudioDraftError.pendingMismatch {
        check(try nextBoot.recoverable(identity: owner).isEmpty && Data(contentsOf: recording) == fragment,
          "A stale stop cannot revive a cancelled recording or remove its retained bytes")
      }
      let nextTake = try lowPower.begin(identity: owner)
      let replacement = try lowPower.audioURL(identity: owner, draft: nextTake)
      try bytes.write(to: replacement)
      try lowPower.finish(identity: owner, id: nextTake.id)
      try nextBoot.keepTranscript(identity: owner, id: take.id, text: "Previous take")
      let retained = try nextBoot.recoverable(identity: owner)
      check(retained.count == 1 && retained.first?.id == nextTake.id && retained.first?.transcript == nil,
        "K-09 cancelling one take and immediately beginning another keeps late text isolated")
    }
    let sourceStore = AudioDraftStore(root: root.appendingPathComponent("G08"))
    let sources: [AudioDraftSource] = [.chat("main"), .notes, .discussion("record-v1"), .chat("second")]
    var identifiers: [UUID] = []
    for source in sources {
      let draft = try sourceStore.begin(identity: owner, source: source)
      try Data([UInt8(identifiers.count)]).write(to: sourceStore.audioURL(identity: owner, draft: draft))
      try sourceStore.finish(identity: owner, id: draft.id)
      identifiers.append(draft.id)
    }
    let recoveredDrafts = try AudioDraftStore(root: sourceStore.root).recoverable(identity: owner)
    check(recoveredDrafts.count == sources.count, "G-08 all originals remain accessible to their owner")
    for (index, source) in sources.enumerated() {
      let preferred = source.preferred(in: recoveredDrafts)
      check(preferred == identifiers[index], "G-08 each destination recovers only its own original")
      let saved = try sourceStore.load(identity: owner, id: identifiers[index])
      check(try Data(contentsOf: sourceStore.audioURL(identity: owner, draft: saved)) == Data([UInt8(index)]),
        "G-08 every selected take has its own unmodified bytes")
    }
    var unknownSource = recoveredDrafts[0]
    unknownSource.source = nil
    let decoded = try JSONDecoder().decode(AudioDraft.self, from: JSONEncoder().encode(unknownSource))
    check(sources.allSatisfy { $0.preferred(in: [decoded]) == nil } &&
      AudioDraftSource.chat("new").preferred(in: recoveredDrafts) == nil,
      "Unknown and unrelated sources remain available only by explicit selection")
    print("\(checks) audio recovery checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
