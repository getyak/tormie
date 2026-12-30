import Foundation
import Observation

// These disposable fixtures deliberately exercise AI/ASR after account permission.
@MainActor private func grantSyntheticProcessing(_ store: WorkspaceStore) {
  guard let user = store.session?.user.id else { preconditionFailure("Synthetic processing requires a bound account") }
  store.processingPrivacy = ProcessingPrivacy(userId: user, aiProcessing: true, voiceTranscription: true,
    disclosure: .init(version: "synthetic-permission-v1",
      ai: .init(provider: "Synthetic fixture", model: "synthetic", description: "Only explicit synthetic test text."),
      voice: .init(provider: "Synthetic fixture", model: "synthetic", description: "Only explicit synthetic test audio."),
      terms: "Synthetic local fixture; no real provider calls.", policyUrl: "https://tormie.com/app-privacy/"))
}

private final class ReceiptInvalidation: @unchecked Sendable {
  private let lock = NSLock()
  private var invalidated = false
  func mark() { lock.lock(); invalidated = true; lock.unlock() }
  var wasInvalidated: Bool { lock.lock(); defer { lock.unlock() }; return invalidated }
}

extension WorkspaceDisk {
  func holdOfflineSave(ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) {
    ready.yield(); release.wait()
  }
}

@main @MainActor struct OfflineCaptureTests {
  private static func checkBackgroundRecording(root: URL, owner: WorkspaceIdentity,
    session: ServiceSession, check: (Bool, String) -> Void) async throws {
    let files = ChatMediaStore(root: root.appendingPathComponent("background-originals"))
    let stamp = "2026-12-26T19:20:00Z"
    let url = root.appendingPathComponent("synthetic-background-queued.m4a")
    try Data(repeating: 26, count: 1024).write(to: url)
    var media = try await files.stage(url, owner: owner, mime: "audio/mp4", createdAt: stamp, timezone: "UTC")
    media.transcribeOnSend = false
    let note = QueuedCapture(text: "Synthetic background caption", createdAt: stamp, kind: "audio",
      localMedia: media, askFeedback: false)
    let other = try await files.stage(url, owner: owner, mime: "audio/mp4", createdAt: stamp, timezone: "UTC")
    let second = QueuedCapture(text: "Synthetic other audio", createdAt: stamp, kind: "audio", localMedia: other)
    let writing = QueuedCapture(text: "Synthetic independent note", createdAt: stamp)
    @MainActor func fixture(_ name: String, _ rows: [QueuedCapture], offline: Bool = true) throws -> WorkspaceStore {
      let cache = WorkspaceCache(root: root.appendingPathComponent("background-" + name))
      let state = CachedWorkspace(identity: owner, pending: CaptureOutbox(items: rows))
      try cache.save(state)
      let store = WorkspaceStore(cache: WorkspaceDisk(cache: cache), chatFiles: files)
      store.serverAddress = owner.origin
      store.session = session
      store.aiAfterCapture = false
      store.state = state
      if offline { store.networkPathChanged(available: false, epoch: store.writingSessionID) }
      return store
    }
    var released = 0
    var held = note
    held.heldVoiceDraft = true
    held.syncBlocked = true
    var backoff = note
    backoff.retryAfter = Date().addingTimeInterval(120)
    let cooling = try fixture("cooldown", [second, backoff], offline: false)
    let cooldownWindow = cooling.beginRecordingWindow(release: {})
    check(!cooling.canRetryCapture(second) && cooling.captureWaitReason(second) == .rateLimited && cooldownWindow == nil,
      "L-07 a delayed fresh turn blocks misleading retries and background grants for the earlier recording")
    for (index, row) in [held, backoff, writing].enumerated() {
      let phone = try fixture("excluded-\(index)", [row])
      check(phone.beginRecordingWindow(release: { released += 1 }) == nil,
        "V-08 held recordings, service delays and unrelated writing never start background delivery")
    }
    let expired = try fixture("expired", [note])
    guard let first = expired.beginRecordingWindow(release: { released += 1 }) else { throw WorkspaceError.invalidResponse }
    expired.pause()
    expired.endRecordingWindow(first)
    expired.endRecordingWindow(first)
    expired.networkPathChanged(available: true, epoch: expired.writingSessionID)
    check(released == 1 && !expired.syncing && expired.pending == [note],
      "V-08 OS expiry releases the grant once and keeps the original")
    let saved = try await expired.pendingAudioURL(note.id)
    check(try Data(contentsOf: saved) == Data(contentsOf: url), "V-08 expiration never deletes the audio")
    let phone = try fixture("maps", [note, writing, second])
    let epoch = phone.writingSessionID
    let id = phone.beginRecordingWindow { released += 1 }
    check(id != nil && phone.beginRecordingWindow(release: { released += 1 }) == nil,
      "V-08 repeated deactivation grants only one window")
    phone.pause()
    phone.endRecordingWindow(first)
    phone.networkPathChanged(available: true, epoch: UUID())
    check(!phone.syncing && phone.pending.count == 3 && released == 1, "V-08 another account cannot wake the queue")
    phone.networkPathChanged(available: true, epoch: epoch)
    phone.networkPathChanged(available: true, epoch: epoch)
    for _ in 0..<300 where phone.syncing || released < 2 { try await Task.sleep(for: .milliseconds(20)) }
    check(released == 2 && phone.records.map(\.id) == [note.recordID] && phone.pending == [writing, second],
      "V-08 a restored path only advances the saved recording, leaving other work for foreground")
    check(phone.records.first?.text == note.text && phone.state?.pendingTranscriptions?.isEmpty != false,
      "V-08 upload never implies a new request for speech")
    await phone.resume()
    for _ in 0..<300 where phone.syncing { try await Task.sleep(for: .milliseconds(20)) }
    check(phone.pending.isEmpty && phone.records.filter { $0.id == note.recordID }.count == 1,
      "V-08 return to Notes completes pending work without another copy or a manual refresh")
    phone.pause()
    var delayed = note
    delayed.notBefore = Date().addingTimeInterval(60)
    let undo = try fixture("undo", [delayed])
    let undoID = undo.beginRecordingWindow { released += 1 }
    undo.pause()
    undo.networkPathChanged(available: true, epoch: undo.writingSessionID)
    check(undoID != nil && !undo.syncing && undo.pending == [delayed], "V-08 reconnect respects the undo window")
    undo.endRecordingWindow()
    check(released == 3, "V-08 the protected-data boundary can retire a waiting recording")
    func gate(_ action: String) async throws -> Bool {
      let endpoint = URL(string: owner.origin)!.appendingPathComponent("qa/background-" + action)
      let (data, _) = try await URLSession.shared.data(from: endpoint)
      return (try JSONSerialization.jsonObject(with: data) as? [String: Bool])?["waiting"] == true
    }
    for mode in ["expire", "continue", "reconnect"] {
      let file = root.appendingPathComponent("synthetic-background-held-" + mode + ".m4a")
      try Data(repeating: 19, count: 2048).write(to: file)
      var voice = try await files.stage(file, owner: owner, mime: "audio/mp4", createdAt: stamp, timezone: "UTC")
      voice.transcribeOnSend = mode == "expire"
      let capture = QueuedCapture(text: "Synthetic \(mode) during upload", createdAt: stamp,
        kind: "audio", localMedia: voice, askFeedback: false)
      let active = try fixture(mode, [capture, second])
      let generation = active.writingSessionID
      let baseline = released
      _ = try await gate("prepare")
      active.networkPathChanged(available: true, epoch: generation)
      var waiting = false
      for _ in 0..<200 {
        if try await gate("status") { waiting = true; break }
        try await Task.sleep(for: .milliseconds(20))
      }
      let task = active.beginRecordingWindow { released += 1 }
      active.pause()
      if mode == "expire" { active.endRecordingWindow(task) }
      if mode == "reconnect" {
        active.networkPathChanged(available: false, epoch: generation)
        active.networkPathChanged(available: true, epoch: generation)
      }
      _ = try await gate("release")
      check(waiting && task != nil, "V-08 foreground already owned the media lane before \(mode)")
      for _ in 0..<300 where active.syncing { try await Task.sleep(for: .milliseconds(20)) }
      check(!active.syncing && active.pending.last == second, "V-08 \(mode) never takes the next original")
      if mode == "expire" {
        let item = active.pending.first
        check(item?.id == capture.id && item?.asset != nil && item?.frozenBody == nil &&
          item?.localMedia?.transcribeOnSend == true && active.records.isEmpty && active.syncDeliveryIssue == nil,
          "V-08 keep the late upload receipt and permission without starting discovery, speech or creation")
      } else {
        check(active.records.map(\.id) == [capture.recordID] && active.pending == [second],
          "V-08 \(mode) delivers the same foreground recording without a second tap")
      }
      active.endRecordingWindow()
      check(released == baseline + 1, "V-08 release each in-flight grant once")
    }
    let chatURL = root.appendingPathComponent("synthetic-background-held-chat.m4a")
    try Data(repeating: 11, count: 2048).write(to: chatURL)
    let chatAudio = try await files.stage(chatURL, owner: owner, mime: "audio/mp4", createdAt: stamp, timezone: "UTC")
    let message = QueuedMessage(text: "Synthetic chat with audio", sources: [], requestAI: false,
      createdAt: stamp, attachments: [chatAudio])
    let chat = try fixture("chat", [])
    chat.state?.pendingMessages = [message]
    _ = try await gate("prepare")
    chat.networkPathChanged(available: true, epoch: chat.writingSessionID)
    var sending = false
    for _ in 0..<200 {
      if try await gate("status") { sending = true; break }
      try await Task.sleep(for: .milliseconds(20))
    }
    chat.state?.pending = CaptureOutbox(items: [delayed])
    let window = chat.beginRecordingWindow { released += 1 }
    chat.pause()
    _ = try await gate("release")
    for _ in 0..<300 where chat.syncing { try await Task.sleep(for: .milliseconds(20)) }
    check(sending && window != nil && !chat.syncing && chat.messages.isEmpty && chat.records.isEmpty &&
      chat.pendingMessages.first?.attachments?.first?.asset != nil &&
      chat.pendingMessages.first?.attachments?.first?.source == nil,
      "V-08 retain an earlier Chat upload receipt without sending a message or creating a Chat original")
    chat.endRecordingWindow()
  }
  // Keep the corruption harness separate from the live delivery scenarios.
  private static func checkDamagedQueue(root: URL, owner: WorkspaceIdentity, session: ServiceSession,
    check: (Bool, String) -> Void) async throws {
    let cache = WorkspaceCache(root: root.appendingPathComponent("damaged-queue"))
    let files = ChatMediaStore(root: root.appendingPathComponent("damaged-queue-originals"))
    let source = root.appendingPathComponent("synthetic-twin-damaged.m4a")
    let bytes = Data(repeating: 42, count: 1024)
    try bytes.write(to: source)
    let stamp = "2026-12-26T09:10:11Z"
    let audio = try await files.stage(source, owner: owner, mime: "audio/mp4")
    let a = QueuedCapture(text: "Synthetic before isolated item", createdAt: stamp)
    let broken = QueuedCapture(text: "Synthetic original caption", createdAt: stamp, kind: "audio",
      localMedia: audio, askFeedback: true, textRevisions: [.init(id: UUID(), text: "Synthetic latest caption")])
    let b = QueuedCapture(text: "Synthetic after isolated item", createdAt: stamp)
    var state = CachedWorkspace(identity: owner, pending: CaptureOutbox(items: [a, broken, b]))
    state.writingDraft = RecordWritingDraft(text: "Synthetic separate draft", context: RecordCaptureContext())
    try cache.save(state)
    let file = cache.root.appendingPathComponent(owner.storageKey + ".json")
    var wire = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [String: Any]
    var pending = wire["pending"] as! [String: Any]
    var rows = pending["items"] as! [[String: Any]]
    rows[1]["createdAt"] = ["broken": true]
    rows[1]["unrecognized"] = ["synthetic": 42]
    pending["items"] = rows; wire["pending"] = pending
    let damaged = try JSONSerialization.data(withJSONObject: wire)
    try damaged.write(to: file, options: .atomic)
    let phone = WorkspaceStore(cache: WorkspaceDisk(cache: cache), chatFiles: files)
    phone.serverAddress = owner.origin
    try await phone.activate(session)
    check(phone.pending == [a, b] && phone.recordDraft == "Synthetic separate draft" &&
      phone.isolatedCaptures.count == 1 && phone.hasSyncNoteIssue && phone.hasSyncNoteActivity,
      "S-04 one invalid field cannot hide adjacent pending notes, the writing draft or the recovery route")
    let epoch = phone.writingSessionID
    let entry = phone.isolatedCaptures[0]
    let contents = phone.recoveryContents(entry.id, epoch: epoch)
    check(contents?.original == broken.text && contents?.edit == .words("Synthetic latest caption") &&
      contents?.media == [audio], "S-04 readable original, edited words and recording remain separate")
    let other = try WorkspaceIdentity(baseURL: URL(string: owner.origin)!, userID: UUID())
    check(entry.contents(for: other) == nil && phone.recoveryContents(entry.id, epoch: UUID()) == nil,
      "S-04 recovery cannot cross an account or login boundary")
    let url = await phone.recoveryFile(audio, in: entry.id, epoch: epoch)
    check(try Data(contentsOf: url!) == bytes, "S-04 only the verified recording can be exported")
    check(!(await phone.queueMediaCapture(source, owner: owner, mime: audio.mime, id: broken.id,
      createdAt: stamp, timezone: "UTC")), "S-04 a recorder retry cannot create a new intent from the isolated ID")
    await phone.flush()
    let savedIDs = Set(phone.records.map(\.id))
    check(phone.pending.isEmpty && savedIDs.contains(a.recordID) && savedIDs.contains(b.recordID) &&
      !savedIDs.contains(broken.recordID) && phone.hasLocalWork,
      "S-04 both healthy neighbors sync and the damaged original stays local")
    let wasSaved = try cache.load(identity: owner)!
    check(wasSaved.pending.items.isEmpty && wasSaved.pending.isolated == [entry],
      "S-04 acknowledgement checkpoints keep the exact isolated payload once")
    try Data(repeating: 21, count: bytes.count).write(to: url!, options: .atomic)
    check(await phone.recoveryFile(audio, in: entry.id, epoch: epoch) == nil,
      "S-04 equal-length changed bytes never get an export link")
    try bytes.write(to: url!, options: .atomic)
    phone.pause()
    let again = WorkspaceStore(cache: WorkspaceDisk(cache: cache), chatFiles: files)
    again.serverAddress = owner.origin
    try await again.activate(session)
    check(again.isolatedCaptures == [entry] && again.pending.isEmpty && again.hasSyncNoteIssue,
      "S-04 relaunch does not silently retry an unreadable row")
    again.pause()
    // Only a malformed item in a structurally valid list may be isolated.
    // A different owner, damaged envelope or truncated file stays untouched.
    let otherCache = WorkspaceCache(root: root.appendingPathComponent("invalid-envelope"))
    try otherCache.save(CachedWorkspace(identity: owner))
    let otherFile = otherCache.root.appendingPathComponent(owner.storageKey + ".json")
    var missingOwner = rows[1]
    var local = missingOwner["localMedia"] as! [String: Any]
    local["owner"] = ["origin": owner.origin]
    local["recordingID"] = broken.id.uuidString
    missingOwner["localMedia"] = local
    var collision = rows[0]; collision["id"] = broken.id.uuidString
    var damagedOwner = wire
    damagedOwner["pending"] = ["items": [missingOwner, collision, rows[2]]]
    // Pausing a live workspace schedules a final asynchronous checkpoint.
    // Give that writer its own cache, never the file mutated below by the
    // invalid-envelope tests, even while the main actor is suspended.
    let lockedCache = WorkspaceCache(root: root.appendingPathComponent("damaged-ownership"))
    try lockedCache.save(CachedWorkspace(identity: owner))
    let lockedFile = lockedCache.root.appendingPathComponent(owner.storageKey + ".json")
    try JSONSerialization.data(withJSONObject: damagedOwner).write(to: lockedFile, options: .atomic)
    let locked = WorkspaceStore(cache: WorkspaceDisk(cache: lockedCache), chatFiles: files)
    locked.serverAddress = owner.origin
    try await locked.activate(session)
    locked.syncing = true
    check(locked.pending == [b] && locked.isolatedCaptures.count == 2 &&
      locked.isolatedCaptures.first?.contents(for: owner) == nil,
      "S-04 damaged media ownership blocks both the unreadable item and any colliding queue identity")
    check(!(await locked.queueMediaCapture(source, owner: owner, mime: audio.mime, id: broken.id,
      createdAt: stamp, timezone: "UTC")), "S-04 recorder retry is blocked even when no preview may be shown")
    locked.pause()
    var editCases = rows[1]
    let large = String(repeating: "y", count: 1024 * 1024)
    for (word, expected) in [("", IsolatedCapture.Edit.cleared), (large, .words(large)),
      (large + "1", .unreadable)] {
      editCases["textRevisions"] = [["text": "older", "transcriptText": "previous"], ["text": word, "transcriptText": word]]
      var modified = wire
      modified["pending"] = ["items": [editCases]]
      try JSONSerialization.data(withJSONObject: modified).write(to: otherFile, options: .atomic)
      let recovered = try otherCache.load(identity: owner)?.pending.isolated?.first?.contents(for: owner)
      check(recovered?.edit == expected && recovered?.transcriptEdit == expected,
        "S-04 edits through one MiB, intentional clears and unreadable changes never revert to an earlier value")
    }
    editCases["text"] = "é"
    editCases["textRevisions"] = [["text": "e\u{301}"]]
    var unicode = wire
    unicode["pending"] = ["items": [editCases]]
    try JSONSerialization.data(withJSONObject: unicode).write(to: otherFile, options: .atomic)
    let visible = try otherCache.load(identity: owner)?.pending.isolated?.first?.contents(for: owner)
    if case let .words(edit)? = visible?.edit {
      check(edit.utf8.elementsEqual("e\u{301}".utf8), "S-04 a canonically equivalent edit retains its exact bytes")
    } else { check(false, "S-04 never hide an edit with different original bytes") }
    var invalid = wire
    invalid["pending"] = ["items": ["truncated": true]]
    var wrongOwner = wire
    wrongOwner["identity"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(other))
    for payload in [Data(damaged.dropLast(3)), try JSONSerialization.data(withJSONObject: invalid),
      try JSONSerialization.data(withJSONObject: wrongOwner)] {
      try payload.write(to: otherFile, options: .atomic)
      let disk = WorkspaceDisk(cache: otherCache)
      do { _ = try await disk.load(identity: owner); check(false, "S-04 invalid envelope must fail") } catch {}
      do { try await disk.save(state, revision: 1); check(false, "S-04 invalid envelope must stay locked") } catch {}
      check(try Data(contentsOf: otherFile) == payload, "S-04 invalid envelope remains byte-for-byte intact")
    }
  }
  private static func checkPausedRecordings(root: URL, owner: WorkspaceIdentity, session: ServiceSession,
    check: (Bool, String) -> Void) async throws {
    let cache = WorkspaceCache(root: root.appendingPathComponent("old-phone"))
    let files = ChatMediaStore(root: root.appendingPathComponent("old-phone-files"))
    try cache.save(CachedWorkspace(identity: owner))
    @MainActor func open(_ cache: WorkspaceCache, _ files: ChatMediaStore) async throws -> WorkspaceStore {
      let phone = WorkspaceStore(cache: WorkspaceDisk(cache: cache), chatFiles: files)
      phone.serverAddress = owner.origin
      try await phone.activate(session)
      phone.syncing = true
      phone.aiAfterCapture = false
      return phone
    }
    let phone = try await open(cache, files)
    let ids = [UUID(), UUID(), UUID()]
    let sample = root.appendingPathComponent("SYNTHETIC-reused-filename.m4a")
    var originals: [UUID: Data] = [:]
    for (index, id) in ids.enumerated() {
      let bytes = Data(repeating: UInt8(41 + index), count: 12_000 + index)
      originals[id] = bytes
      try bytes.write(to: sample, options: .atomic)
      check(await phone.queueMediaCapture(sample, owner: owner, mime: "audio/mp4", id: id,
        createdAt: "2026-12-26T04:21:0\(index)Z", timezone: "Asia/Shanghai", recordingID: id,
        transcribe: false, duration: Double(445 + index)), "J-10 each original has its own durable receipt")
      guard let capture = phone.pending.first(where: { $0.id == id }) else { throw WorkspaceError.invalidResponse }
      check(await phone.setVoiceHold(true, capture: capture, sessionID: phone.writingSessionID),
        "J-10 pause this original before delivery")
    }
    try FileManager.default.removeItem(at: sample)
    phone.pause()
    let old = try await open(cache, files)
    check(old.hasHeldRecordings && old.heldRecordingItems.map(\.id) == ids.map { $0.uuidString.lowercased() } &&
      old.heldRecordingItems.allSatisfy { $0.group == .held } && old.syncNoteItems.isEmpty &&
      old.hasLocalWork && !old.hasSyncNoteIssue && old.savedPendingCount == 0,
      "J-10 all three local recordings are discoverable without a retry badge or delivery task")
    let empty = WorkspaceCache(root: root.appendingPathComponent("other-phone"))
    try empty.save(CachedWorkspace(identity: owner))
    let other = try await open(empty, ChatMediaStore(root: root.appendingPathComponent("other-phone-files")))
    check(!other.hasHeldRecordings && other.heldRecordingItems.isEmpty,
      "J-10 a second installation of the same account cannot claim the unsent notes")
    for id in ids {
      let url = try await old.pendingAudioURL(id)
      check(try Data(contentsOf: url) == originals[id], "M-10 reusing a file name cannot replace a paused original")
      let absent = try? await other.pendingAudioURL(id)
      check(absent == nil, "J-10 a second phone cannot export the first installation's file")
    }
    let first = old.pending[0]
    check(await old.setVoiceHold(false, capture: first, sessionID: old.writingSessionID),
      "J-10 explicit resume can select one of the recordings")
    check(old.heldRecordingItems.count == 2 && old.syncNoteItems.map(\.id) == [first.recordID] && old.savedPendingCount == 1,
      "J-10 resuming one file does not enroll the other two")
    old.pause(); other.pause()
  }

  private static func checkWritingLimits(root: URL, owner: WorkspaceIdentity, session: ServiceSession,
    check: (Bool, String) -> Void) async throws {
    let cache = WorkspaceCache(root: root.appendingPathComponent("long-form-notes"))
    try cache.save(CachedWorkspace(identity: owner))
    @MainActor func open() async throws -> WorkspaceStore {
      let phone = WorkspaceStore(cache: WorkspaceDisk(cache: cache))
      phone.serverAddress = owner.origin
      try await phone.activate(session)
      phone.syncing = true
      phone.aiAfterCapture = false
      return phone
    }
    let first = try await open()
    let raw = "  1. 中文  \r\n\r\n2. https://example.invalid/a#b \n👨‍👩‍👧‍👦 e\u{301}　繁體字  \n\n"
    let rest = OriginalText.maximumBytes - raw.utf8.count
    let legal = raw + String(repeating: "文", count: rest / 3) + String(repeating: " ", count: rest % 3)
    let over = legal + "文"
    first.recordDraft = over
    check(await first.saveWritingDraft(), "I-09 the entire over-limit draft can be checkpointed")
    check(!(await first.saveRecord()) && first.pending.isEmpty && first.recordDraft.utf8.elementsEqual(over.utf8),
      "I-09 oversize text stays editable without sending a partial note")
    first.pause()
    let second = try await open()
    check(second.recordDraft.utf8.elementsEqual(over.utf8),
      "I-04 paragraphs, decomposed accents, spaces and the excess character survive a cold open")
    let escaped = String(repeating: "\u{1}", count: 699_040)
    second.recordDraft = escaped
    check(!(await second.saveRecord()) && second.pending.isEmpty && second.recordDraft == escaped,
      "I-09 account for capture metadata before queuing an escape-heavy JSON request")
    second.recordDraft = legal
    check(await second.saveRecord(), "I-09 removing one CJK character reaches exactly one MiB and can save")
    guard let created = second.pending.first else { check(false, "I-09 missing saved record"); return }
    let item = RecordCardItem(created.localRecord)
    let target = second.recordForEditing(item.record)
    check(item.preview.hasOmittedText && target.text.utf8.elementsEqual(legal.utf8),
      "I-12 editing a collapsed card opens the original bytes rather than its shortened preview")
    let replacement = "第一段\n\n" + String(repeating: "甲", count: 5_000) + raw + String(repeating: "乙", count: 5_000)
    check(await second.edit(record: target, text: replacement), "I-06 a revision can replace the middle of a long note")
    let tags = (1...201).map { "#topic\($0)" }
    second.recordDraft = tags.joined(separator: " ")
    check(!(await second.saveRecord()) && second.recordDraft == tags.joined(separator: " ") && second.pending.count == 1,
      "I-10 201 distinct tags do not consume a new draft")
    let permitted = (Array(tags.prefix(200)) + [tags[0]]).joined(separator: " ")
    second.recordDraft = permitted
    check(await second.saveRecord(), "I-10 the 200th tag and a duplicate are legal after correction")
    let plain = String(repeating: "z", count: OriginalText.maximumBytes)
    second.recordDraft = plain + "a"
    check(!(await second.saveRecord()), "I-09 a single byte above the service limit cannot be submitted")
    second.recordDraft = plain
    check(await second.saveRecord(), "I-09 ASCII and Chinese have the same inclusive byte limit")
    second.pause()
    let restored = try await open()
    check(restored.localNoteCaptures.contains { $0.recordID == created.recordID &&
      $0.localRecord.text.utf8.elementsEqual(replacement.utf8) },
      "I-06 a cold read recovers the exact interleaved CJK and emoji revision")
    check(restored.pending.count == 3 && restored.pending.contains { $0.text == permitted } &&
      restored.pending.contains { $0.text == plain } && restored.recordDraft.isEmpty,
      "I-09 only the three accepted records survive as pending notes")
    restored.pause()
  }

  private static func checkLongQueue(root: URL, owner: WorkspaceIdentity, session: ServiceSession,
    check: (Bool, String) -> Void) async throws {
    let cache = WorkspaceCache(root: root.appendingPathComponent("long-queue"))
    let files = ChatMediaStore(root: root.appendingPathComponent("long-queue-files"))
    let clock = ContinuousClock()
    var initial = CachedWorkspace(identity: owner)
    var recordings = [ChatMediaDraft]()
    let stamp = "2026-12-26T11:00:00Z"
    for index in 0..<200 {
      let text = "Synthetic note \(index) · 离线长队列\n\nA walk along the river."
      initial.pending.enqueue(QueuedCapture(text: text, createdAt: stamp, kind: "text", askFeedback: false))
      guard index.isMultiple(of: 10) else { continue }
      let url = root.appendingPathComponent("synthetic-many-\(index).m4a")
      try Data(repeating: UInt8(index), count: 4096).write(to: url)
      var media = try await files.stage(url, owner: owner, mime: "audio/mp4", createdAt: stamp, timezone: "UTC")
      try FileManager.default.removeItem(at: url)
      let id = UUID()
      media.recordingID = id; media.transcribeOnSend = false
      recordings.append(media)
      initial.pending.enqueue(QueuedCapture(id: id, text: "", createdAt: stamp, kind: "audio",
        localMedia: media, askFeedback: false))
    }
    try cache.save(initial)
    var expected = initial.pending.items.map(\.id)
    for pass in 1...3 {
      let start = clock.now
      let phone = WorkspaceStore(cache: WorkspaceDisk(cache: cache), chatFiles: files)
      phone.serverAddress = owner.origin
      try await phone.activate(session)
      phone.syncing = true; phone.aiAfterCapture = false
      let captures = phone.localNoteCaptures + phone.pending.filter(\.hasPendingVoicePlayer)
      let cards = captures.map { RecordCardItem($0.localRecord) }
      let rows = phone.recordFeed.rows(including: cards, replacingWithLocal: Set(captures.map(\.recordID)))
      let opened = start.duration(to: clock.now)
      check(rows.count == 219 + pass && Set(rows.map(\.id)) == Set(expected.map { $0.uuidString.lowercased() }) &&
        phone.pending.map(\.id) == expected && phone.pending.compactMap(\.localMedia) == recordings,
        "S-10 launch \(pass) keeps every record and audio identity once, including prior new notes")
      let writing = clock.now
      let words = "Synthetic offline save after opening \(pass)"
      phone.recordDraft = words
      check(await phone.saveRecord(), "S-10 launch \(pass) accepts a fresh note before any reconnect")
      let saved = writing.duration(to: clock.now)
      let last = phone.pending.last!
      expected.append(last.id)
      let readBack = try cache.load(identity: owner)!
      check(last.text == words && readBack.pending.items.map(\.id) == expected &&
        readBack.writingDraft == nil && readBack.pending.isolated == nil,
        "S-10 launch \(pass) commits exactly one new note and consumes only its own draft")
      print("S-10 launch \(pass): rows=\(rows.count), open through feed=\(opened), save=\(saved)")
      phone.pause()
    }
    for (index, audio) in recordings.enumerated() {
      check(try await files.bytes(audio, owner: owner) == Data(repeating: UInt8(index * 10), count: 4096),
        "S-10 audio \(index) still has its original local bytes after three launches")
    }
  }

  static func main() async throws {
    var checks = 0, failures = 0
    var lastCheck = "fixture startup", finished = false
    defer {
      if !finished {
        FileHandle.standardError.write(Data("Offline suite stopped after \(checks) checks. Last case: \(lastCheck)\n".utf8))
      }
    }
    func check(_ condition: Bool, _ title: String) {
      checks += 1
      lastCheck = title
      if !condition {
        failures += 1
        FileHandle.standardError.write(Data("FAIL \(title)\n".utf8))
      }
      else if title.hasPrefix("OFFLINE-") { print("PASS " + title) }
    }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("tormie-offline-" + UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let origin = URL(string: CommandLine.arguments[1])!
    let user = ServiceUser(id: UUID(), email: "synthetic-offline@example.test")
    let owner = try WorkspaceIdentity(baseURL: origin, userID: user.id)
    func makeStore(_ name: String, disk: WorkspaceDisk? = nil, files: ChatMediaStore? = nil) -> WorkspaceStore {
      let result = WorkspaceStore(cache: disk ?? WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent(name))), chatFiles: files)
      result.serverAddress = origin.absoluteString
      result.session = ServiceSession(user: user, accessToken: "synthetic-offline")
      grantSyntheticProcessing(result)
      result.state = CachedWorkspace(identity: owner)
      result.aiAfterCapture = false
      return result
    }
    do {
      let preview = makeStore("voice-call-discovery")
      preview.session = ServiceSession(user: user, accessToken: "synthetic-preview")
      await preview.discoverConfiguration()
      check(!preview.hasCallModels && preview.voiceCallConversation == nil, "Public discovery cannot enable a provider")
      await preview.refreshCallAvailability()
      check(preview.showsCallEntry && preview.voiceCallConversation == "synthetic-preview-primary",
        "A signed-in call resolves its primary ID before message history arrives")
      check(preview.state?.primaryConversationID == nil && preview.messages.isEmpty,
        "A call lookup never populates the chat cache")
      preview.session = ServiceSession(user: user, accessToken: "synthetic-offline")
      await preview.refreshCallAvailability()
      check(!preview.hasCallModels && preview.voiceCallConversation == nil,
        "A refreshed account without permission cannot reuse the previous provider")
      preview.config?.capabilities.liveSeeduplex = true
      check(preview.voiceCallConversation == nil, "Revocation clears the provisional ID")
      preview.state?.primaryConversationID = "synthetic-first-sync"
      check(preview.voiceCallConversation == "synthetic-first-sync", "First sync publishes an empty primary conversation")
      preview.state = nil
      check(preview.voiceCallConversation == nil, "Retiring the owner removes the call target")
    }
    do {
      let marker = "SYNTHETIC_PRIVATE_中文"
      let files = ChatMediaStore(root: root.appendingPathComponent("private-report-files"))
      let workspace = makeStore("private-report", files: files)
      let audio = root.appendingPathComponent(marker + ".m4a")
      try Data(marker.utf8).write(to: audio)
      let captured = "2022-03-04T01:02:03Z"
      let media = try await files.stage(audio, owner: owner, mime: "audio/mp4", createdAt: captured, timezone: "UTC")
      let held = QueuedCapture(text: marker, createdAt: captured, kind: "audio", localMedia: media,
        frozenBody: Data(marker.utf8), syncBlocked: true)
      let text = QueuedCapture(text: marker + " #private", createdAt: captured)
      workspace.state?.pending = CaptureOutbox(items: [held, text])
      workspace.error = marker + " https://synthetic.invalid/private"
      let epoch = workspace.writingSessionID
      let now = Date(timeIntervalSince1970: 1_700_000_000)
      guard let report = workspace.privateSyncReport(epoch: epoch, now: now),
        let another = workspace.privateSyncReport(epoch: epoch, now: now) else { throw WorkspaceError.invalidResponse }
      let allowed = ["Tormie Sync 1", "report " + report.id.uuidString.lowercased(),
        "generated 2023-11-14T22:13:20Z", "path.unknown 1", "delivery.waiting 1", "delivery.blocked 1"]
      check(report.text.components(separatedBy: "\n") == allowed,
        "Q-08 only allowlisted status counts, a new ID and report time are shared")
      workspace.networkPathChanged(available: false, epoch: epoch)
      let offline = workspace.privateSyncReport(epoch: epoch, now: now)
      check(report.id != another.id && report.text.components(separatedBy: "\n") == allowed &&
        offline?.counts[.pathOffline] == 1 && report.counts[.pathOffline] == nil,
        "Q-08 one preview is stable, reopening makes an unrelated ticket")
      let forbidden = [marker, captured, media.filename, user.id.uuidString, origin.absoluteString,
        held.id.uuidString, text.id.uuidString, "synthetic-offline", "synthetic.invalid", "private"]
      check(!forbidden.contains(where: { report.text.localizedCaseInsensitiveContains($0) }),
        "Q-08 no recording name, service address, original, error message, credentials or workspace identifiers")
      check(workspace.privateSyncReport(epoch: UUID()) == nil && workspace.pending.count == 2,
        "Q-08 a stale session cannot export or mutate local work")
      workspace.pause()
    }
    func control(_ path: String) async throws -> [String: Any] {
      let data = try await URLSession.shared.data(from: origin.appendingPathComponent("qa/" + path)).0
      return try JSONSerialization.jsonObject(with: data) as! [String: Any]
    }
    func eventually(_ test: () async throws -> Bool) async throws -> Bool {
      for _ in 0..<250 {
        if try await test() { return true }
        try await Task.sleep(for: .milliseconds(20))
      }
      return false
    }
    let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("nonblocking")))
    let store = makeStore("nonblocking", disk: disk)
    store.recordDraft = "Synthetic held original"
    var localReturned = false
    let save = Task { let saved = await store.saveRecord(); localReturned = saved }
    check(try await eventually { (try await control("status")["attempts"] as? [String])?.contains("Synthetic held original") == true }, "Held network request started")
    // The service still holds its acknowledgement. A device receipt must already
    // have returned, without using latency thresholds as a performance claim.
    for _ in 0..<10 { await Task.yield() }
    check(localReturned, "Text capture returns while its network acknowledgement is held")
    check(try await disk.load(identity: owner)?.pending.items.first?.text == "Synthetic held original", "Original is durable before network acknowledgement")
    store.recordDraft = "Synthetic second note during upload"
    check(await store.saveRecord(), "A second note saves while the first upload is held")
    check(try await disk.load(identity: owner)?.pending.items.map(\.text) ==
      ["Synthetic held original", "Synthetic second note during upload"], "Both originals are durable while the first upload is held")
    check(store.recordDraft.isEmpty, "The second local receipt releases the writing draft")
    _ = try await control("release"); await save.value
    check(try await eventually { !store.syncing && store.pending.isEmpty && store.records.contains { $0.text == "Synthetic second note during upload" } },
      "Both queued notes drain once the connection responds")

    let editCache = WorkspaceCache(root: root.appendingPathComponent("offline-edit"))
    let editing = makeStore("offline-edit", disk: WorkspaceDisk(cache: editCache))
    editing.recordDraft = "Synthetic offline edit original"
    check(await editing.saveRecord(), "PRODUCT-01 original saves while record delivery is unavailable")
    let editID = editing.pending[0].id
    let original = editing.pending[0].localRecord
    let firstQuote = editing.localQuote(for: editing.pending[0])
    if let firstQuote {
      editing.selectLocalQuote(firstQuote, epoch: UUID())
      check(editing.references.isEmpty, "G-01 an old menu cannot quote into the current login")
      editing.selectLocalQuote(firstQuote, epoch: editing.connectionOwnerEpoch)
      check(editing.references == [firstQuote] && editing.pendingMessages.isEmpty && editing.messages.isEmpty,
        "G-01 choosing a local note creates context without admitting any question")
      let candidate = try? editing.client?.messageBody(text: "Synthetic", sources: [firstQuote], requestAI: true, id: UUID())
      check(candidate == nil, "G-01 the service encoder refuses an unresolved local reference")
    } else { check(false, "G-01 a new text capture can be selected offline") }
    check(try await eventually {
      (try await control("status")["attempts"] as? [String])?.contains(original.text) == true && !editing.syncing
    }, "PRODUCT-01 records a transport failure against the original frozen request")
    check(!(await editing.edit(record: original, text: String(repeating: "过", count: 350_000))),
      "PRODUCT-01 rejects an offline edit that the service can never accept")
    check(!(await editing.edit(record: original, text: String(repeating: "\u{0001}", count: 720_000))),
      "PRODUCT-01 rejects an encoded edit that exceeds the request limit")
    let excessiveTags = (1...201).map { "#EvalTag\($0)" }.joined(separator: " ")
    check(!(await editing.edit(record: original, text: excessiveTags)), "PRODUCT-01 rejects more than 200 tags offline")
    check(await editing.edit(record: original, text: "Synthetic offline edit first revision"),
      "PRODUCT-01 edits the locally saved record without a successful network request")
    if let firstEdit = editing.pending.first?.localRecord {
      check(firstEdit.text == "Synthetic offline edit first revision", "PRODUCT-01 shows edited words on the local card")
      check(await editing.edit(record: firstEdit, text: "Synthetic offline edit final revision"),
        "PRODUCT-01 accepts a second durable local revision")
      check(!(await editing.edit(record: original, text: "Stale offline editor")),
        "PRODUCT-01 a stale local editor cannot overwrite a newer revision")
    }
    editing.pause()
    await Task.yield()
    check(try await eventually { !editing.syncing }, "PRODUCT-01 the closed client has no outstanding network work")
    editing.session = nil
    let reopenedEditing = makeStore("offline-edit", disk: WorkspaceDisk(cache: editCache))
    reopenedEditing.state = try await WorkspaceDisk(cache: editCache).load(identity: owner)
    check(reopenedEditing.pending.first?.localRecord.text == "Synthetic offline edit final revision",
      "PRODUCT-01 a freshly loaded workspace shows the last locally saved edit")
    _ = try await control("release-offline-edit")
    await reopenedEditing.flush()
    check(!reopenedEditing.pending.isEmpty, "PRODUCT-01 a lost edit acknowledgement keeps the delivery queued")
    await reopenedEditing.flush()
    check(reopenedEditing.pending.isEmpty, "PRODUCT-01 reconnecting drains the locally edited capture")
    if let firstQuote {
      let exact = reopenedEditing.confirmedReference(firstQuote)
      check(exact?.version == 1 && exact?.quote == original.text && reopenedEditing.messages.isEmpty &&
        reopenedEditing.pendingMessages.isEmpty, "G-01 reconnecting resolves a quote without sending it")
      var wrongBytes = firstQuote
      wrongBytes.quote += " "
      var wrongSave = firstQuote
      wrongSave.localOperation = UUID()
      check(reopenedEditing.confirmedReference(wrongBytes) == nil && reopenedEditing.confirmedReference(wrongSave) == nil,
        "G-02 matching just a record ID does not authorize a different save or excerpt")
    }
    let revisions = try? await reopenedEditing.client?.record(editID.uuidString.lowercased())
    check(revisions?.record.version == 3 && revisions?.record.text == "Synthetic offline edit final revision"
      && revisions?.versions?.map(\.text) == [original.text, "Synthetic offline edit first revision", "Synthetic offline edit final revision"],
      "PRODUCT-01 an independent record read sees one ID with the original and both revisions")
    if let firstQuote {
      _ = try await control("withdraw-record/" + firstQuote.recordID)
      _ = try? await reopenedEditing.readRecordForDisplay(firstQuote.recordID, epoch: reopenedEditing.connectionOwnerEpoch)
      check(!reopenedEditing.canQueueQuote(firstQuote), "G-02 withdrawal hides the local quote")
      let cold = makeStore("offline-edit", disk: WorkspaceDisk(cache: editCache))
      cold.state = try await WorkspaceDisk(cache: editCache).load(identity: owner)
      check(cold.confirmedReference(firstQuote) == nil && !cold.canQueueQuote(firstQuote),
        "G-02 withdrawal removes prior receipts even after the view tombstone is gone")
      _ = try await control("restore-record/" + firstQuote.recordID)
      cold.pause()
    }
    reopenedEditing.pause()

    let synced = makeStore("synced-offline-edit")
    synced.recordDraft = "Synthetic synced original"
    check(await synced.saveRecord(), "PRODUCT-01 saves an original before the synced offline edits")
    check(try await eventually { synced.pending.isEmpty && synced.records.contains { $0.text == "Synthetic synced original" } },
      "PRODUCT-01 the original syncs before the connection drops")
    if let syncedBase = synced.records.first(where: { $0.text == "Synthetic synced original" }) {
      let syncedID = syncedBase.id
      _ = try await control("synced-offline-on")
      check(await synced.edit(record: syncedBase, text: "Synthetic synced offline edit one"),
        "PRODUCT-01 an unreachable network keeps a synced note edit on this device")
      let firstLocal = synced.pending.first { $0.id.uuidString.lowercased() == syncedID }?.localRecord
      check(firstLocal?.text == "Synthetic synced offline edit one"
        && synced.localNoteCaptures.contains { $0.localRecord.text == "Synthetic synced offline edit one" },
        "PRODUCT-01 the pending synced edit shows its new words locally")
      if let firstLocal {
        if let capture = synced.pending.first(where: { $0.recordID == syncedID }),
          let local = synced.localQuote(for: capture) {
          synced.selectLocalQuote(local, epoch: synced.connectionOwnerEpoch)
          synced.messageDraft = "Synthetic question pinned to revision B"
          await synced.sendMessage(deliveryInBackground: true)
          check(synced.pendingMessages.first?.sources.first == local && synced.pendingMessages.first?.wireBody == nil,
            "G-02 explicitly sending offline keeps the dependency without freezing a stale service request")
        } else { check(false, "G-02 editing a synced text note can pin the local version") }
        check(await synced.edit(record: firstLocal, text: "Synthetic synced offline edit two"),
          "PRODUCT-01 a second offline edit of the synced note saves locally")
        check(synced.pending.first { $0.id.uuidString.lowercased() == syncedID }?.localRecord.text == "Synthetic synced offline edit two",
          "PRODUCT-01 the local note shows the second offline revision")
        check(synced.records.first { $0.id == syncedID }?.version == syncedBase.version,
          "PRODUCT-01 the saved server version stays unchanged while offline")
      }
      check(try await control("pinned-versions")["versions"] as? [Int] == [],
        "G-02 the question did not reach the service against the old version")
      _ = try await control("synced-offline-off")
      synced.syncing = false
      await synced.flush()
      check(try await eventually { synced.pending.isEmpty }, "PRODUCT-01 reconnecting drains both synced-note revisions")
      check(try await eventually { synced.pendingMessages.isEmpty && synced.messages.contains {
        $0.text == "Synthetic question pinned to revision B" && $0.sources?.first?.version == 2 &&
          $0.sources?.first?.quote == "Synthetic synced offline edit one"
      } }, "G-02 a subsequent edit cannot retarget the question to C")
      check(try await control("pinned-versions")["versions"] as? [Int] == [2],
        "G-02 service readback sees one question on B, never A or C")
      let syncedRead = try await synced.client!.record(syncedID)
      check(syncedRead.record.version == 3 && syncedRead.record.text == "Synthetic synced offline edit two"
        && syncedRead.versions?.map(\.text) == [syncedBase.text, "Synthetic synced offline edit one", "Synthetic synced offline edit two"],
        "PRODUCT-01 both offline edits become ordered versions on the original note")
      check(synced.localNoteCaptures.isEmpty, "PRODUCT-01 the local overlay clears after sync")
    } else {
      check(false, "PRODUCT-01 the synced original is available for offline editing")
    }
    synced.pause()

    let lagCache = WorkspaceCache(root: root.appendingPathComponent("edit-ack-lag"))
    let lag = makeStore("edit-ack-lag", disk: WorkspaceDisk(cache: lagCache))
    lag.recordDraft = "Synthetic synced A"
    check(await lag.saveRecord(), "E-03 an acknowledged note is available before the service stalls")
    check(try await eventually { !lag.syncing && lag.pending.isEmpty && !lag.records.isEmpty },
      "E-03 the original is acknowledged")
    let confirmedA = lag.records[0]
    let requestB = UUID(), requestC = UUID()
    let start = ContinuousClock.now
    var savedAfter: Duration?
    let firstSave = Task { @MainActor in
      let accepted = await lag.edit(record: confirmedA, text: "Synthetic committed edit B", requestID: requestB)
      savedAfter = start.duration(to: .now)
      return accepted
    }
    check(try await eventually { try await control("synced-patch")["applied"] as? Bool == true },
      "E-03 the server committed B but has not responded")
    let journalB = try await WorkspaceDisk(cache: lagCache).load(identity: owner)
    check(savedAfter.map { $0 < .seconds(1) } == true && journalB?.pending.items.first?.textRevisions?.first?.id == requestB,
      "OFFLINE-E03 B returns from durable local storage before the held network response")
    if let editableB = lag.pending.first?.localRecord {
      check(lag.recordForEditing(confirmedA).text == editableB.text,
        "E-05 opening the outdated detail again starts with the local edit")
      check(await lag.edit(record: confirmedA, text: "Synthetic committed edit B", requestID: requestB),
        "E-10 a duplicate tap with the same receipt is already satisfied locally")
      check(await lag.edit(record: editableB, text: "Synthetic subsequent C", requestID: requestC),
        "E-03 the second edit can save while B is still in flight")
      check(!(await lag.edit(record: confirmedA, text: "Synthetic stale overwrite")),
        "E-05 an editor opened on the old server version cannot replace C")
    } else {
      check(false, "E-03 the saved local revision can be reopened immediately")
    }
    let journalC = try await WorkspaceDisk(cache: lagCache).load(identity: owner)
    check(journalC?.pending.items.first?.textRevisions?.map(\.id) == [requestB, requestC],
      "E-04 two distinct receipts are durable before the server releases B")
    _ = try await control("synced-patch-release")
    check(await firstSave.value, "E-04 the first local save succeeded despite a lost response")
    check(try await eventually { !lag.syncing }, "E-04 the original pass ended")
    lag.pause(); lag.session = nil
    let resumeEdits = makeStore("edit-ack-lag", disk: WorkspaceDisk(cache: lagCache))
    resumeEdits.state = try await WorkspaceDisk(cache: lagCache).load(identity: owner)
    await resumeEdits.flush()
    let receiptKeys = try await control("synced-patch")["keys"] as? [String] ?? []
    let remoteEdits = try await resumeEdits.client!.record(confirmedA.id)
    check(receiptKeys.count >= 2 && Set(receiptKeys) == [requestB.uuidString.lowercased()],
      "OFFLINE-E04 a lost edit acknowledgement is retried with the first request identity")
    check(resumeEdits.pending.isEmpty && remoteEdits.versions?.map(\.text)
      == [confirmedA.text, "Synthetic committed edit B", "Synthetic subsequent C"],
      "OFFLINE-E04 replay after relaunch creates exactly A, B, C without a spurious conflict")
    resumeEdits.pause()

    @MainActor func checkVoiceEdit(_ name: String) async throws {
      let separate = name != "qa-voice-body"
      let cache = WorkspaceCache(root: root.appendingPathComponent(name))
      let voiceNote = makeStore(name, disk: WorkspaceDisk(cache: cache))
      let seeded: RecordResponse = try await voiceNote.client!.request(name)
      let a = seeded.record
      if name == "qa-voice-multiple" {
        let ids = (a.assets ?? []).map(\.id)
        var peer = a
        peer.version += 1; peer.text = "Synthetic peer caption"
        check(ids.count == 2 && a.transcriptSourceIDs == ids && peer.canRebaseCorrection(from: a),
          "M-02 a peer caption preserves the ordered recording sources")
        peer.meta?.transcript?.originalAssetIDs = Array(ids.reversed())
        check(!peer.canRebaseCorrection(from: a), "C-06 reordered recordings require a fresh correction")
        peer.meta?.transcript?.originalAssetIDs = ids
        peer.assets = Array((a.assets ?? []).prefix(1))
        check(!peer.canRebaseCorrection(from: a), "C-06 a missing recording cannot accept the old correction")
      }
      let b = "Synthetic voice B"
      let c = "Synthetic voice C"
      let d = "Synthetic handwritten D"
      _ = try await control("synced-offline-on")
      let correctionID = UUID(), words = UUID(), nextID = UUID()
      let captionSlot = RecordEditDraft.Slot(owner: owner, recordID: a.id, field: .body)
      let transcriptSlot = RecordEditDraft.Slot(owner: owner, recordID: a.id, field: .transcript)
      if separate {
        let caption = UUID()
        let session = voiceNote.writingSessionID
        _ = try await voiceNote.openEditorDraft(in: captionSlot, editor: caption, sessionID: session)
        _ = try await voiceNote.openEditorDraft(in: transcriptSlot, editor: words, sessionID: session)
        let writing = voiceNote.checkpointEditorDraft(.init(slot: captionSlot, base: a,
          text: "Synthetic unopened caption", operation: UUID()), in: captionSlot, editor: caption,
          sessionID: session, immediate: true)
        let correcting = voiceNote.checkpointEditorDraft(.init(slot: transcriptSlot, base: a, text: b, operation: correctionID),
          in: transcriptSlot, editor: words, sessionID: session, immediate: true)
        check(await writing?.value == true, "Q-05 preserve the handwritten caption checkpoint")
        check(await correcting?.value == true, "Q-05 preserve the separate correction checkpoint")
        let copy = WorkspaceDisk(cache: cache)
        let captionText = try await copy.editorDraft(captionSlot)?.text
        let transcriptText = try await copy.editorDraft(transcriptSlot)?.text
        check(captionText == "Synthetic unopened caption" && transcriptText == b && voiceNote.pending.isEmpty,
          "M-02 the caption and transcript can both be in progress without a submission")
      }
      let savedB = separate
        ? await voiceNote.editTranscript(record: a, text: b, requestID: correctionID)
        : await voiceNote.edit(record: a, text: b)
      check(savedB, "M-01 M-02 a voice correction saves locally without a reply (\(name))")
      if let localB = voiceNote.localNoteCaptures.first?.localRecord {
        check(localB.id == a.id && localB.assets == a.assets && localB.meta?.audioDurationSeconds == 445,
          "M-01 keep the attached audio identity and duration (\(name))")
        check(localB.meta?.transcript?.edited == true && localB.meta?.transcript?.text == b &&
          localB.text == (separate ? a.text : b) && localB.bodyIsDerivedTranscript != separate,
          "M-02 project the edited words onto their own layer only (\(name))")
        if separate {
          // Leave B's file in place as if retirement failed after the
          // outbox was committed. The same editor keeps accepting input.
          let persisted = WorkspaceDisk(cache: cache)
          let accepted = try await persisted.load(identity: owner)
          let typing = voiceNote.checkpointEditorDraft(.init(slot: transcriptSlot, base: localB, text: c,
            operation: nextID), in: transcriptSlot, editor: words, sessionID: voiceNote.writingSessionID, immediate: true)
          check(await typing?.value == true, "E-08 a new correction can be saved after failed retirement")
          let reopened = makeStore(name, disk: WorkspaceDisk(cache: cache))
          reopened.state = accepted
          let recovered = try await reopened.openEditorDraft(in: transcriptSlot, editor: UUID(),
            sessionID: reopened.writingSessionID)
          check(recovered?.text == c && recovered?.operation == nextID,
            "E-08 the previous receipt cannot consume newer words typed before closing")
        }
        let savedC = separate
          ? await voiceNote.editTranscript(record: localB, text: c, requestID: nextID)
          : await voiceNote.edit(record: localB, text: c)
        check(savedC, "M-01 M-02 a second correction queues on the first (\(name))")
        if separate, let current = voiceNote.localNoteCaptures.first?.localRecord {
          check(voiceNote.finishAcceptedEditor(in: transcriptSlot, editor: words, sessionID: voiceNote.writingSessionID,
            operation: nextID), "E-08 the visible editor closes on receipt, before cleanup finishes")
          check(voiceNote.checkpointEditorDraft(nil, in: transcriptSlot, editor: words,
            sessionID: voiceNote.writingSessionID) == nil, "E-08 the old basis cannot accept callbacks after saving")
          check(!(await voiceNote.editTranscript(record: localB, text: "Stale correction")),
            "M-02 a stale transcript editor cannot replace C even if the caption still matches")
          check(await voiceNote.edit(record: current, text: d), "T-09 writing a caption preserves pending corrected words")
        }
      } else { check(false, "M-01 M-02 edited voice remains a single editable note in the feed (\(name))") }
      check(try await eventually { !voiceNote.syncing }, "M-01 save attempts finish offline")
      voiceNote.pause(); voiceNote.session = nil
      let restored = makeStore(name, disk: WorkspaceDisk(cache: cache))
      restored.state = try await WorkspaceDisk(cache: cache).load(identity: owner)
      let local = restored.localNoteCaptures.first?.localRecord
      if separate {
        let sources = restored.localNoteCaptures.first?.textRevisions?.filter { $0.transcriptText != nil }
          .map(\.transcriptSourceIDs)
        check(sources == [a.transcriptSourceIDs, a.transcriptSourceIDs],
          "M-02 keep the exact sources of both corrections through restart")
      }
      check(local?.meta?.transcript?.text == c && local?.text == (separate ? d : c)
        && local?.assets == a.assets, "M-02 reloading keeps caption, words and audio together (\(name))")
      _ = try await control("synced-offline-off")
      await restored.flush()
      let remote = try await restored.client!.record(a.id)
      let history = remote.versions ?? []
      if separate {
        let caption = try await restored.openEditorDraft(in: captionSlot, editor: UUID(), sessionID: restored.writingSessionID)
        let correction = try await restored.openEditorDraft(in: transcriptSlot, editor: UUID(), sessionID: restored.writingSessionID)
        check(caption?.text == "Synthetic unopened caption" && caption?.sameBasis(as: remote.record) == false &&
          correction == nil, "M-02 delivering the correction retires only its own checkpoint")
      }
      check(restored.pending.isEmpty && remote.record.id == a.id && remote.record.assets == a.assets &&
        history.map(\.text) == (separate ? [a.text, a.text, a.text, d] : [a.text, b, c]) &&
        history.compactMap { $0.meta?.transcript?.text } == (separate ? ["Synthetic voice A", b, c, c] : [a.text, b, c]),
        "M-01 M-02 replay the right layer on each version of the same audio (\(name))")
      restored.pause()
    }
    for name in ["qa-voice-body", "qa-voice-attached", "qa-voice-multiple"] { try await checkVoiceEdit(name) }

    @MainActor func checkLegacyCorrectionReplay() async throws {
      let name = "legacy-correction-queue"
      let cache = WorkspaceCache(root: root.appendingPathComponent(name))
      let phone = makeStore(name, disk: WorkspaceDisk(cache: cache))
      let client = phone.client!
      var old = CachedWorkspace(identity: owner)
      for index in 0..<5 {
        let source: RecordResponse = try await client.request(index == 0 ? "qa-voice-multiple" : "qa-voice-same-provider")
        var a = source.record
        if index >= 3 { _ = try await client.edit(a, text: "Synthetic remote caption") }
        a.meta?.transcript?.originalAssetIDs = nil
        if index == 0 { a.assets = Array((a.assets ?? []).reversed()) }
        // Both the confirmed original and the revisions predate the
        // ordered source field. B's receipt will contain the full list.
        let b = QueuedCaptureRevision(id: UUID(), text: a.text, transcriptText: "Synthetic correction B")
        let c = QueuedCaptureRevision(id: UUID(), text: a.text, transcriptText: "Synthetic correction C")
        let edits = index == 2 ? [QueuedCaptureRevision(id: UUID(), text: "Synthetic later caption")] : [b, c]
        old.pending.enqueue(QueuedCapture(text: a.text, createdAt: a.capturedAt, kind: a.kind,
          syncBlocked: index == 4 ? true : nil, route: .records, textRevisions: edits,
          conflictedTextRevision: index == 4 ? b.id : nil, acknowledgedOriginal: a))
      }
      try cache.save(old)
      phone.state = try await WorkspaceDisk(cache: cache).load(identity: owner)
      await phone.flush()
      let received = try await client.record(old.pending.items[1].recordID).record
      let later = try await client.record(old.pending.items[2].recordID).record
      check(received.version == 3 && received.editableTranscript == "Synthetic correction C" &&
        received.transcriptSourceIDs.count == 2, "M-02 both legacy corrections replay in order on the same audio")
      check(phone.pending.count == 3 && phone.pending.first?.syncBlocked == true &&
        phone.pending.first?.conflictedTextRevision != nil && later.text == "Synthetic later caption",
        "U-06 a source mismatch is isolated and the next queued note can sync")
      phone.pause()
      let resumed = makeStore(name, disk: WorkspaceDisk(cache: cache))
      resumed.state = try await WorkspaceDisk(cache: cache).load(identity: owner)
      let current = try await client.record(old.pending.items[3].recordID).record
      if let conflict = resumed.pending.first(where: { $0.recordID == current.id }) {
        check(conflict.textRevisions?.allSatisfy { $0.transcriptSourceIDs == current.transcriptSourceIDs } == true,
          "C-06 a caption conflict retains both historical audio sources on disk")
        check(await resumed.rebasePendingText(conflict.localRecord, after: current, text: conflict.localRecord.text,
          sessionID: resumed.writingSessionID), "C-06 explicitly compare the two corrections against the peer caption")
        check(try await eventually { !resumed.syncing && resumed.pending.count == 2 }, "C-06 replay both confirmed corrections")
        let remote = try await client.record(current.id).record
        check(remote.version == 4 && remote.text == current.text && remote.editableTranscript == "Synthetic correction C",
          "C-06 preserve the peer caption and both revisions through comparison")
      } else { check(false, "C-06 a changed remote version must require confirmation") }
      let prior = try await client.record(old.pending.items[4].recordID).record
      if let blocked = resumed.pending.first(where: { $0.recordID == prior.id }) {
        check(blocked.textRevisions?.first?.transcriptSourceIDs.isEmpty == true,
          "C-06 launching the app leaves previously blocked edits untouched")
        check(await resumed.rebasePendingText(blocked.localRecord, after: prior, text: blocked.localRecord.text,
          sessionID: resumed.writingSessionID), "C-06 explicit comparison can recover pre-upgrade conflicts")
        check(try await eventually { !resumed.syncing && resumed.pending.count == 1 }, "C-06 replay the older conflict")
        let final = try await client.record(prior.id).record
        check(final.version == 4 && final.text == prior.text && final.editableTranscript == "Synthetic correction C",
          "C-06 the older conflict preserves both corrections and the newer caption")
      } else { check(false, "C-06 launching the app must keep a pre-existing conflict") }
      resumed.pause()
    }
    try await checkLegacyCorrectionReplay()

    let attachmentCache = WorkspaceCache(root: root.appendingPathComponent("offline-add-media"))
    let attachmentFiles = ChatMediaStore(root: root.appendingPathComponent("offline-add-media-files"))
    let addMedia = makeStore("offline-add-media", disk: WorkspaceDisk(cache: attachmentCache), files: attachmentFiles)
    addMedia.config = ServiceConfig(auth: .init(mode: "email", providers: [:]),
      capabilities: .init(ai: false, voice: false, sync: true, noteAttachmentEdits: true))
    addMedia.recordDraft = "Synthetic attachment anchor"
    check(await addMedia.saveRecord(), "M-03 seed a saved text note")
    check(try await eventually { addMedia.pending.isEmpty && !addMedia.syncing },
      "M-03 the text original finishes before staging photos")
    guard let anchor = addMedia.records.first else { throw WorkspaceError.invalidResponse }
    var images: [ChatMediaDraft] = []
    for n in 1...3 {
      let photo = root.appendingPathComponent("synthetic-revision-\(n).png")
      try Data([0x89, 0x50, 0x4e, 0x47, UInt8(n)]).write(to: photo)
      images.append(try await addMedia.stageEditAttachment(photo, mime: "image/png",
        owner: owner, sessionID: addMedia.writingSessionID))
    }
    let operation = UUID()
    let withImages = "Synthetic caption and three photos"
    check(await addMedia.edit(record: anchor, text: withImages, addingMedia: images,
      requestID: operation, sessionID: addMedia.writingSessionID),
      "M-03 a caption and attached photos commit to one local revision")
    await addMedia.releaseEditAttachments(images, owner: owner)
    check(try await eventually { !addMedia.syncing }, "M-07 an interrupted transfer returns control")
    if let local = addMedia.localNoteCaptures.first?.localRecord {
      check(local.text == withImages && local.assets?.map(\.id) == images.map { $0.previewAsset.id },
        "M-03 local previews preserve attachment order and stable identity")
      for image in images {
        check((try? await addMedia.recordPhotoBytes(image.previewAsset, owner: owner))?.count == image.size,
          "M-03 closing the editor keeps each pending original available")
      }
      let firstAttempts = try await control("revision-uploads")
      check(firstAttempts[images[0].previewAsset.id] as? Int == 1 &&
        firstAttempts[images[1].previewAsset.id] != nil && firstAttempts[images[2].previewAsset.id] == nil,
        "M-07 the second upload was interrupted after the first receipt")
      check(await addMedia.edit(record: local, text: "Synthetic caption removing middle",
        removingImages: [images[1].previewAsset.id]), "M-06 a later revision removes only the middle photo")
      check(try await eventually { !addMedia.syncing }, "M-06 the revised pending layer remains durable")
      addMedia.pause(); addMedia.session = nil
      let restored = makeStore("offline-add-media", disk: WorkspaceDisk(cache: attachmentCache), files: attachmentFiles)
      restored.state = try await WorkspaceDisk(cache: attachmentCache).load(identity: owner)
      check(restored.config == nil && restored.canQueueAttachmentEdits,
        "J-01 a verified attachment editor remains available after reopening offline")
      check(restored.localNoteCaptures.first?.localRecord.assets?.map(\.id) == [images[0].previewAsset.id, images[2].previewAsset.id],
        "M-06 the local removal survives an offline restart")
      _ = try await control("revision-continue")
      await restored.flush()
      let after = try await control("revision-uploads")
      let result = try await restored.client!.record(anchor.id)
      check(after[images[0].previewAsset.id] as? Int == 1 && after[images[2].previewAsset.id] as? Int == 1,
        "M-07 reopen skips the completed upload and resumes the missing originals only")
      check(restored.pending.isEmpty && result.versions?.count == 3 && result.versions?[1].text == withImages &&
        result.versions?[1].assets?.compactMap(\.sha256) == images.map(\.sha256) &&
        result.record.assets?.compactMap(\.sha256) == [images[0].sha256, images[2].sha256],
        "M-03 M-06 M-07 replay keeps all originals in their versions and removes one by uploaded identity")
      restored.pause()
      let cold = makeStore("offline-add-media", disk: WorkspaceDisk(cache: attachmentCache), files: attachmentFiles)
      cold.state = try await WorkspaceDisk(cache: attachmentCache).load(identity: owner)
      cold.syncing = true
      let another = root.appendingPathComponent("synthetic-revision-4.png")
      let bytes = Data([0x89, 0x50, 0x4e, 0x47, 4])
      try bytes.write(to: another)
      let added = try await cold.stageEditAttachment(another, mime: "image/png", owner: owner, sessionID: cold.writingSessionID)
      check(await cold.edit(record: result.record, text: "Synthetic incomplete photo acknowledgement", addingMedia: [added]),
        "J-01 add a photo to a saved note after a cold offline launch")
      cold.syncing = false
      cold.config = ServiceConfig(auth: .init(mode: "email", providers: [:]),
        capabilities: .init(ai: false, voice: false, sync: true))
      await cold.flush()
      let downgraded = try await control("revision-uploads")
      check(!cold.canQueueAttachmentEdits && cold.pending.first?.syncBlocked == true && downgraded[added.previewAsset.id] == nil,
        "J-01 current server support takes precedence over cached availability before upload")
      check(!cold.canQueueAttachmentEdits, "J-01 a fresh capability withdrawal supersedes old support")
      if let operation = cold.pending.first?.id {
        _ = try await control("revision-config-hold")
        let retry = Task { await cold.retryCapture(operation) }
        check(try await eventually { (try await control("revision-config-status"))["entered"] as? Bool == true },
          "J-01 manual retry rechecks support after the service changes")
        check(cold.localNoteCaptures.first?.localRecord.text == "Synthetic incomplete photo acknowledgement" &&
          cold.searchPendingCaptures.first?.localRecord.assets?.last?.id == added.previewAsset.id,
          "E-07 a held capability read keeps the committed text and photo in Notes and Search")
        _ = try await control("revision-config-resume")
        await retry.value
        check(cold.pending.first?.syncBlocked == true && cold.pending.first?.revisionMedia.first?.asset != nil,
          "M-07 a newer version with a missing attachment is not a receipt")
        check(try await attachmentFiles.bytes(added, owner: owner) == bytes, "M-07 a partial receipt cannot release the original")
        await cold.retryCapture(operation)
        let final = try await cold.client!.record(anchor.id)
        let attempts = try await control("revision-uploads")
        check(cold.pending.isEmpty && final.versions?.count == 4 && final.record.assets?.last?.sha256 == added.sha256 &&
          attempts[added.previewAsset.id] as? Int == 1, "M-07 a full replay receipt confirms the same edit without uploading twice")
      } else { check(false, "J-01 the queued photo must wait for a capable service") }
      cold.pause()
    } else { check(false, "M-03 the pending photo revision must stay in Notes") }

    @MainActor func checkAttachmentKind(_ kind: String) async throws {
      let name = "qa-mixed-" + kind
      let cache = WorkspaceCache(root: root.appendingPathComponent(name))
      let files = ChatMediaStore(root: root.appendingPathComponent(name + "-files"))
      let mixed = makeStore(name, disk: WorkspaceDisk(cache: cache), files: files)
      let seeded: RecordResponse = try await mixed.client!.request(name)
      let initial = seeded.record
      guard let oldPhoto = initial.assets?.last, oldPhoto.isImage else { throw WorkspaceError.invalidResponse }
      mixed.state?.lastVerifiedNoteAttachmentEdits = true
      mixed.syncing = true
      let imageURL = root.appendingPathComponent("synthetic-revision-" + kind + ".png")
      let bytes = Data([0x89, 0x50, 0x4e, 0x47, 5])
      try bytes.write(to: imageURL)
      let image = try await mixed.stageEditAttachment(imageURL, mime: "image/png", owner: owner, sessionID: mixed.writingSessionID)
      check(await mixed.edit(record: initial, text: "Synthetic incomplete removal acknowledgement",
        removingImages: [oldPhoto.id], addingMedia: [image]), "M-03 a \(kind) note can replace a photo offline")
      guard let first = mixed.pending.first else { throw WorkspaceError.invalidResponse }
      check(await mixed.edit(record: first.localRecord, text: "Synthetic second caption"),
        "E-01 a second \(kind) caption uses the pending photo revision")
      await mixed.releaseEditAttachments([image], owner: owner)
      mixed.pause()
      let reopened = makeStore(name, disk: WorkspaceDisk(cache: cache), files: files)
      reopened.state = try await WorkspaceDisk(cache: cache).load(identity: owner)
      await reopened.flush()
      check(reopened.pending.first?.syncBlocked == true, "M-06 ignoring the removal cannot acknowledge a \(kind) edit")
      check(try await files.bytes(image, owner: owner) == bytes, "M-06 the \(kind) replacement survives a partial response")
      await reopened.retryCapture(first.id)
      let result = try await reopened.client!.record(initial.id)
      check(reopened.pending.isEmpty && result.versions?.count == 3 && result.record.text == "Synthetic second caption"
        && result.record.assets?.count == 2 && result.record.assets?.first?.id == initial.assets?.first?.id
        && result.record.assets?.last?.sha256 == image.sha256, "M-06 a \(kind) replay preserves the main file and replaces only the image")
      reopened.pause()
    }
    for kind in ["video", "file"] { try await checkAttachmentKind(kind) }

    let conflict = makeStore("offline-edit-conflict")
    conflict.syncing = true
    conflict.recordDraft = "Synthetic original for cross-device conflict"
    check(await conflict.saveRecord(), "PRODUCT-01 saves an original before the conflict fixture runs")
    let waiting = conflict.pending[0]
    let editBase = waiting.localRecord
    check(await conflict.edit(record: editBase, text: "Synthetic offline conflict edit"),
      "PRODUCT-01 journals the upcoming conflicting local edit")
    let peer = conflict.client!
    @MainActor func checkRecordIDSpelling() async throws {
      let upperPage: RecordResponse = try await peer.request("qa-id-upper")
      let lowerPage: RecordResponse = try await peer.request("qa-id-lower")
      let upper = upperPage.record, lower = lowerPage.record
      let mixed = makeStore("mixed-case")
      mixed.state?.records = [upper, lower]
      mixed.syncing = true
      let tooMany = (1...200).map { "#tag\($0)" }.joined(separator: " ")
      check(!(await mixed.edit(record: upper, text: tooMany)) && mixed.pending.isEmpty,
        "E-01 an independent saved tag counts against the server's 200-tag limit")
      check(await mixed.edit(record: upper, text: "Synthetic uppercase correction"),
        "C-06 preserve an uppercase service ID")
      check(mixed.recordForEditing(lower) == lower,
        "C-06 an edit on one record cannot shadow a distinct lowercase record")
      check(await mixed.edit(record: lower, text: "Synthetic rejected tag count"),
        "E-01 capture independent changes for the second exact ID")
      check(mixed.pending.count == 2 && Set(mixed.pending.map(\.id)).count == 2 &&
        Set(mixed.localNoteCaptures.map(\.localRecord.id)) == [lower.id, upper.id],
        "C-06 independent queue receipts never collapse the two service IDs")
      await Task.yield()
      mixed.syncing = false
      await mixed.flush()
      check(try await eventually { !mixed.syncing && mixed.pending.count == 1 && mixed.pending.first?.rejectedTagsRevision != nil },
        "E-01 a confirmed invalid tag response offers correction rather than endless replay")
      let rejected = mixed.pending[0].localRecord
      check(mixed.noteEditComparison(rejected)?.rejectedTagsText == rejected.text &&
        rejected.id == lower.id, "C-06 the rejected words stay available for review on the right card")
      check(!(await mixed.rebasePendingText(rejected, after: upper, text: "Wrong", sessionID: mixed.writingSessionID)),
        "C-06 reject comparison against another spelling of the ID")
      check(await mixed.rebasePendingText(rejected, after: lower, text: "Synthetic lowercase correction",
        sessionID: mixed.writingSessionID), "E-01 explicitly correct the rejected body")
      check(try await eventually { mixed.pending.isEmpty && !mixed.syncing },
        "E-01 the invalid intermediate body does not block the corrected version")
      let savedUpper = try await peer.record(upper.id).record
      let savedLower = try await peer.record(lower.id).record
      check(savedUpper.text == "Synthetic uppercase correction" && savedLower.text == "Synthetic lowercase correction" &&
        savedUpper.version == 2 && savedLower.version == 2, "C-06 both independent records keep their own edit")
      mixed.pause()
    }
    try await checkRecordIDSpelling()
    @MainActor func checkBlockedQuote() async throws {
      let disk = WorkspaceCache(root: root.appendingPathComponent("quote-recovery"))
      let phone = makeStore("quote-recovery", disk: WorkspaceDisk(cache: disk),
        files: ChatMediaStore(root: root.appendingPathComponent("quote-recovery-files")))
      let original = try await peer.create(QueuedCapture(text: "Synthetic base for a question",
        createdAt: "2026-11-18T00:00:00Z", kind: "text", askFeedback: false, route: .records)).record
      phone.state?.records = [original]
      phone.syncing = true
      check(await phone.edit(record: original, text: "Synthetic local for a question"), "G-02 buffer local version B")
      guard let capture = phone.pending.first, let quote = phone.localQuote(for: capture) else {
        check(false, "G-02 missing local quote for recovery"); return
      }
      phone.selectLocalQuote(quote, epoch: phone.connectionOwnerEpoch)
      let question = "Synthetic question on conflicting B"
      phone.messageDraft = question
      await phone.sendMessage(deliveryInBackground: true)
      let later = "Synthetic unrelated question after conflict"
      phone.messageDraft = later
      await phone.sendMessage(deliveryInBackground: true)
      _ = try await peer.edit(original, text: "Synthetic remote instead of B")
      await Task.yield()
      phone.syncing = false
      await phone.flush()
      check(try await eventually {
        phone.pendingMessages.isEmpty && phone.messages.contains { $0.text == later }
      }, "G-07 a blocked local dependency cannot strand later questions")
      let attempts = try await control("status")["attempts"] as? [String] ?? []
      check(!attempts.contains(question) && attempts.contains(later), "G-02 no stale quote reached the service")
      guard let saved = phone.conversationUnsentMessageDrafts.first, let epoch = phone.connectionOwnerEpoch else {
        check(false, "G-02 retain the unsent question"); return
      }
      check(saved.text == question && saved.sources == [quote] && saved.wireBody == nil,
        "G-02 unresolved source remains editable with its exact question")
      let alternative = try await peer.create(QueuedCapture(text: "Synthetic selected replacement",
        createdAt: "2026-11-18T00:00:00Z", kind: "text", askFeedback: false, route: .records)).record
      try await phone.changeRecoveredQuote(quote, in: saved, to: alternative, epoch: epoch)
      let recovered = try await WorkspaceDisk(cache: disk).load(identity: owner)?.messageDrafts?.first
      check(recovered?.sources == [alternative.reference] && recovered?.text == question &&
        phone.pendingMessages.isEmpty, "G-02 replacing the source does not send a message")
      phone.pause()
    }
    try await checkBlockedQuote()
    @MainActor func checkLateQuoteReceipt() async throws {
      let disk = WorkspaceCache(root: root.appendingPathComponent("quote-in-flight"))
      let phone = makeStore("quote-in-flight", disk: WorkspaceDisk(cache: disk))
      let original = try await peer.create(QueuedCapture(text: "Synthetic delayed A",
        createdAt: "2026-11-18T00:00:00Z", kind: "text", askFeedback: false, route: .records)).record
      phone.state?.records = [original]
      phone.syncing = true
      check(await phone.edit(record: original, text: "Synthetic delayed B after withdrawal"), "G-02 save B")
      guard let item = phone.pending.first, let quote = phone.localQuote(for: item) else {
        check(false, "G-02 missing local selection for held PATCH"); return
      }
      phone.syncing = false
      let sending = Task { await phone.flush() }
      check(try await eventually { try await control("quote-patch-waiting")["waiting"] as? Bool == true },
        "G-02 hold the committed acknowledgement")
      _ = try await control("withdraw-record/" + original.id)
      _ = try? await phone.readRecordForDisplay(original.id, epoch: phone.connectionOwnerEpoch)
      let cold = makeStore("quote-in-flight", disk: WorkspaceDisk(cache: disk))
      cold.state = try await WorkspaceDisk(cache: disk).load(identity: owner)
      check(!cold.canQueueQuote(quote) && cold.pending.first.flatMap { cold.localQuote(for: $0) } == nil,
        "G-02 a relaunch during withdrawal cannot quote a pending revoked revision")
      _ = try await control("quote-patch-release")
      await sending.value
      check(try await eventually { !phone.syncing }, "G-02 finish a held operation")
      cold.state = try await WorkspaceDisk(cache: disk).load(identity: owner)
      check(cold.confirmedReference(quote) == nil && !cold.canQueueQuote(quote),
        "G-02 a delayed success cannot resurrect the withdrawn version on relaunch")
      _ = try await control("restore-record/" + original.id)
      phone.pause()
      cold.pause()
    }
    try await checkLateQuoteReceipt()
    @MainActor func checkRejectedQuote(_ text: String) async throws {
      let name = "quotation-" + text
      let files = ChatMediaStore(root: root.appendingPathComponent(name + "-files"))
      let phone = makeStore(name, files: files)
      phone.syncing = true
      phone.recordDraft = "Synthetic queued original for " + text
      check(await phone.saveRecord(), "G-02 add an offline original before a definitive rejection")
      guard let item = phone.pending.first, let quote = phone.localQuote(for: item) else {
        check(false, "G-02 expected a pending quote for " + text); return
      }
      phone.selectLocalQuote(quote, epoch: phone.connectionOwnerEpoch)
      phone.messageDraft = text
      await phone.sendMessage(deliveryInBackground: true)
      let later = "Synthetic independent message after " + text
      phone.messageDraft = later
      await phone.sendMessage(deliveryInBackground: true)
      await Task.yield()
      phone.syncing = false
      await phone.flush()
      check(try await eventually { phone.pendingMessages.isEmpty && phone.messages.contains { $0.text == later } },
        "G-07 a definitive source refusal must release the queue")
      guard let draft = phone.conversationUnsentMessageDrafts.first, let epoch = phone.connectionOwnerEpoch else {
        check(false, "G-02 recover the rejected question " + text); return
      }
      check(draft.text == text && draft.rejectedQuote == true &&
        phone.messageRecoveryDisabledReason(draft, text: text) != nil, "G-02 review the rejected source first")
      try await phone.changeRecoveredQuote(quote, in: draft, to: nil, epoch: epoch)
      let cleaned = phone.conversationUnsentMessageDrafts.first
      check(cleaned?.sources.isEmpty == true && cleaned?.text == text && cleaned?.rejectedQuote == nil &&
        !phone.messages.contains(where: { $0.text == text }), "G-02 removing a reference does not send the draft")
      phone.pause()
    }
    try await checkRejectedQuote("Synthetic excluded source")
    try await checkRejectedQuote("Synthetic missing version")
    try await checkRejectedQuote("Synthetic removed context")
    @MainActor func checkUnknownQuoteOutcome() async throws {
      let name = "lost-quoted-send"
      let phone = makeStore(name, files: ChatMediaStore(root: root.appendingPathComponent(name + "-files")))
      phone.syncing = true
      phone.recordDraft = "Synthetic source before exclusion"
      check(await phone.saveRecord(), "G-06 prepare note for uncertain delivery")
      guard let item = phone.pending.first, let quote = phone.localQuote(for: item) else {
        check(false, "G-06 select the pending source"); return
      }
      phone.selectLocalQuote(quote, epoch: phone.connectionOwnerEpoch)
      let question = "Synthetic question committed before withdrawal"
      phone.messageDraft = question
      await phone.sendMessage(deliveryInBackground: true)
      await Task.yield()
      phone.syncing = false
      await phone.flush()
      check(try await eventually { !phone.syncing && phone.pendingMessages.first?.wireBody != nil },
        "G-06 an ambiguous acknowledgement keeps the frozen request")
      _ = try await control("withdraw-record/" + item.recordID)
      _ = try? await phone.readRecordForDisplay(item.recordID, epoch: phone.connectionOwnerEpoch)
      await phone.flush()
      let attempts = try await control("status")["attempts"] as? [String] ?? []
      check(phone.pendingMessages.isEmpty && phone.unsentMessageDrafts.isEmpty &&
        phone.messages.filter { $0.text == question }.count == 1 &&
        attempts.filter { $0 == question }.count == 1,
        "G-06 inspecting a committed ID after source withdrawal prevents duplicate delivery or editing")
      _ = try await control("restore-record/" + item.recordID)
      phone.pause()
    }
    try await checkUnknownQuoteOutcome()
    @MainActor func checkInterleavedEdits() async throws {
      let cache = WorkspaceCache(root: root.appendingPathComponent("batch-restore"))
      let phone = makeStore("batch-restore", disk: WorkspaceDisk(cache: cache))
      var notes: [ServiceRecord] = []
      for index in 0..<10 {
        let note = try await peer.create(QueuedCapture(text: "  Synthetic original \(index)\n",
          createdAt: "2026-11-18T00:0\(index):00Z", kind: "text", askFeedback: false, route: .records)).record
        notes.insert(note, at: 0)
      }
      phone.state?.records = notes
      phone.syncing = true
      var operations = [String: UUID]()
      for (index, note) in notes.enumerated() {
        let key = UUID()
        operations[note.id] = key
        let revised = "Synthetic B \(index) · 修订"
        check(await phone.edit(record: note, text: revised, requestID: key), "E-11 queue the correct note \(index)")
        if index == 4, let first = phone.pending.first(where: { $0.recordID == notes[0].id }) {
          check(await phone.edit(record: first.localRecord, text: notes[0].text),
            "E-09 explicitly return the first edit to its exact original")
          check(await phone.edit(record: notes[0], text: "Synthetic B 0 · 修订", requestID: operations[notes[0].id]!),
            "E-10 repeating the earlier save event only confirms its own operation")
        }
      }
      await Task.yield()
      check(phone.pending.count == notes.count, "E-11 ten independent record queues")
      phone.pause()
      let cold = makeStore("batch-restore", disk: WorkspaceDisk(cache: cache))
      cold.state = try await WorkspaceDisk(cache: cache).load(identity: owner)
      let first = cold.pending.first(where: { $0.recordID == notes[0].id })
      check(first?.localRecord.text == notes[0].text && first?.textRevisions?.count == 2,
        "E-09 A to B to A survives an offline relaunch without dropping either change")
      await cold.flush()
      check(try await eventually { cold.pending.isEmpty && !cold.syncing }, "E-11 drain all ten notes")
      for (index, note) in notes.enumerated() {
        let history = try await peer.record(note.id)
        var expected = [note.text, "Synthetic B \(index) · 修订"]
        if index == 0 { expected.append(note.text) }
        let local = cold.records.first(where: { $0.id == note.id })
        check(history.record.id == note.id && history.versions?.map(\.text) == expected &&
          local?.version == expected.count && local?.version == history.record.version && local?.text == expected.last,
          "E-11 distinct history and visible text for note \(index)")
        if index == 0, let op = operations[note.id] {
          let old = try await peer.replayCaptureRevision(
            QueuedCaptureRevision(id: op, text: expected[1]), of: note, removingImages: []).record
          let merged = RecordMerge.apply(existing: [history.record], incoming: [old])
          check(old.version == 2 && merged.first?.version == 3 && merged.first?.text == note.text,
            "C-10 a late B receipt cannot replace the newer A")
        }
      }
      cold.pause()
    }
    try await checkInterleavedEdits()
    @MainActor func checkComparedVoiceCaption() async throws {
      let name = "compared-voice-caption"
      let cache = WorkspaceCache(root: root.appendingPathComponent(name))
      let phone = makeStore(name, disk: WorkspaceDisk(cache: cache))
      let response: RecordResponse = try await peer.request("qa-voice-attached")
      let original = response.record
      check(!(await phone.editTranscript(record: original, text: "Stale recording session", sessionID: UUID())),
        "Q-04 a recording review from another login cannot write a correction")
      phone.state?.records = [original]
      phone.syncing = true
      check(await phone.edit(record: original, text: "Synthetic phone caption"),
        "M-02 queue a handwritten caption while another device corrects the words")
      let remote = try await peer.editTranscript(original, text: "Synthetic peer correction").record
      await Task.yield()
      phone.syncing = false
      await phone.flush()
      check(try await eventually { phone.pending.first?.conflictedTextRevision != nil && !phone.syncing },
        "C-01 independent transcript and caption edits require comparison")
      let stale = phone.pending[0].localRecord
      _ = try await control("synced-offline-on")
      check(await phone.rebasePendingText(stale, after: remote, text: stale.text, sessionID: phone.writingSessionID),
        "C-02 accept a caption while preserving the compared transcript")
      check(try await eventually { !phone.syncing && phone.pending[0].conflictedTextRevision == nil },
        "C-02 retain the accepted comparison while PATCH remains unavailable")
      phone.pause()
      let reopened = makeStore(name, disk: WorkspaceDisk(cache: cache))
      reopened.state = try await WorkspaceDisk(cache: cache).load(identity: owner)
      let current = reopened.pending[0].localRecord
      check(current.text == stale.text && current.editableTranscript == remote.editableTranscript &&
        current.meta?.transcript?.originalAssetID == remote.meta?.transcript?.originalAssetID,
        "M-02 reopening after comparison must retain the peer's corrected words and audio identity")
      check(!(await reopened.editTranscript(record: stale, text: "Stale editor")),
        "C-06 reject an editor based on the transcript from before comparison")
      check(await reopened.editTranscript(record: current, text: "Synthetic reviewed correction"),
        "M-02 a correction based on the compared transcript is safe to retain")
      check(try await eventually { !reopened.syncing }, "M-02 wait for the interrupted correction")
      _ = try await control("synced-offline-off")
      await reopened.flush()
      check(try await eventually { !reopened.syncing && reopened.pending.isEmpty },
        "M-02 deliver both edits after the acknowledgement")
      let final = try await peer.record(original.id).record
      check(final.version == 4 && final.text == stale.text && final.editableTranscript == "Synthetic reviewed correction",
        "M-02 one original, one peer correction, one caption and one later correction")
      reopened.pause()
    }
    try await checkComparedVoiceCaption()
    var peerCapture = waiting
    peerCapture.route = .records
    let frozenCreate = try peer.captureBody(peerCapture)
    conflict.state?.pending.items[0].route = .records
    conflict.state?.pending.items[0].frozenBody = frozenCreate
    let created = try await peer.create(peerCapture, frozenBody: frozenCreate).record
    let changed = try await peer.edit(created, text: "Synthetic edit saved first on another device").record
    conflict.syncing = false
    await conflict.flush()
    if let local = conflict.pending.first?.localRecord {
      check(conflict.pendingTextEditNeedsComparison(local), "PRODUCT-01 detects a concurrent edit without replacing the peer version")
      let unchanged = try await peer.record(local.id)
      check(unchanged.record == changed, "PRODUCT-01 the service retains the other device’s newer version until review")
      check(await conflict.rebasePendingText(local, after: changed, text: local.text, sessionID: conflict.writingSessionID),
        "PRODUCT-01 only an explicit comparison requeues the offline revision against the newer version")
      check(try await eventually { conflict.pending.isEmpty }, "PRODUCT-01 a reviewed revision completes automatically")
      let merged = try await peer.record(local.id)
      check(merged.versions?.map(\.text) == [editBase.text, changed.text, local.text],
        "PRODUCT-01 the explicit comparison preserves both devices’ revisions")
    } else {
      check(false, "PRODUCT-01 keeps the conflicted edit on the device")
    }
    conflict.pause()

    let baseWords = " first line\n第二段\n#walk\n"
    let phoneWords = " first line on phone\n第二段\n#walk\n"
    let webWords = " first line\n第二段\n#walk #tea\n"
    let combined = " first line on phone\n第二段\n#walk #tea\n"
    check(NoteEditComparison.proposal(base: baseWords, local: phoneWords, latest: webWords) == combined,
      "C-02 C-09 propose only disjoint line edits, preserving whitespace and tags")
    check(NoteEditComparison.proposal(base: baseWords, local: phoneWords, latest: " web\n第二段\n#walk\n") == nil,
      "C-01 never pick a winner for overlapping changes")
    check(NoteEditComparison.proposal(base: baseWords, local: phoneWords, latest: "another\n" + webWords) == nil,
      "C-02 refuse an ambiguous line alignment")
    check(NoteEditComparison.proposal(base: "é\ncat", local: "e\u{301}\ncat", latest: "dog\ncat") == nil,
      "C-01 byte-distinct Unicode edits still conflict")
    @MainActor func checkConflictAction(_ scenario: String) async throws {
      let store = makeStore("conflict-" + scenario)
      let original = try await peer.create(QueuedCapture(text: baseWords, createdAt: "2026-11-18T00:00:00Z",
        kind: "text", askFeedback: false, route: .records)).record
      store.state?.records = [original]
      store.syncing = true
      check(await store.edit(record: original, text: phoneWords), "C-01 stage a correction to a synced original")
      var latest = original
      if scenario == "withdraw" {
        _ = try await control("withdraw-record/" + original.id)
        store.recordDraft = "Independent note after withdrawal"
        check(await store.saveRecord(), "C-03 independent text still saves")
      } else if scenario == "same-version" {
        latest = try await peer.edit(original, text: "Synthetic change before Undo").record
      } else {
        latest = try await peer.edit(original, text: scenario == "equal" ? phoneWords : webWords).record
      }
      await Task.yield()
      store.syncing = false
      await store.flush()
      if scenario == "equal" {
        let result = try await peer.record(original.id)
        check(store.pending.isEmpty && store.records.first?.version == latest.version &&
          result.versions?.count == 2, "C-07 equal edits converge without a duplicate version")
        store.pause()
        return
      }
      guard let local = store.localNoteCaptures.first?.localRecord else {
        check(false, "C-01 retain a local correction until explicitly resolved")
        return
      }
      let review = store.noteEditComparison(local)
      check(review?.base == baseWords && review?.local == phoneWords && review?.canCopyText == true,
        "C-01 retain both the base and exact phone draft for review")
      if scenario == "late-denial" {
        check(review?.unavailable == false, "Q-07 first receive an ordinary edit conflict")
        _ = try await control("withdraw-record/" + original.id)
        let result = try? await store.readRecordForDisplay(original.id, epoch: store.connectionOwnerEpoch)
        check(result == nil && store.noteEditComparison(local)?.unavailable == true &&
          store.pending.first?.originalUnavailable == true,
          "Q-07 losing access only when the comparison opens still offers Check original")
        _ = try await control("restore-record/" + original.id)
        let resumed = try await store.reloadMissingOriginal(local, sessionID: store.writingSessionID)
        check(resumed == latest && store.noteEditComparison(local)?.unavailable == false &&
          store.pending.first?.syncBlocked == true && store.pending.first?.localRecord.text == phoneWords,
          "Q-07 explicit read recovers without an upsert and still waits for the user's choice")
      } else if scenario == "same-version" {
        store.syncing = true
        check(await store.rebasePendingText(local, after: latest, text: phoneWords, sessionID: store.writingSessionID),
          "C-06 the comparison can be accepted while offline")
        let old = try JSONDecoder().decode(QueuedCaptureRevision.self, from: JSONSerialization.data(withJSONObject:
          ["id": UUID().uuidString, "text": "Synthetic legacy edit"]))
        check(old.observesSourceUpdate == nil && store.pending.first?.textRevisions?.last?.observesSourceUpdate == true,
          "C-06 preserve old request hashes and stamp only newly queued writes")
        _ = try await control("recover-same-version/" + original.id)
        store.syncing = false
        await store.flush()
        let restored = try await peer.record(original.id).record
        check(restored.version == latest.version && restored.updatedAt != latest.updatedAt && restored.text == latest.text &&
          store.pending.first?.conflictedTextRevision != nil, "C-06 an unseen restore rejects the old comparison at delivery")
        guard let queued = store.pending.first?.localRecord else {
          check(false, "C-06 an unobserved restoration keeps the phone draft")
          return
        }
        check(await store.rebasePendingText(queued, after: restored, text: phoneWords, sessionID: store.writingSessionID),
          "C-06 confirming the current timestamp makes a new attempt")
        check(try await eventually { store.pending.isEmpty }, "C-06 the fresh comparison can finish")
        let result = try await peer.record(original.id)
        check(result.record.text == phoneWords && result.record.version == restored.version + 1,
          "C-06 only one new version follows the restored original")
      } else if scenario == "compare" {
        var beforeUndo = latest, afterUndo = latest
        beforeUndo.updatedAt = "2026-11-06T00:01:00.000Z"
        afterUndo.updatedAt = "2026-11-06T00:02:00.000Z"
        store.state?.records = [afterUndo]
        check(store.newerNoteForComparison(than: beforeUndo) == afterUndo &&
          store.newerNoteForComparison(than: afterUndo) == nil,
          "C-06 Undo can invalidate a comparison without creating a different version number")
        check(!(await store.rebasePendingText(local, after: beforeUndo, text: combined, sessionID: store.writingSessionID)),
          "C-06 a restored original needs another explicit review before the draft can sync")
        let newer = try await peer.edit(latest, text: webWords + "another change").record
        store.state?.records = [newer]
        check(store.newerNoteForComparison(than: latest) == newer &&
          store.newerNoteForComparison(than: newer) == nil, "C-06 show the newer note instead of a stale save action")
        check(!(await store.rebasePendingText(local, after: latest, text: combined, sessionID: store.writingSessionID)),
          "C-06 the visible comparison is stale after a later remote update")
        check(store.pendingTextEditNeedsComparison(local) && store.pending.first?.localRecord.text == phoneWords,
          "C-11 a stale review never discards the queued text")
        check(await store.rebasePendingText(local, after: newer, text: combined + "another change", sessionID: store.writingSessionID),
          "C-02 after another comparison the user can explicitly save a combined draft")
        check(try await eventually { store.pending.isEmpty }, "C-02 the accepted draft reaches the shared record")
        let result = try await peer.record(original.id)
        check(result.record.text == combined + "another change" &&
          result.versions?.contains(where: { $0.text == newer.text }) == true, "C-06 the peer revision stays in history")
      } else {
        check(review?.unavailable == (scenario == "withdraw"), "C-03 distinguish a withdrawn original from a changed version")
        if scenario == "withdraw" {
          check(store.records.contains { $0.text == "Independent note after withdrawal" },
            "C-03 a withdrawn note does not hold up the next note")
        }
        check(!(await store.keepDraftAsSeparateNote(local, text: phoneWords, sessionID: UUID())),
          "C-01 a stale editor cannot copy another session's draft")
        store.syncing = true
        check(await store.keepDraftAsSeparateNote(local, text: phoneWords, sessionID: store.writingSessionID),
          "C-01 C-03 a separate note owns the local text after durable confirmation")
        if let copy = store.pending.first(where: { $0.id != UUID(uuidString: original.id) && $0.recoveryCopy == true }) {
          let body = try JSONSerialization.jsonObject(with: peer.captureBody(copy)) as! [String: Any]
          check(body["task_capture"] == nil && !copy.requestsCaptureFeedback &&
            (body["meta"] as? [String: Any])?["capture_mode"] as? String == "save_only",
            "A-07 conflict recovery never enrolls words of unknown origin in automatic review")
        } else { check(false, "A-07 a recovery copy has an explicit save-only origin") }
        store.syncing = false
        await store.flush()
        check(try await eventually { store.pending.isEmpty }, "C-03 an independent note syncs with a fresh ID")
        check(store.records.filter { $0.id != original.id && $0.text == phoneWords }.count == 1 &&
          store.records.allSatisfy { $0.id != original.id || $0.text != phoneWords },
          "C-01 a copy never reuses the original ID")
        if scenario == "withdraw" {
          let missing = try? await peer.record(original.id)
          check(missing == nil, "C-03 keeping text does not recreate a withdrawn original")
        } else {
          let untouched = try await peer.record(original.id)
          check(untouched.record == latest, "C-01 keeping both preserves the exact server version")
        }
      }
      store.pause()
    }
    for scenario in ["compare", "equal", "copy", "withdraw", "same-version", "late-denial"] {
      try await checkConflictAction(scenario)
    }

    @MainActor func checkAttachmentCapacity() async throws {
      let phone = makeStore("attachment-edges", files: ChatMediaStore(root: root.appendingPathComponent("edges-files")))
      let seeded: RecordResponse = try await peer.request("qa-voice-limit")
      let latest = try await peer.record(seeded.record.id).record
      let saved = latest.assets ?? []
      let ordered = saved.map(\.id)
      guard let first = saved.first(where: \.isImage) else { throw WorkspaceError.invalidResponse }
      phone.state?.records = [latest]
      phone.state?.lastVerifiedNoteAttachmentEdits = true
      phone.syncing = true
      let url = root.appendingPathComponent("synthetic-revision-edges.png")
      try Data([0x89, 0x50, 0x4e, 0x47, 97]).write(to: url)
      let photo = try await phone.stageEditAttachment(url, mime: "image/png", owner: owner, sessionID: phone.writingSessionID)
      let pdf = ServiceAsset(id: "synthetic", filename: "synthetic.pdf", mimeType: "application/pdf")
      let full = RecordAttachmentCapacity(retaining: saved)
      let freed = RecordAttachmentCapacity(retaining: saved.filter { $0.id != first.id })
      let staged = RecordAttachmentCapacity(retaining: saved.filter { $0.id != first.id }, adding: [photo])
      check(full.photos == 0 && full.attachments == 20 && !full.accepts([photo]),
        "M-11 at nine saved images only the photo picker is full")
      check(freed.photos == 1 && freed.accepts([photo]) && staged.photos == 0 && staged.attachments == 19,
        "M-11 withdrawing and replacing a photo updates both independent limits")
      check(RecordAttachmentCapacity(retaining: Array(repeating: pdf, count: 99)).photos == 1 &&
        !RecordAttachmentCapacity(retaining: Array(repeating: pdf, count: 100)).accepts([photo]),
        "M-11 all file types count towards the record limit")
      check(RecordAttachmentCapacity(retaining: [], adding: Array(repeating: photo, count: 20)).attachments == 0,
        "M-11 the per-change limit also counts already staged files")
      let rejected = await phone.edit(record: latest, text: "Synthetic above limit", addingMedia: [photo])
      check(!rejected && phone.pending.isEmpty && phone.records.first?.text == latest.text,
        "M-11 rejecting excess photos neither partially submits the caption nor loses the note")
      await phone.releaseEditAttachments([photo], owner: owner)
      let after = "Synthetic text only with unavailable images"
      check(await phone.edit(record: latest, text: after), "M-09 allow editing words without local image bytes")
      let deferred = phone.pending.first?.localRecord
      check(deferred?.assets?.map(\.id) == ordered && deferred?.text == after, "M-09 preserve image references while offline")
      await Task.yield()
      phone.syncing = false
      await phone.flush()
      let received = try await peer.record(latest.id).record
      check(received.version == latest.version + 1 && received.text == after && received.assets?.map(\.id) == ordered,
        "M-09 changing text while thumbnails are unavailable sends no removals")
      phone.pause()
    }
    try await checkAttachmentCapacity()

    @MainActor func captionRace(_ path: String) async throws {
      let name = "caption-handoff-" + path
      let cache = WorkspaceCache(root: root.appendingPathComponent(name))
      let phone = makeStore(name, disk: WorkspaceDisk(cache: cache))
      let seeded: RecordResponse = try await peer.request("qa-voice-arrives")
      let before = seeded.record
      let latest = try await peer.record(before.id).record
      let source = latest.transcriptSourceIDs.first!
      let writing = path == "same" ? latest.text : "Synthetic caption at dusk"
      var local = before
      local.version = 0
      phone.syncing = true
      phone.state?.records = [latest]
      phone.config = ServiceConfig(auth: .init(mode: "server", providers: [:]),
        capabilities: .init(ai: true, voice: true, sync: true, voiceCaptionEdits: true))
      phone.aiAfterCapture = true
      if path == "conflict" {
        phone.state?.records = [before]
        check(await phone.edit(record: before, text: writing), "M-05 queue the caption just before ASR wins the race")
        await Task.yield()
        phone.syncing = false
        await phone.flush()
        guard let pending = phone.pending.first?.localRecord else { check(false, "M-05 expect comparison"); return }
        phone.syncing = true
        check(phone.pendingTextEditNeedsComparison(pending), "M-05 a late PATCH must compare both versions")
        check(await phone.rebasePendingText(pending, after: latest, text: writing, sessionID: phone.writingSessionID),
          "M-05 reviewing the late transcript preserves its original source")
      } else if path == "restored" {
        let slot = RecordEditDraft.Slot(owner: owner, recordID: before.id, field: .body)
        let draft = RecordEditDraft(slot: slot, base: latest, text: writing, operation: UUID(),
          captionAssetID: latest.captionSource(from: local))
        let reopened = try JSONDecoder().decode(RecordEditDraft.self, from: JSONEncoder().encode(draft))
        check(reopened.validates(slot) && reopened.captionAssetID == source, "M-05 relaunch keeps the caption intent")
        var changed = latest
        changed.assets?[0].id = UUID().uuidString.lowercased()
        check(changed.captionSource(from: local) == nil, "M-05 a replacement recording cannot inherit the caption")
        check(await phone.edit(record: reopened.base, text: reopened.text, requestID: reopened.operation,
          captionAssetID: reopened.captionAssetID), "M-05 commit a recovered comparison without changing the transcript")
      } else {
        check(await phone.edit(record: local, text: writing), "M-05 finish typing after the shared job completed")
      }
      let queued = phone.pending.first
      check(queued?.textRevisions?.last?.captionAssetID == source && queued?.localRecord.text == writing &&
        queued?.localRecord.editableTranscript == latest.text, "M-05 both layers remain visible before delivery")
      phone.pause()
      let reopened = makeStore(name, disk: WorkspaceDisk(cache: cache))
      reopened.state = try cache.load(identity: owner)
      reopened.config = phone.config
      await reopened.flush()
      let result = try await peer.record(before.id).record
      check(reopened.pending.isEmpty && result.version == 3 && result.text == writing &&
        result.editableTranscript == latest.text && result.meta?.transcript?.edited != true &&
        result.transcriptSourceIDs == [source], "M-05 one caption receipt preserves recognized words and source")
      check(reopened.state?.recordFeedbackQueue?[before.id] == nil &&
        reopened.state?.pendingVoiceFeedback?.contains(where: { $0.recordID == before.id }) != true,
        "G-04 the edited version cannot produce a creation-only reply")
      reopened.pause()
    }
    for path in ["open", "same", "restored", "conflict"] { try await captionRace(path) }

    @MainActor func captionAndCorrection(_ correcting: Bool) async throws {
      let name = "caption-then-edit-" + String(correcting)
      let phone = makeStore(name, files: ChatMediaStore(root: root.appendingPathComponent(name + "-files")))
      let seed: RecordResponse = try await peer.request("qa-voice-arrives")
      let voice = try await peer.record(seed.record.id).record
      let source = voice.transcriptSourceIDs.first!
      phone.state?.records = [voice]
      phone.state?.lastVerifiedNoteAttachmentEdits = true
      phone.syncing = true
      let url = root.appendingPathComponent("synthetic-revision-late-" + name + ".png")
      try Data([0x89, 0x50, 0x4e, 0x47, 31]).write(to: url)
      let photo = try await phone.stageEditAttachment(url, mime: "image/png", owner: owner, sessionID: phone.writingSessionID)
      check(await phone.edit(record: voice, text: voice.text, addingMedia: [photo], captionAssetID: source),
        "M-05 same words are an explicit caption even when accompanied by a photo")
      guard let first = phone.pending.first?.localRecord else { throw WorkspaceError.invalidResponse }
      let corrected = "Synthetic phone correction"
      if correcting {
        check(await phone.editTranscript(record: first, text: corrected), "M-05 offline correction follows caption separation")
      }
      let other = try await peer.edit(voice, text: "Synthetic peer correction").record
      await Task.yield()
      phone.syncing = false
      await phone.flush()
      guard let draft = phone.pending.first?.localRecord else { throw WorkspaceError.invalidResponse }
      check(phone.pendingTextEditNeedsComparison(draft), "M-05 the peer's correction requires comparison")
      check(await phone.rebasePendingText(draft, after: other, text: draft.text, sessionID: phone.writingSessionID),
        "M-05 resolve the caption and any later correction in chronological order")
      check(try await eventually { phone.pending.isEmpty }, "M-05 the comparison can deliver")
      let result = try await peer.record(voice.id).record
      check(result.text == voice.text && result.editableTranscript == (correcting ? corrected : other.text) &&
        result.transcriptSourceIDs == [source] && result.version == (correcting ? 5 : 4) &&
        result.assets?.last?.sha256 == photo.sha256, "M-05 both layers and the photo survive an intervening edit")
      phone.pause()
    }
    try await captionAndCorrection(false)
    try await captionAndCorrection(true)

    @MainActor func checkRepeatedCaptionComparison() async throws {
      let name = "photo-then-caption-then-two-conflicts"
      let phone = makeStore(name, files: ChatMediaStore(root: root.appendingPathComponent(name + "-files")))
      let seed: RecordResponse = try await peer.request("qa-voice-arrives")
      let original = seed.record
      phone.state?.records = [original]
      phone.state?.lastVerifiedNoteAttachmentEdits = true
      phone.syncing = true
      let url = root.appendingPathComponent("synthetic-revision-" + name + ".png")
      try Data([0x89, 0x50, 0x4e, 0x47, 32]).write(to: url)
      let photo = try await phone.stageEditAttachment(url, mime: "image/png", owner: owner, sessionID: phone.writingSessionID)
      check(await phone.edit(record: original, text: "", addingMedia: [photo]), "M-05 add a photo before ASR")
      guard let withPhoto = phone.pending.first?.localRecord else { throw WorkspaceError.invalidResponse }
      let words = "Synthetic independent caption"
      check(await phone.edit(record: withPhoto, text: words), "M-05 add the words in a separate offline save")
      await Task.yield()
      phone.syncing = false
      await phone.flush()
      let spoken = try await peer.record(original.id).record
      guard let first = phone.pending.first?.localRecord else { throw WorkspaceError.invalidResponse }
      check(phone.pendingTextEditNeedsComparison(first), "M-05 speech arrived before the photo")
      phone.syncing = true
      check(await phone.rebasePendingText(first, after: spoken, text: words, sessionID: phone.writingSessionID),
        "M-05 keep the photo before the handwritten words")
      guard let expected = spoken.derivedCaptionSource else { throw WorkspaceError.invalidResponse }
      check(phone.pending.first?.textRevisions?.compactMap(\.captionAssetID) == [expected],
        "M-05 mark the caption after the attachment")
      let corrected = try await peer.edit(spoken, text: "Synthetic later correction").record
      await Task.yield()
      phone.syncing = false
      await phone.flush()
      guard let second = phone.pending.first?.localRecord else { throw WorkspaceError.invalidResponse }
      check(phone.pendingTextEditNeedsComparison(second), "M-05 another change requires a second review")
      var unrelated = corrected
      unrelated.assets?[0].id = UUID().uuidString
      check(!(await phone.rebasePendingText(second, after: unrelated, text: words, sessionID: phone.writingSessionID)),
        "M-05 never attach a caption to a replacement recording")
      check(await phone.rebasePendingText(second, after: corrected, text: words, sessionID: phone.writingSessionID),
        "M-05 review the corrected words without replacing the caption")
      check(try await eventually { phone.pending.isEmpty }, "M-05 finish photo and caption exactly once")
      let result = try await peer.record(original.id).record
      check(result.version == 5 && result.text == words && result.editableTranscript == corrected.text &&
        result.assets?.last?.sha256 == photo.sha256 && result.transcriptSourceIDs == spoken.transcriptSourceIDs,
        "M-05 successive conflicts preserve the photo, caption, and latest correction")
      phone.pause()
    }
    try await checkRepeatedCaptionComparison()

    @MainActor func checkConflictReopen(_ reopen: Bool) async throws {
      let name = reopen ? "media-before-first-transcript" : "media-before-caption"
      let cache = WorkspaceCache(root: root.appendingPathComponent(name))
      let files = ChatMediaStore(root: root.appendingPathComponent(name + "-files"))
      let store = makeStore(name, disk: WorkspaceDisk(cache: cache), files: files)
      let seeded: RecordResponse = try await peer.request(reopen ? "qa-voice-arrives" : "qa-voice-attached")
      let original = seeded.record
      let url = root.appendingPathComponent("synthetic-revision-" + name + ".png")
      try Data([0x89, 0x50, 0x4e, 0x47, 0x12]).write(to: url)
      let photo = try await store.stageEditAttachment(url, mime: "image/png", owner: owner, sessionID: store.writingSessionID)
      let slot = RecordEditDraft.Slot(owner: owner, recordID: original.id, field: .body)
      var draft = RecordEditDraft(slot: slot, base: original, text: original.text, additions: [photo], operation: UUID())
      let latest: ServiceRecord
      if reopen {
        let editor = UUID(), stamp = store.writingSessionID
        _ = try await store.openEditorDraft(in: slot, editor: editor, sessionID: stamp)
        let write = store.checkpointEditorDraft(draft, in: slot, editor: editor, sessionID: stamp, immediate: true)
        check(await write?.value == true, "M-03 checkpoint a photo without any words before ASR")
        store.pause()
        let cold = makeStore(name, disk: WorkspaceDisk(cache: cache), files: files)
        guard let saved = try await cold.openEditorDraft(in: slot, editor: UUID(), sessionID: cold.writingSessionID) else {
          throw WorkspaceError.invalidResponse
        }
        draft = saved
        latest = try await peer.record(original.id).record
        cold.pause()
      } else {
        latest = try await peer.edit(original, text: webWords).record
        store.pause()
      }
      let final = RecordEditDraft.reviewedBody(draft.text, from: draft.base, on: latest)
      check(!draft.sameBasis(as: latest) && final == latest.text && !final.isEmpty,
        "M-03 reviewing an attachment-only draft adopts the current words (\(name))")
      check(RecordEditDraft.reviewedBody(phoneWords, from: original, on: latest) == phoneWords &&
        (reopen || RecordEditDraft.reviewedBody("", from: original, on: latest) == ""),
        "M-03 a typed change, including a deliberate clear, stays explicit")
      let resumed = makeStore(name, disk: WorkspaceDisk(cache: cache), files: files)
      resumed.state?.lastVerifiedNoteAttachmentEdits = true
      resumed.state?.records = [latest]
      check(await resumed.edit(record: latest, text: final, addingMedia: draft.additions), "M-03 accept the reviewed words")
      check(try await eventually { resumed.pending.isEmpty }, "M-03 deliver the saved attachment")
      let saved = try await peer.record(original.id).record
      check(saved.text == latest.text && saved.meta?.transcript == latest.meta?.transcript && saved.assets?.last?.sha256 == photo.sha256,
        "M-03 no false human correction when a photo reaches the server")
      resumed.pause()
    }
    for reopen in [false, true] { try await checkConflictReopen(reopen) }

    @MainActor func checkConflictMedia(_ scenario: String) async throws {

      let name = "media-only-" + scenario
      let store = makeStore(name, files: ChatMediaStore(root: root.appendingPathComponent(name + "-files")))
      let document = scenario == "document", cancelled = scenario.hasSuffix("withdrawn")
      let withdrawPhoto = document || scenario.hasPrefix("duplicate") || scenario.hasPrefix("limit")
      let seed = document ? "qa-voice-document" : withdrawPhoto ? (scenario.hasPrefix("duplicate") ? "qa-voice-duplicate" : "qa-voice-limit")
        : scenario == "new-transcript" ? "qa-voice-arrives" : "qa-voice-attached"
      let seeded: RecordResponse = try await peer.request(seed)
      let initial = seeded.record
      store.state?.records = [initial]
      store.state?.lastVerifiedNoteAttachmentEdits = true
      store.syncing = true
      let url = root.appendingPathComponent("synthetic-revision-" + name + (document ? ".pdf" : ".png"))
      let bytes = document ? Data("%PDF-1.4 synthetic".utf8) : Data([0x89, 0x50, 0x4e, 0x47, 6])
      try bytes.write(to: url)
      let photo = try await store.stageEditAttachment(url, mime: document ? "application/pdf" : "image/png",
        owner: owner, sessionID: store.writingSessionID)
      let localText = scenario == "explicit-clear" ? "" : initial.text
      check(await store.edit(record: initial, text: localText, addingMedia: [photo]), "M-03 queue \(scenario) offline")
      if cancelled, let first = store.pending.first?.localRecord {
        check(await store.edit(record: first, text: first.text, removingImages: [photo.previewAsset.id]),
          "M-03 a second save already withdrew the local photo")
      }
      await store.releaseEditAttachments([photo], owner: owner)
      let latest: ServiceRecord
      if scenario == "new-transcript" || withdrawPhoto { latest = try await peer.record(initial.id).record }
      else { latest = try await peer.edit(initial, text: webWords).record }
      await Task.yield()
      store.syncing = false
      await store.flush()
      guard let local = store.pending.first?.localRecord else { throw WorkspaceError.invalidResponse }
      check(store.pendingTextEditNeedsComparison(local), "M-03 \(scenario) waits for review")
      if withdrawPhoto {
        let stamp = store.writingSessionID
        if !cancelled {
          check(!(await store.rebasePendingText(local, after: latest, text: local.text, sessionID: stamp)),
            "M-03 \(scenario) keeps invalid additions available for review")
        }
        let available = store.reviewableAdditions(local).map { $0.previewAsset.id }
        check(available == (cancelled ? [] : [photo.previewAsset.id]), "M-03 show only unconfirmed and visible files")
        check(!(await store.rebasePendingText(local, after: latest, text: local.text,
          omittingAdditions: [latest.assets!.last!.id], sessionID: stamp)), "M-03 a local omission cannot target peer media")
        let changed = scenario == "limit-edit"
        check(await store.rebasePendingText(local, after: latest, text: changed ? phoneWords : local.text,
          removingImages: document || cancelled ? [] : [photo.previewAsset.id],
          omittingAdditions: document ? [photo.previewAsset.id] : [], sessionID: stamp),
          "M-03 a person can deselect a conflicting addition before validation")
        check(try await eventually { store.pending.isEmpty }, "M-03 \(scenario) can finish without duplicating a photo")
        let result = try await peer.record(initial.id)
        check(result.record.assets == latest.assets && result.record.text == (changed ? phoneWords : latest.text)
          && result.versions?.count == (changed ? 3 : 2),
          "M-03 \(scenario) preserves every peer photo and sends only reviewed changes")
        store.pause()
        return
      }
      let reviewed = scenario == "review-caption" ? phoneWords : local.text
      check(await store.rebasePendingText(local, after: latest, text: reviewed, sessionID: store.writingSessionID),
        "M-03 confirm the attachment against \(scenario)")
      check(try await eventually { store.pending.isEmpty }, "M-03 finish \(scenario) once")
      let saved = try await peer.record(initial.id)
      let expected = scenario == "explicit-clear" || scenario == "review-caption" ? reviewed : latest.text
      check(saved.record.text == expected && saved.record.meta?.transcript == latest.meta?.transcript &&
        saved.record.assets?.last?.sha256 == photo.sha256 && saved.record.assets?.first == initial.assets?.first,
        "M-03 keep peer words and provenance unless an explicit body change was reviewed (\(scenario))")
      check(saved.versions?.dropFirst(2).first?.text == (scenario == "explicit-clear" ? "" : latest.text),
        "M-03 an intermediate photo revision must never restore stale words (\(scenario))")
      store.pause()
    }
    for scenario in ["peer-caption", "explicit-clear", "new-transcript", "review-caption", "duplicate", "limit", "limit-edit",
      "limit-withdrawn", "duplicate-withdrawn", "document"] { try await checkConflictMedia(scenario) }

    @MainActor func checkMixedOriginal(_ source: String) async throws {
      let name = "missing-" + source
      let cache = WorkspaceCache(root: root.appendingPathComponent(name))
      let store = makeStore(name, disk: WorkspaceDisk(cache: cache))
      let seeded: RecordResponse = try await peer.request(source)
      let original = seeded.record
      store.state?.records = [original]
      store.syncing = true
      check(await store.edit(record: original, text: phoneWords), "C-03 stage a \(source) edit before withdrawal")
      _ = try await control("withdraw-record/" + original.id)
      await Task.yield()
      store.syncing = false
      await store.flush()
      guard let local = store.pending.first?.localRecord else { throw WorkspaceError.invalidResponse }
      let missing = try? await store.reloadMissingOriginal(local, sessionID: store.writingSessionID)
      check(missing == nil && store.noteEditComparison(local)?.unavailable == true,
        "C-03 a second missing response keeps \(source) blocked and recoverable")
      _ = try await control("restore-record/" + original.id)
      let latest = try await peer.edit(original, text: webWords).record
      let stale = try? await store.reloadMissingOriginal(local, sessionID: UUID())
      check(stale == nil && store.pending.first?.originalUnavailable == true, "C-03 ignore an old account sheet")
      let restored = try await store.reloadMissingOriginal(local, sessionID: store.writingSessionID)
      check(restored == latest && restored.assets == original.assets && store.noteEditComparison(local)?.unavailable == false,
        "C-03 an explicit lookup shows the restored \(source) without replacing the draft")
      store.pause()
      let cold = makeStore(name, disk: WorkspaceDisk(cache: cache))
      cold.state = try await WorkspaceDisk(cache: cache).load(identity: owner)
      await cold.flush()
      let untouched = try await peer.record(original.id)
      check(cold.pending.first?.syncBlocked == true && untouched.record == latest && cold.pending.first?.localRecord == local,
        "C-03 neither relaunch nor a successful read authorizes replay")
      check(await cold.rebasePendingText(local, after: restored, text: phoneWords, sessionID: cold.writingSessionID),
        "C-03 explicit confirmation resumes the \(source) edit")
      check(try await eventually { cold.pending.isEmpty }, "C-03 the confirmed edit reaches its original")
      let saved = try await peer.record(original.id)
      check(saved.record.text == phoneWords && saved.record.assets == original.assets && saved.versions?.count == 3,
        "C-03 preserve original media and both edits exactly once")
      cold.pause()
    }
    for source in ["qa-mixed-file", "qa-voice-attached"] { try await checkMixedOriginal(source) }

    @MainActor func checkPhotoRevision(_ needsCaption: Bool, _ clearsCaption: Bool) async throws {
      let photoStore = makeStore(clearsCaption ? "photo-conflict-caption" : needsCaption ? "photo-conflict-last" : "photo-conflict-chain")
      let stamp = "2026-11-30T00:00:00Z"
      let originalCount = clearsCaption ? 1 : needsCaption ? 2 : 4
      let originals = (0..<originalCount).map { index in
        let filename = "synthetic-photo-\(index).png"
        let digest = String(repeating: index == 3 ? "0" : String(index), count: 64)
        let asset = ServiceAsset(id: UUID().uuidString.lowercased(), sha256: digest, filename: filename,
          mimeType: "image/png", sizeBytes: 12, url: nil)
        return ChatMediaDraft(owner: owner, filename: filename, fileExtension: "png", mime: "image/png",
          size: 12, sha256: digest, createdAt: stamp, timezone: "UTC", asset: asset)
      }
      let originalCaption = clearsCaption ? "Synthetic current caption" : ""
      var photoCapture = QueuedCapture(text: originalCaption, createdAt: stamp, kind: "image", asset: originals[0].asset, route: .records)
      photoCapture.recordOriginals = originals
      let photoClient = photoStore.client!
      let frozenPhoto = try photoClient.captureBody(photoCapture)
      photoCapture.frozenBody = frozenPhoto
      let createdPhoto = try await photoClient.create(photoCapture, frozenBody: frozenPhoto).record
      photoStore.state?.pending.enqueue(photoCapture)
      photoStore.syncing = true
      let firstCaption = needsCaption ? "" : "Synthetic first offline photo revision"
      let lastCaption = needsCaption ? "Synthetic caption replaces the last photo" : "Synthetic second offline photo revision"
      let localRemovals: Set<String> = clearsCaption ? [] : [originals[0].previewAsset.id]
      check(await photoStore.edit(record: photoCapture.localRecord, text: firstCaption, removingImages: localRemovals),
        "PRODUCT-03 a saved photo card can become photo-only or remove a specific local original")
      if !needsCaption, let local = photoStore.pending.first?.localRecord {
        check(local.assets?.contains(where: { $0.id == originals[3].previewAsset.id }) == true,
          "PRODUCT-03 removing one photo leaves a different original with matching bytes")
        check(await photoStore.edit(record: local, text: lastCaption, removingImages: [originals[1].previewAsset.id]),
          "PRODUCT-03 journals a second exact removal against the remaining photos")
      }
      let peerPhoto = try await photoClient.edit(createdPhoto, text: originalCaption,
        removingImages: [originals[clearsCaption ? 0 : 1].asset!.id]).record
      photoStore.syncing = false
      await photoStore.flush()
      guard let local = photoStore.pending.first?.localRecord else {
        check(false, "PRODUCT-03 keeps the conflicting photo edit local until review")
        return
      }
      let photoDelivery = photoStore.deliveryFailures[photoCapture.id] ?? photoStore.syncDeliveryIssue ?? "no error"
      check(photoStore.pendingTextEditNeedsComparison(local), "PRODUCT-03 requires explicit review after a peer removal (\(photoDelivery))")
      if needsCaption {
        check(!(await photoStore.rebasePendingText(local, after: peerPhoto, text: "", sessionID: photoStore.writingSessionID)),
          "PRODUCT-03 refuses to remove a peer version's last attachment without any text")
        check(photoStore.pendingTextEditNeedsComparison(local), "PRODUCT-03 keeps an invalid comparison editable")
      }
      photoStore.syncing = true
      check(await photoStore.rebasePendingText(local, after: peerPhoto, text: lastCaption, sessionID: photoStore.writingSessionID),
        "PRODUCT-03 explicitly replays the photo edits against the compared attachment set")
      let expected = needsCaption ? [] : Array(originals.dropFirst(2)).compactMap { $0.asset?.id }
      check(photoStore.pending.first?.textRevisions?.count == (needsCaption ? 1 : 2),
        "PRODUCT-03 reviewed text that repairs a final photo removal is queued just once")
      if let reviewed = photoStore.pending.first?.localRecord {
        check(reviewed.assets?.map(\.id) == expected, "PRODUCT-03 pending comparison shows only attachments that survive the peer and local changes")
        if needsCaption {
          check(!(await photoStore.edit(record: reviewed, text: "")),
            "PRODUCT-03 rejects clearing the caption while the compared card has no remaining photos")
        }
      } else { check(false, "PRODUCT-03 retains the reviewed photo edit until it syncs") }
      photoStore.syncing = false
      await photoStore.flush()
      check(try await eventually { photoStore.pending.isEmpty }, "PRODUCT-03 an already removed photo does not stall the outbox")
      let result = try await photoClient.record(createdPhoto.id)
      check(result.versions?.first?.assets?.map(\.id) == originals.compactMap { $0.asset?.id },
        "PRODUCT-03 the first version retains every original image")
      let history = [originalCaption, originalCaption] + (needsCaption ? [lastCaption] : [firstCaption, lastCaption])
      check(result.versions?.map(\.text) == history, "PRODUCT-03 comparison preserves every valid intermediate local caption")
      check(result.record.version == history.count && result.record.text == lastCaption && result.record.assets?.map(\.id) == expected,
        "PRODUCT-03 an explicit comparison preserves the peer version and leaves exactly the selected remaining originals")
      photoStore.pause()
    }
    for (needsCaption, clearsCaption) in [(false, false), (true, false), (true, true)] { try await checkPhotoRevision(needsCaption, clearsCaption) }

    let handoffCache = WorkspaceCache(root: root.appendingPathComponent("offline-edit-handoff"))
    let editingThroughReconnect = makeStore("offline-edit-handoff", disk: WorkspaceDisk(cache: handoffCache))
    editingThroughReconnect.syncing = true
    editingThroughReconnect.recordDraft = "Synthetic original opened before reconnect"
    check(await editingThroughReconnect.saveRecord(), "PRODUCT-01 opens a locally saved original")
    var pinnedEditor = editingThroughReconnect.pending[0].localRecord
    pinnedEditor.capturedAt = pinnedEditor.capturedAt.replacingOccurrences(of: "Z", with: ".000Z")
    editingThroughReconnect.syncing = false
    await editingThroughReconnect.flush()
    check(editingThroughReconnect.pending.isEmpty, "PRODUCT-01 can acknowledge the original with its editor open")
    let handoffText = "Synthetic draft saved after reconnect"
    check(await editingThroughReconnect.edit(record: pinnedEditor, text: handoffText),
      "PRODUCT-01 the open editor keeps its draft through create acknowledgement and time normalization")
    editingThroughReconnect.pause()
    await Task.yield()
    check(try await eventually { !editingThroughReconnect.syncing }, "PRODUCT-01 the handed-off edit stays queued when PATCH cannot connect")
    editingThroughReconnect.session = nil
    let handoffDisk = WorkspaceDisk(cache: handoffCache)
    let restoredHandoff = makeStore("offline-edit-handoff", disk: handoffDisk)
    restoredHandoff.state = try await handoffDisk.load(identity: owner)
    check(restoredHandoff.pending.first?.localRecord.text == handoffText,
      "PRODUCT-01 a second outage and relaunch preserve the editor draft after create acknowledgement")
    _ = try await control("release-offline-handoff")
    await restoredHandoff.flush()
    check(restoredHandoff.pending.isEmpty && restoredHandoff.records.first?.version == 2,
      "PRODUCT-01 a resumed handoff creates the next revision")
    let handoffAttempts = try await control("status")["capture_routes"] as! [[String: String]]
    check(handoffAttempts.filter { $0["id"] == pinnedEditor.id }.count == 1,
      "PRODUCT-01 replaying the handed-off edit never resubmits original creation")
    restoredHandoff.pause()

    let slowDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("slow")))
    let slow = makeStore("slow", disk: slowDisk)
    let ready = AsyncStream<Void>.makeStream(), release = DispatchSemaphore(value: 0)
    let blocker = Task.detached { await slowDisk.holdOfflineSave(ready: ready.continuation, release: release) }
    var iterator = ready.stream.makeAsyncIterator(); _ = await iterator.next()
    slow.recordDraft = "Synthetic uncommitted original"
    let pendingSave = Task { await slow.saveRecord() }
    while slow.pending.isEmpty { await Task.yield() }
    let uncommittedID = slow.pending[0].id
    slow.recordDraft = "Synthetic newer typing"
    let prematureFlush = Task { await slow.flush() }
    try await Task.sleep(for: .milliseconds(100))
    check(slow.deliveryStatus(uncommittedID) == "Saving on this device…", "An uncommitted original never claims a saved receipt")
    check(!(try await control("status")["attempts"] as! [String]).contains("Synthetic uncommitted original"), "Concurrent flush cannot send before local commit")
    // Hold network delivery so a subsequent upload or queue mutation cannot
    // accidentally refresh a row whose local receipt did not invalidate it.
    slow.syncing = true
    let receipt = ReceiptInvalidation()
    withObservationTracking { _ = slow.deliveryStatus(uncommittedID) } onChange: { receipt.mark() }
    release.signal(); await blocker.value
    check(await pendingSave.value, "Slow local save eventually completes")
    await prematureFlush.value
    check(slow.recordDraft == "Synthetic newer typing", "Saving preserves newer words typed during local I/O")
    check(receipt.wasInvalidated, "A local record commit invalidates its observed delivery status without network activity")
    check(slow.deliveryStatus(uncommittedID) == "Saved here · waiting to send", "Committed record status leaves Saving while network remains blocked")
    slow.syncing = false

    let chatReceiptDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("chat-receipt")))
    let chatReceiptStore = makeStore("chat-receipt", disk: chatReceiptDisk)
    chatReceiptStore.syncing = true
    let chatReady = AsyncStream<Void>.makeStream(), chatRelease = DispatchSemaphore(value: 0)
    let chatBlocker = Task.detached { await chatReceiptDisk.holdOfflineSave(ready: chatReady.continuation, release: chatRelease) }
    var chatIterator = chatReady.stream.makeAsyncIterator(); _ = await chatIterator.next()
    chatReceiptStore.messageDraft = "Synthetic observed local message receipt"
    let chatSave = Task { await chatReceiptStore.sendMessage(deliveryInBackground: true) }
    while chatReceiptStore.pendingMessages.isEmpty { await Task.yield() }
    let chatID = chatReceiptStore.pendingMessages[0].id
    let chatReceipt = ReceiptInvalidation()
    withObservationTracking { _ = chatReceiptStore.deliveryStatus(chatID) } onChange: { chatReceipt.mark() }
    chatRelease.signal(); await chatBlocker.value; await chatSave.value
    check(chatReceipt.wasInvalidated, "A local message commit invalidates its observed delivery status without network activity")
    check(chatReceiptStore.deliveryStatus(chatID) == "Saved here · waiting to send", "Committed message status leaves Saving while network remains blocked")
    chatReceiptStore.pause()

    let switchDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("switch")))
    let switching = makeStore("switch", disk: switchDisk)
    let switchReady = AsyncStream<Void>.makeStream(), switchRelease = DispatchSemaphore(value: 0)
    let switchBlocker = Task.detached { await switchDisk.holdOfflineSave(ready: switchReady.continuation, release: switchRelease) }
    var switchIterator = switchReady.stream.makeAsyncIterator(); _ = await switchIterator.next()
    switching.recordDraft = "Synthetic previous owner original"
    let oldSave = Task { await switching.saveRecord() }
    while switching.pending.isEmpty { await Task.yield() }
    // Actual sign-out rotates the callback generation while the disk actor is
    // still held. A late receipt cannot act on the next account's composer.
    await switching.logout(revoke: false)
    let nextUser = ServiceUser(id: UUID(), email: "synthetic-next-offline@example.test")
    let nextOwner = try WorkspaceIdentity(baseURL: origin, userID: nextUser.id)
    switching.session = ServiceSession(user: nextUser, accessToken: "synthetic-next")
    switching.state = CachedWorkspace(identity: nextOwner)
    switching.recordDraft = "Synthetic next owner draft"
    switchRelease.signal(); await switchBlocker.value
    check(!(await oldSave.value), "A previous account save cannot return a current-account receipt")
    check(switching.recordDraft == "Synthetic next owner draft" && switching.pending.isEmpty, "Late local save preserves next account words and queue")
    check(try await switchDisk.load(identity: owner)?.pending.items.first?.text == "Synthetic previous owner original", "Sign-out retains the previous owner's durable original")
    let nextOwnerCache = try await switchDisk.load(identity: nextOwner)
    check(nextOwnerCache == nil || (nextOwnerCache?.pending.items.isEmpty == true && nextOwnerCache?.writingDraft?.text == "Synthetic next owner draft"), "Previous save cannot transfer its obligation into the next owner's own writing cache")

    let failedPath = root.appendingPathComponent("not-a-directory")
    try Data("Synthetic disk failure".utf8).write(to: failedPath)
    let failed = makeStore("failed", disk: WorkspaceDisk(cache: WorkspaceCache(root: failedPath)))
    failed.recordDraft = "Synthetic unsaved words"
    check(!(await failed.saveRecord()), "Local storage failure returns an unsaved result")
    check(failed.recordDraft == "Synthetic unsaved words" && failed.pending.isEmpty, "Failed local save retains composer and removes unsaved obligation")
    check(!(try await control("status")["attempts"] as! [String]).contains("Synthetic unsaved words"), "Failed local save sends no network request")

    let freezeFolder = root.appendingPathComponent("freeze-checkpoint")
    let freezeBackup = root.appendingPathComponent("freeze-checkpoint-backup")
    let freezeCache = WorkspaceCache(root: freezeFolder)
    let legacyText = QueuedCapture(text: "Synthetic checkpoint original", createdAt: "2026-11-06T00:00:00Z")
    let legacyState = CachedWorkspace(identity: owner, pending: CaptureOutbox(items: [legacyText]))
    try freezeCache.save(legacyState)
    let freezing = makeStore("freeze-checkpoint", disk: WorkspaceDisk(cache: freezeCache))
    freezing.state = legacyState
    try FileManager.default.moveItem(at: freezeFolder, to: freezeBackup)
    try Data("Synthetic unavailable checkpoint storage".utf8).write(to: freezeFolder)
    await freezing.flush(); await freezing.flush()
    check(!(try await control("status")["attempts"] as! [String]).contains("Synthetic checkpoint original"), "OFFLINE-01 Neither first nor repeated flush sends an uncommitted frozen record")
    check(freezing.pending.first?.frozenBody != nil, "Failed frozen checkpoint retains its candidate in memory")
    try FileManager.default.removeItem(at: freezeFolder)
    try FileManager.default.moveItem(at: freezeBackup, to: freezeFolder)
    let defaultZone = NSTimeZone.default
    defer { NSTimeZone.default = defaultZone }
    NSTimeZone.default = TimeZone(identifier: "Pacific/Honolulu")!
    let relaunched = makeStore("freeze-checkpoint", disk: WorkspaceDisk(cache: freezeCache))
    relaunched.state = try freezeCache.load(identity: owner)
    await relaunched.flush() // The service commits once, then loses its acknowledgement.
    let committedFrozenBody = relaunched.pending.first?.frozenBody
    check(committedFrozenBody != nil && relaunched.pending.first?.syncBlocked != true, "Restored storage commits the request before the first remote attempt")
    let savedCheckpoint = try freezeCache.load(identity: owner)
    check(savedCheckpoint?.pending.items.first?.frozenBody == committedFrozenBody, "OFFLINE-02 Lost acknowledgement leaves the exact wire bytes durable")
    NSTimeZone.default = TimeZone(identifier: "Asia/Tokyo")!
    let secondLaunch = makeStore("freeze-checkpoint", disk: WorkspaceDisk(cache: freezeCache))
    secondLaunch.state = savedCheckpoint
    await secondLaunch.flush()
    check(secondLaunch.pending.isEmpty && secondLaunch.records.count == 1, "Relaunch in another timezone retries identical bytes without a duplicate or conflict")
    NSTimeZone.default = defaultZone

    let wireFolder = root.appendingPathComponent("wire-checkpoint")
    let wireBackup = root.appendingPathComponent("wire-checkpoint-backup")
    let wireCache = WorkspaceCache(root: wireFolder)
    let queuedMessage = QueuedMessage(text: "Synthetic checkpoint message", sources: [], requestAI: false, createdAt: "2026-11-06T00:00:00Z")
    let wireState = CachedWorkspace(identity: owner, pendingMessages: [queuedMessage])
    try wireCache.save(wireState)
    let wiring = makeStore("wire-checkpoint", disk: WorkspaceDisk(cache: wireCache)); wiring.state = wireState
    try FileManager.default.moveItem(at: wireFolder, to: wireBackup)
    try Data("Synthetic unavailable message checkpoint storage".utf8).write(to: wireFolder)
    await wiring.flush(); await wiring.flush()
    check(!(try await control("status")["attempts"] as! [String]).contains("Synthetic checkpoint message"), "Repeated message flush also requires its frozen body to be durable")
    check(wiring.pendingMessages.count == 1, "A failed message checkpoint retains its obligation")

    @MainActor func checkLateReceipt(_ isMessage: Bool) async throws {
      let name = isMessage ? "message-ack" : "record-ack"
      let words = isMessage ? "Synthetic ack checkpoint message" : "Synthetic ack checkpoint original"
      let ackFolder = root.appendingPathComponent(name)
      let ackBackup = root.appendingPathComponent(name + "-backup")
      let ackCache = WorkspaceCache(root: ackFolder)
      let ackStore = makeStore(name, disk: WorkspaceDisk(cache: ackCache))
      if isMessage {
        ackStore.state?.pendingMessages = [QueuedMessage(text: words, sources: [], requestAI: false, createdAt: "2026-11-06T00:00:00Z")]
      } else {
        ackStore.state?.pending.enqueue(QueuedCapture(text: words, createdAt: "2026-11-06T00:00:00Z"))
      }
      try ackCache.save(ackStore.state!)
      let draining = Task { await ackStore.flush() }
      check(try await eventually { (try await control("status")["attempts"] as! [String]).contains(words) }, "\(name) reaches the held service with a durable frozen body")
      let checkpoint = try ackCache.load(identity: owner)!
      try FileManager.default.moveItem(at: ackFolder, to: ackBackup)
      try Data("Synthetic acknowledgement checkpoint failure".utf8).write(to: ackFolder)
      _ = try await control(isMessage ? "release-message-ack" : "release-ack")
      await draining.value
      check(isMessage ? ackStore.pendingMessages.count == 1 : ackStore.pending.count == 1, "\(name) failure restores the in-memory obligation without an exclusivity crash")
      check(isMessage ? ackStore.pendingMessages[0].wireBody == checkpoint.pendingMessages[0].wireBody : ackStore.pending[0].frozenBody == checkpoint.pending.items[0].frozenBody, "\(name) rollback retains the exact durable request")
      try FileManager.default.removeItem(at: ackFolder)
      try FileManager.default.moveItem(at: ackBackup, to: ackFolder)
      await ackStore.flush()
      check(isMessage ? ackStore.pendingMessages.isEmpty && ackStore.messages.count == 1 : ackStore.pending.isEmpty && ackStore.records.count == 1, "\(name) storage recovery acknowledges the same original once")
      ackStore.pause()
    }
    for isMessage in [false, true] { try await checkLateReceipt(isMessage) }

    let mediaDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("media")))
    let mediaFiles = ChatMediaStore(root: root.appendingPathComponent("media-files"))
    let isolated = WorkspaceStore(cache: mediaDisk, chatFiles: mediaFiles)
    isolated.serverAddress = origin.absoluteString; isolated.session = store.session
    grantSyntheticProcessing(isolated)
    isolated.state = CachedWorkspace(identity: owner); isolated.aiAfterCapture = false; isolated.syncing = true
    for ext in ["m4a", "mp4"] {
      let input = root.appendingPathComponent("synthetic-original." + ext)
      let bytes = Data(("Explicitly synthetic " + ext + " bytes; no microphone, camera or ASR").utf8)
      try bytes.write(to: input)
      check(await isolated.queueMediaCapture(input, owner: owner, mime: ext == "m4a" ? "audio/mp4" : "video/mp4", id: UUID(), createdAt: "2026-11-06T00:00:00Z", timezone: "UTC"), "Offline \(ext) original queues locally")
      let queued = isolated.pending.last!
      check(try await mediaFiles.bytes(queued.localMedia!, owner: owner) == bytes, "Offline \(ext) original bytes are retained exactly")
    }
    isolated.recordDraft = "Synthetic independent text"
    check(await isolated.saveRecord(), "Independent text saves behind media")
    isolated.messageDraft = "Synthetic independent message"
    await isolated.sendMessage(deliveryInBackground: true)
    isolated.syncing = false
    await isolated.flush()
    check(isolated.records.contains { $0.text == "Synthetic independent text" }, "Failed media upload cannot block independent text")
    check(isolated.messages.contains { $0.text == "Synthetic independent message" }, "Failed record media cannot block chat")
    check(isolated.pending.count == 2, "Failed audio and video remain queued")
    check(try await mediaDisk.load(identity: owner)?.pending.items.count == 2, "Failed originals remain durable after other items sync")
    let legacyRecovery = makeStore("legacy-recovery")
    legacyRecovery.syncing = true
    for ext in ["m4a", "mp4"] {
      let kind = ext == "m4a" ? "audio" : "video"
      let oldAsset = ServiceAsset(id: UUID().uuidString.lowercased(), filename: "synthetic-existing." + ext,
        mimeType: kind + "/mp4", userID: user.id.uuidString.lowercased())
      let oldCapture = QueuedCapture(text: "Synthetic retained " + kind + " caption", createdAt: "2026-11-05T00:00:00Z",
        kind: kind, asset: oldAsset, transcriptProvider: ext == "m4a" ? "synthetic-existing-provider" : nil, timezone: "UTC")
      let oldBody = try legacyRecovery.client!.captureBody(oldCapture)
      let original = root.appendingPathComponent("synthetic-original." + ext)
      check(await legacyRecovery.queueMediaCapture(original, owner: owner, mime: kind + "/mp4", id: oldCapture.id,
        createdAt: oldCapture.createdAt, timezone: "UTC", transcribe: true,
        recoveredCapture: oldCapture, recoveredBody: oldBody), "Legacy \(kind) recovery returns a local receipt")
      let adopted = legacyRecovery.pending.last!
      check(adopted.id == oldCapture.id && adopted.asset == oldAsset && adopted.frozenBody == oldBody && adopted.text == oldCapture.text,
        "Legacy \(kind) recovery preserves its capture, asset, caption and exact request")
      check(adopted.localMedia?.transcribeOnSend == false, "Legacy \(kind) recovery never requests new ASR")
    }
    await Task.yield() // The queued background attempts see the local exclusion.
    legacyRecovery.syncing = false
    let beforeLegacyUploads = (try await control("status")["upload_attempts"] as! [String]).count
    await legacyRecovery.flush()
    check(legacyRecovery.pending.isEmpty && legacyRecovery.records.count == 2, "Legacy media sync through the normal durable drain")
    check((try await control("status")["upload_attempts"] as! [String]).count == beforeLegacyUploads, "Existing legacy assets are reused without a duplicate upload")
    let mediaUploadIDs = Set(isolated.pending.compactMap { $0.localMedia?.id.uuidString.lowercased() })
    let blockedUploadKeys = (try await control("status")["upload_keys"] as! [String]).filter { mediaUploadIDs.contains($0) }
    await isolated.flush()
    check((try await control("status")["upload_keys"] as! [String]).filter { mediaUploadIDs.contains($0) }.count == blockedUploadKeys.count, "Automatic drains do not repeat confirmed permanent media rejection")

    let timeoutCache = WorkspaceCache(root: root.appendingPathComponent("timeout"))
    let timeoutStore = makeStore("timeout", disk: WorkspaceDisk(cache: timeoutCache))
    timeoutStore.syncing = true
    let long = UUID(), short = UUID()
    for (id, name, length) in [(long, "long", 65_536), (short, "short", 512)] {
      let file = root.appendingPathComponent("synthetic-timeout-" + name + ".m4a")
      try Data(repeating: 5, count: length).write(to: file)
      check(await timeoutStore.queueMediaCapture(file, owner: owner, mime: "audio/mp4", id: id,
        createdAt: "2026-11-06T00:00:00Z", timezone: "UTC", transcribe: false),
        "N-06 independent recordings get individual durable keys")
    }
    let originalsForTimeout = timeoutStore.pending.compactMap(\.localMedia)
    let timeoutKeys = originalsForTimeout.map { $0.id.uuidString.lowercased() }
    timeoutStore.recordDraft = "Synthetic independent text after media timeout"
    check(await timeoutStore.saveRecord(), "N-06 the later text saves locally")
    await Task.yield()
    timeoutStore.syncing = false
    await timeoutStore.flush()
    check(timeoutStore.pending.map(\.id) == [long] && timeoutStore.pending.first?.syncBlocked != true &&
      timeoutStore.records.contains { $0.id == short.uuidString.lowercased() } &&
      timeoutStore.records.contains { $0.text == "Synthetic independent text after media timeout" },
      "N-06 a timed out transfer yields to the next recording and independent text")
    let timeoutAttempts = try await control("status")["upload_keys"] as! [String]
    check(timeoutAttempts.filter { timeoutKeys.contains($0) } == timeoutKeys && timeoutStore.syncDeliveryIssue != nil,
      "N-06 the failed media stays visible without another automatic attempt during this pass")
    timeoutStore.pause()
    timeoutStore.session = nil
    let timeoutRecovery = makeStore("timeout", disk: WorkspaceDisk(cache: timeoutCache))
    timeoutRecovery.state = try await WorkspaceDisk(cache: timeoutCache).load(identity: owner)
    let savedKeys = try await control("resume-interrupted")
    await timeoutRecovery.flush()
    let recoveryAttempts = try await control("status")["upload_keys"] as! [String]
    check(savedKeys["receipts"] as? Int == 2 && timeoutRecovery.pending.isEmpty &&
      recoveryAttempts.filter { timeoutKeys.contains($0) } == timeoutKeys + Array(timeoutKeys.prefix(1)) &&
      timeoutRecovery.records.filter { $0.id == long.uuidString.lowercased() }.count == 1 &&
      timeoutRecovery.records.first { $0.id == long.uuidString.lowercased() }?.assets?.first?.sha256 == originalsForTimeout.first?.sha256,
      "N-07 relaunch reuses the exact key and bytes after the original was stored but the receipt was lost")
    timeoutRecovery.pause()

    @MainActor func checkInterruptedResume() async throws {
      let folder = root.appendingPathComponent("interrupted-voice-resume")
      let cache = WorkspaceCache(root: folder)
      let disk = WorkspaceDisk(cache: cache)
      let files = ChatMediaStore(root: root.appendingPathComponent("interrupted-voice-original"))
      let source = root.appendingPathComponent("synthetic-caption-interrupted.m4a")
      try Data(repeating: 21, count: 8192).write(to: source)
      let media = try await files.stage(source, owner: owner, mime: "audio/mp4")
      var capture = QueuedCapture(text: "", createdAt: "2026-12-26T11:22:00Z", kind: "audio", localMedia: media)
      capture.heldVoiceDraft = true
      capture.syncBlocked = true
      let initial = CachedWorkspace(identity: owner, pending: CaptureOutbox(items: [capture]))
      try await disk.save(initial, revision: 1)
      var concurrent = initial
      concurrent.pending.items[0].heldVoiceDraft = nil
      concurrent.pending.items[0].syncBlocked = nil
      let token = UUID()
      let decisions = [token: UncommittedWorkspaceDecision.voiceHold(id: capture.id, held: true, blocked: true)]
      // A failing release followed by a successful unrelated save of the
      // same in-memory snapshot must not grant permission on next launch.
      let file = folder.appendingPathComponent(owner.storageKey + ".json")
      let backup = folder.appendingPathComponent("original")
      try FileManager.default.moveItem(at: file, to: backup)
      try FileManager.default.createDirectory(at: file, withIntermediateDirectories: false)
      do {
        try await disk.save(concurrent, revision: 2, decisions: decisions, confirming: token)
        check(false, "D-01 the release write must fail")
      } catch {}
      try FileManager.default.removeItem(at: file)
      try FileManager.default.moveItem(at: backup, to: file)
      concurrent.syncCursor = "17"
      try await disk.save(concurrent, revision: 3, decisions: decisions)
      let reopened = makeStore("interrupted-voice", disk: WorkspaceDisk(cache: cache), files: files)
      reopened.state = try cache.load(identity: owner)
      await reopened.flush()
      check(reopened.state?.syncCursor == "17" && reopened.pending.first?.isHeldVoiceDraft == true,
        "D-01 concurrent sync commits while the failed resume stays held after relaunch")
      let sent = try await control("voice-draft-requests")["uploads"] as! [String]
      check(!sent.contains(media.id.uuidString.lowercased()), "D-01 no original leaves after a failed release")
      let retry = UUID()
      let retrying = [retry: UncommittedWorkspaceDecision.voiceHold(id: capture.id, held: true, blocked: true)]
      try await disk.save(concurrent, revision: 4, decisions: retrying, confirming: retry)
      try await disk.save(concurrent, revision: 5, decisions: retrying)
      check(try cache.load(identity: owner)?.pending.items.first?.isHeldVoiceDraft == false,
        "D-01 a successful resume survives the same concurrent save")
      reopened.pause()
    }
    try await checkInterruptedResume()

    @MainActor func checkReturnToDraft(duringUpload: Bool) async throws {
      let id = UUID(), nextID = UUID()
      let name = duringUpload ? "synthetic-caption-in-flight" : "synthetic-caption-before-sync"
      let cache = WorkspaceCache(root: root.appendingPathComponent(name))
      let files = ChatMediaStore(root: root.appendingPathComponent(name + "-files"))
      let phone = makeStore(name, disk: WorkspaceDisk(cache: cache), files: files)
      let config = ServiceConfig(auth: .init(mode: "server", providers: [:]),
        capabilities: .init(ai: true, voice: true, sync: true), voice: .init(provider: "doubao", recordTranscript: true))
      phone.config = config
      phone.syncing = true
      let url = root.appendingPathComponent(name + ".m4a")
      let original = Data(repeating: 41, count: 17_000)
      try original.write(to: url)
      check(await phone.queueMediaCapture(url, owner: owner, mime: "audio/mp4", id: id,
        createdAt: "2026-12-26T11:22:00Z", timezone: "UTC", transcribe: true, duration: 445),
        "D-01 commit the recording with its original transcription preference")
      let next = root.appendingPathComponent("synthetic-caption-next-" + name + ".m4a")
      try Data(repeating: 42, count: 512).write(to: next)
      check(await phone.queueMediaCapture(next, owner: owner, mime: "audio/mp4", id: nextID,
        createdAt: "2026-12-26T11:24:00Z", timezone: "UTC", transcribe: false), "D-02 queue another original")
      guard let item = phone.pending.first, let media = item.localMedia else { throw WorkspaceError.invalidResponse }
      let record = item.recordID, key = media.id.uuidString.lowercased()
      let baseline = try await control("voice-draft-requests")["speech"] as! [String]
      let epoch = phone.writingSessionID
      await Task.yield()
      let upload: Task<Void, Never>?
      if duringUpload {
        phone.syncing = false
        upload = Task { await phone.flush() }
        check(try await eventually {
          let sent = try await control("voice-draft-requests")["uploads"] as! [String]
          return sent.contains(key)
        }, "D-02 hold the file receipt after the server has the bytes")
      } else { upload = nil }
      check(!(await phone.setVoiceHold(true, capture: item, sessionID: UUID())), "D-01 stale account actions cannot change delivery")
      check(await phone.setVoiceHold(true, capture: item, sessionID: epoch), "D-01 return to draft before note creation")
      if let upload {
        _ = try await control("release-voice-draft")
        await upload.value
      } else {
        phone.syncing = false
        await phone.flush()
      }
      check(try await eventually { !phone.syncing && phone.pending.count == 1 }, "D-02 the next recording can sync")
      guard let draft = phone.pending.first, draft.id == id else { throw WorkspaceError.invalidResponse }
      check(draft.isHeldVoiceDraft && !phone.canRetryCapture(draft) && phone.savedPendingCount == 0 &&
        !phone.hasSyncNoteIssue && phone.syncNoteItems.isEmpty, "D-01 a draft does not show as a sync failure or retry")
      let words = "Synthetic recording\n晚风"
      check(await phone.edit(record: draft.localRecord, text: words), "D-01 keep writing in the draft")
      await phone.retryCapture(id)
      phone.pause()
      let resumed = makeStore(name, disk: WorkspaceDisk(cache: cache), files: files)
      resumed.state = try cache.load(identity: owner)
      resumed.config = config
      await resumed.flush()
      let requests = try await control("voice-draft-requests")
      let creates = requests["created"] as! [String]
      let count = (requests["uploads"] as! [String]).filter { $0 == key }.count
      check(!creates.contains(record) && creates.contains(nextID.uuidString.lowercased()) &&
        requests["speech"] as? [String] == baseline && count == (duringUpload ? 1 : 0),
        "D-02 late file success, retry, and reopen cannot create the note or start speech")
      guard let saved = resumed.localFeedCaptures.first else { throw WorkspaceError.invalidResponse }
      check(saved.isHeldVoiceDraft && saved.localRecord.text == words && saved.localMedia?.transcribeOnSend == true,
        "D-01 relaunch keeps the draft, caption and earlier choice")
      check(try await files.bytes(media, owner: owner) == original, "D-01 a draft retains all playable bytes")
      check(await resumed.setVoiceHold(false, capture: saved, sessionID: resumed.writingSessionID),
        "D-01 explicitly resume one recording")
      check(try await eventually { resumed.pending.isEmpty && !resumed.syncing }, "D-01 resume to completion")
      let after = try await control("voice-draft-requests")
      let delivered = resumed.records.first { $0.id == record }
      check((after["created"] as! [String]).filter { $0 == record }.count == 1 &&
        (after["speech"] as! [String]).count == baseline.count + 1 &&
        delivered?.text == words && delivered?.editableTranscript == "Synthetic spoken words" &&
        delivered?.assets?.first?.sha256 == media.sha256, "D-02 restore exactly one original, caption and transcription")
      check(!(await resumed.setVoiceHold(true, capture: item, sessionID: resumed.writingSessionID)),
        "D-02 a stale action cannot withdraw an acknowledged note")
      resumed.pause()
    }
    try await checkReturnToDraft(duringUpload: false)
    try await checkReturnToDraft(duringUpload: true)

    @MainActor func checkCaptionBeforeSpeech(_ wantsSpeech: Bool, writingDuringSync: Bool = false) async throws {
      let id = UUID()
      let name = "synthetic-caption-" + id.uuidString
      let cache = WorkspaceCache(root: root.appendingPathComponent(name))
      let files = ChatMediaStore(root: root.appendingPathComponent(name + "-files"))
      let phone = makeStore(name, disk: WorkspaceDisk(cache: cache), files: files)
      let source = root.appendingPathComponent(name + ".m4a")
      let bytes = Data(repeating: 19, count: 4096)
      try bytes.write(to: source)
      phone.aiAfterCapture = true
      phone.config = ServiceConfig(auth: .init(mode: "server", providers: [:]),
        capabilities: .init(ai: true, voice: true, sync: true), voice: .init(provider: "doubao", recordTranscript: true))
      phone.syncing = true
      check(await phone.queueMediaCapture(source, owner: owner, mime: "audio/mp4", id: id,
        createdAt: "2026-12-26T11:22:00Z", timezone: "UTC", transcribe: wantsSpeech, duration: 445),
        "M-05 the original and speech choice are saved on this device")
      try FileManager.default.removeItem(at: source)
      guard let capture = phone.localFeedCaptures.first, let media = capture.localMedia else {
        check(false, "M-05 local audio must appear in the feed"); return
      }
      let original = capture.localRecord
      let first = "Synthetic north pier"
      let final = "Synthetic north pier\n海边 #路上"
      check(original.text.isEmpty && original.hasOriginalAudio && phone.canEditPendingRecord(capture),
        "M-05 a pending recording accepts a caption without waiting for recognition")
      if !writingDuringSync {
        check(await phone.edit(record: original, text: first), "M-05 first caption is durable")
        let updated = phone.recordForEditing(original)
        check(updated.text == first && updated.version == 0, "M-05 reopening uses the most recent local caption")
        check(await phone.edit(record: updated, text: final), "M-05 a second offline edit is durable")
        check(!(await phone.edit(record: original, text: "Older editor")), "M-05 stale captions cannot overwrite newer work")
      }
      phone.pause()
      let resumed = makeStore(name, disk: WorkspaceDisk(cache: cache), files: files)
      resumed.state = try cache.load(identity: owner)
      resumed.config = ServiceConfig(auth: .init(mode: "server", providers: [:]),
        capabilities: .init(ai: true, voice: true, sync: true), voice: .init(provider: "doubao", recordTranscript: true))
      if writingDuringSync {
        let slot = RecordEditDraft.Slot(owner: owner, recordID: original.id, field: .body)
        _ = try await resumed.openEditorDraft(in: slot, editor: UUID(), sessionID: resumed.writingSessionID)
      } else {
        check(resumed.localFeedCaptures.first?.localRecord.text == final &&
          resumed.pending.first?.localMedia?.transcribeOnSend == wantsSpeech,
          "M-05 relaunch retains the latest caption and does not opt into speech")
      }
      check(try await files.bytes(media, owner: owner) == bytes, "M-05 both edits keep the playable original")
      await resumed.flush()
      if writingDuringSync {
        check(resumed.records.first?.text == "" && resumed.records.first?.editableTranscript == "Synthetic spoken words",
          "M-05 late recognition cannot claim the body while the caption editor is open")
        check(await resumed.edit(record: original, text: final), "M-05 finish typing after the original is acknowledged")
        await resumed.flush()
        check(try await eventually { resumed.pending.isEmpty && !resumed.syncing }, "M-05 finish the late caption")
      }
      guard let saved = resumed.records.first(where: { $0.id == original.id }) else {
        check(false, "M-05 reconnect confirms the recording"); return
      }
      check(resumed.pending.isEmpty && saved.text == final && saved.version == (writingDuringSync ? 2 : 3),
        "M-05 both handwriting and original receipt survive the handoff")
      if !writingDuringSync {
        let replies = try await control("status")["feedback_record_ids"] as! [String]
        check(!replies.contains(original.id) && resumed.state?.recordFeedbackQueue?[original.id] == nil,
          "G-04 edited captions do not schedule creation-only replies, even with automatic replies on")
      }
      check(saved.assets?.count == 1 && saved.assets?.first?.sha256 == media.sha256 &&
        saved.meta?.textLayer == "original_text" && !saved.bodyIsDerivedTranscript,
        "M-05 the caption is independent from the original audio")
      if wantsSpeech {
        check(saved.editableTranscript == "Synthetic spoken words" && saved.meta?.transcript?.edited != true &&
          saved.meta?.transcript?.originalAssetID == saved.assets?.first?.id,
          "M-05 recognition stays attached to its recording without replacing either version of the caption")
      } else {
        check(saved.meta?.transcript == nil && resumed.state?.pendingTranscriptions?.isEmpty != false,
          "M-05 writing does not start a new transcription")
      }
      resumed.pause()
    }
    try await checkCaptionBeforeSpeech(false)
    try await checkCaptionBeforeSpeech(true)
    try await checkCaptionBeforeSpeech(true, writingDuringSync: true)

    @MainActor func checkTwinRecordings() async throws {
      let cache = WorkspaceCache(root: root.appendingPathComponent("twin-cache"))
      let disk = WorkspaceDisk(cache: cache)
      let files = ChatMediaStore(root: root.appendingPathComponent("twin-files"))
      let phone = makeStore("twin", disk: disk, files: files)
      let ids = [UUID(), UUID()]
      let stamp = "2026-12-26T11:22:00Z"
      let source = root.appendingPathComponent("synthetic-twin-take.m4a")
      let original = Data(repeating: 15, count: 1024)
      try original.write(to: source)
      phone.syncing = true
      for id in ids + ids {
        check(await phone.queueMediaCapture(source, owner: owner, mime: "audio/mp4", id: id,
          createdAt: stamp, timezone: "UTC", transcribe: false), "V-10 originals and their retries have durable receipts")
      }
      let staged = phone.pending.compactMap(\.localMedia)
      check(phone.pending.map(\.id) == ids && staged.count == 2 && Set(staged.map(\.id)).count == 2 &&
        Set(staged.map(\.sha256)).count == 1, "V-10 equal bytes never collapse deliberate recordings")
      phone.pause()
      try FileManager.default.removeItem(at: source)
      let reopened = makeStore("twin", disk: disk, files: files)
      reopened.state = try await disk.load(identity: owner)
      check(reopened.pending.map(\.id) == ids && reopened.pending.compactMap(\.localMedia) == staged,
        "V-10 both independent copies survive a cold offline launch")
      for draft in staged {
        check(try await files.bytes(draft, owner: owner) == original, "V-10 the full recording remains readable")
      }
      await reopened.flush()
      let recordIDs = ids.map { $0.uuidString.lowercased() }
      let delivered = reopened.records
      check(reopened.pending.isEmpty && delivered.count == 2 &&
        delivered.map(\.id) == recordIDs.sorted(by: >) && delivered.allSatisfy { $0.capturedAt == stamp },
        "V-10 same-second records retain their identities, timestamp and stable tie order after upload")
      let receipts = try await control("status")
      let keys = staged.map { $0.id.uuidString.lowercased() }
      let attempts = (receipts["capture_routes"] as! [[String: String]]).filter { recordIDs.contains($0["id"] ?? "") }
      check((receipts["upload_keys"] as! [String]).filter { keys.contains($0) } == keys &&
        attempts.compactMap { $0["key"] } == recordIDs, "V-10 send exactly two independent files and saves")
      reopened.pause()
      let cold = makeStore("twin", disk: disk, files: files)
      cold.state = try await disk.load(identity: owner)
      let epoch = cold.writingSessionID
      cold.networkPathChanged(available: false, epoch: epoch)
      guard cold.state?.savedNoteAudio?.count == 2, let a = cold.records.first(where: { $0.id == recordIDs[0] }),
        let b = cold.records.first(where: { $0.id == recordIDs[1] }),
        let first = a.assets?.first, let second = b.assets?.first else { throw WorkspaceError.invalidResponse }
      let preview = await cold.savedAudioPreview(recordID: a.id, asset: first, owner: owner, session: epoch)
      let other = await cold.savedAudioPreview(recordID: b.id, asset: second, owner: owner, session: epoch)
      check(cold.networkPathOffline && preview != nil && other != nil && preview?.file != other?.file,
        "S-07 reconnect followed by offline relaunch recovers the two exact staged originals")
      check(preview?.matches(session: epoch, owner: owner, recordID: a.id, asset: first) == true &&
        preview?.matches(session: epoch, owner: owner, recordID: a.id, asset: second) == false,
        "S-07 a retained recording cannot be substituted for a different asset with equal bytes")
      check(await cold.savedAudioPreview(recordID: a.id, asset: second, owner: owner, session: epoch) == nil,
        "S-07 another card's recording never resolves through an equal hash")
      check(await cold.savedAudioPreview(recordID: a.id, asset: first, owner: owner, session: UUID()) == nil,
        "S-07 an old session cannot reopen a local file")
      let stranger = try WorkspaceIdentity(baseURL: origin, userID: UUID())
      check(await cold.savedAudioPreview(recordID: a.id, asset: first, owner: stranger, session: epoch) == nil,
        "S-07 a different login cannot resolve a retained recording")
      if let preview {
        try Data(repeating: 16, count: original.count).write(to: preview.file)
        check(await cold.savedAudioPreview(recordID: a.id, asset: first, owner: owner, session: epoch) == nil,
          "S-07 equal length is insufficient after a local file changes")
        try original.write(to: preview.file)
        cold.state?.records.removeAll { $0.id == a.id }
        check(await cold.savedAudioPreview(recordID: a.id, asset: first, owner: owner, session: epoch) == nil,
          "S-07 a locator is not an access grant after the record disappears")
      }
      cold.pause()
    }
    try await checkTwinRecordings()

    @MainActor func checkLegacyOriginal() async throws {
      let legacyRoot = root.appendingPathComponent("legacy-originals")
      let linked = AudioDraftStore(root: legacyRoot.appendingPathComponent("Tormie-Account-Audio"))
      let draft = try linked.begin(identity: owner)
      let source = try linked.audioURL(identity: owner, draft: draft)
      try Data(repeating: 17, count: 4096).write(to: source)
      try linked.finish(identity: owner, id: draft.id)
      let files = ChatMediaStore(root: root.appendingPathComponent("legacy-originals-staged"), originalsRoot: legacyRoot)
      let staged = try await files.stage(source, owner: owner, mime: "audio/mp4")
      let id = draft.id.uuidString.lowercased()
      let note = ServiceRecord(id: id, text: "", kind: "audio", capturedAt: draft.createdAt, version: 1, assets: [staged.previewAsset])
      let phone = makeStore("legacy-playback", files: files)
      phone.state?.records = [note]
      let epoch = phone.writingSessionID
      check(await phone.savedAudioPreview(recordID: id, asset: staged.previewAsset, owner: owner, session: epoch) == nil,
        "S-06 an older unlinked draft is not a synced recording")
      try linked.confirmLinked(identity: owner, id: draft.id, recordID: id)
      let local = await phone.savedAudioPreview(recordID: id, asset: staged.previewAsset, owner: owner, session: epoch)
      check(local?.file == source, "S-07 pre-upgrade recordings can use the verified linked original")
      phone.pause()
    }
    try await checkLegacyOriginal()

    // Keep one HTTP upload open through both a failed text request and the
    // network transition. Neither a new pass nor a poll may be required.
    @MainActor func checkIndependentDelivery() async throws {
      let queue = makeStore("interleaved-notes")
      let epoch = queue.connectionOwnerEpoch!
      queue.syncing = true
      let firstID = UUID(), lastID = UUID()
      let words = "Synthetic short note between recordings"
      for (id, name, count, date) in [(firstID, "long", 65_536, "2026-11-06T00:00:00Z"),
          (lastID, "short", 512, "2026-11-06T00:02:00Z")] {
        let url = root.appendingPathComponent("synthetic-interleaved-\(name).m4a")
        try Data(repeating: 6, count: count).write(to: url)
        check(await queue.queueMediaCapture(url, owner: owner, mime: "audio/mp4", id: id,
          createdAt: date, timezone: "UTC", transcribe: false), "V-09 each recording commits independently")
        if id == firstID {
          queue.recordDraft = words
          check(await queue.saveRecord(), "V-09 writing between recordings needs no network")
        }
      }
      var original = queue.pending
      let keys = original.compactMap { $0.localMedia?.id.uuidString.lowercased() }
      let text = original.first { $0.text == words }!
      await Task.yield()
      queue.syncing = false
      queue.networkPathChanged(available: false, epoch: epoch)
      let draining = Task { await queue.flush() }
      check(try await eventually {
        let attempted = try await control("status")["upload_keys"] as! [String]
        return queue.syncDeliveryIssue != nil && queue.canRetryCapture(text) &&
          attempted.filter { keys.contains($0) } == Array(keys.prefix(1))
      }, "V-09 the failed text lane settles while the first recording is still uploading")
      let nextWords = "Synthetic second short note"
      queue.recordDraft = nextWords
      check(await queue.saveRecord(), "V-09 another note commits while the text lane awaits reconnection")
      original = queue.pending
      let following = original.first { $0.text == nextWords }!
      _ = try await control("reconnect-text")
      queue.networkPathChanged(available: true, epoch: UUID())
      await queue.flush()
      check(queue.records.isEmpty, "V-09 unrelated wake-ups cannot replay a failed note")
      queue.networkPathChanged(available: true, epoch: epoch)
      queue.networkPathChanged(available: true, epoch: epoch)
      check(try await eventually {
        let attempts = try await control("status")["attempts"] as! [String]
        return attempts.contains(nextWords) && queue.records.first?.id == text.recordID &&
          queue.pending.map(\.id) == [firstID, lastID, following.id]
      },
        "V-09 reconnection delivers short text while both recordings remain pending")
      queue.networkPathChanged(available: false, epoch: epoch)
      queue.networkPathChanged(available: true, epoch: epoch)
      _ = try await control("release-next-note")
      check(try await eventually {
        (try await control("status")["attempts"] as! [String]).filter { $0 == nextWords }.count == 2
      }, "V-09 the interrupted second note resumes before the held recording")
      queue.networkPathChanged(available: false, epoch: epoch)
      queue.networkPathChanged(available: true, epoch: epoch)
      queue.networkPathChanged(available: true, epoch: epoch)
      _ = try await control("release-next-retry")
      check(try await eventually {
        queue.records.contains { $0.id == following.recordID } && queue.pending.map(\.id) == [firstID, lastID]
      }, "V-09 the second note owns its own recovery event even within the same drain")
      _ = try await control("release-long-upload")
      await draining.value
      check(try await eventually { !queue.syncing && queue.pending.isEmpty }, "V-09 the audio queue finishes without a manual retry")
      let receipts = try await control("status")
      check((receipts["upload_keys"] as! [String]).filter { keys.contains($0) } == keys &&
        (receipts["attempts"] as! [String]).filter { $0 == words }.count == 2 &&
        (receipts["attempts"] as! [String]).filter { $0 == nextWords }.count == 3,
        "V-09 no duplicate uploads or retries after a repeated path event")
      check(queue.records.count == 4 && queue.syncDeliveryIssue == nil && original.allSatisfy { item in
        queue.records.contains { $0.id == item.recordID && $0.capturedAt == item.createdAt }
      }, "V-09 each original retains its capture time and recovery clears the obsolete error")
      queue.pause()
    }
    try await checkIndependentDelivery()

    @MainActor func checkReappearingFiles() async throws {
      let recovery = WorkspaceCache(root: root.appendingPathComponent("read-again"))
      let files = ChatMediaStore(root: root.appendingPathComponent("read-again-files"))
      let first = makeStore("read-again", disk: WorkspaceDisk(cache: recovery), files: files)
      first.syncing = true
      let id = UUID(), rejectedID = UUID(), laterID = UUID()
      let bytes = Data(repeating: 42, count: 400)
      for (captureID, name) in [(id, "reappeared-first"), (rejectedID, "deny"), (laterID, "reappeared-later")] {
        let input = root.appendingPathComponent("synthetic-\(name).m4a")
        try bytes.write(to: input)
        check(await first.queueMediaCapture(input, owner: owner, mime: "audio/mp4", id: captureID,
          createdAt: "2026-11-06T00:00:00Z", timezone: "UTC", transcribe: false),
          "S-08 the saved recording owns a durable local original")
      }
      let original = first.pending[0].localMedia!
      let denied = first.pending[1].localMedia!
      let file = try await files.url(original, owner: owner)
      try FileManager.default.removeItem(at: file)
      first.recordDraft = "Synthetic text while the recording cannot be read"
      check(await first.saveRecord(), "S-08 a missing recording does not prevent writing")
      await Task.yield()
      first.syncing = false
      await first.flush()
      check(first.pending.map(\.id) == [id, rejectedID] && first.pending.allSatisfy { $0.syncBlocked == true } &&
        first.records.contains { $0.id == laterID.uuidString.lowercased() } &&
        first.records.contains { $0.text == "Synthetic text while the recording cannot be read" },
        "S-08 another recording and text pass the unreadable original and the server rejection")
      check(first.deliveryFailures[id]?.contains(file.lastPathComponent) == false &&
        first.deliveryFailures[id]?.contains(original.id.uuidString.lowercased()) == false,
        "S-08 the failure summary does not expose a device filename or media identifier")
      first.pause()
      let resumed = makeStore("read-again", disk: WorkspaceDisk(cache: recovery), files: files)
      resumed.state = try await WorkspaceDisk(cache: recovery).load(identity: owner)
      try Data(repeating: 43, count: bytes.count).write(to: file)
      check((try? await resumed.pendingAudioURL(id)) == nil && resumed.pending.first?.syncBlocked == true,
        "S-08 matching size alone never releases a recording")
      _ = try await resumed.pendingAudioURL(rejectedID)
      check(resumed.pending.last?.syncBlocked == true,
        "S-08 opening a playable file never clears a service rejection")
      try bytes.write(to: file, options: .atomic)
      // This isolated observer never starts polling. Unlike an app with a
      // live timer, a transport attempt here could only come from the read.
      let observer = makeStore("read-only-reopen", files: files)
      observer.state = resumed.state
      let beforeOpen = try await control("status")["upload_keys"] as! [String]
      let opened = try await observer.pendingAudioURL(id)
      let afterOpen = try await control("status")["upload_keys"] as! [String]
      check(opened == file && beforeOpen == afterOpen && !observer.syncing &&
        observer.pending.first?.syncBlocked != true && observer.pending.last?.syncBlocked == true,
        "S-08 verifying a recording enables normal delivery but never starts an upload by itself")
      observer.pause()
      let epoch = resumed.connectionOwnerEpoch!
      resumed.networkPathChanged(available: false, epoch: epoch)
      resumed.networkPathChanged(available: true, epoch: UUID())
      check(resumed.pending.first?.syncBlocked == true, "S-08 an obsolete network event cannot repair this owner's queue")
      resumed.networkPathChanged(available: true, epoch: epoch)
      resumed.networkPathChanged(available: true, epoch: epoch)
      check(try await eventually { resumed.pending.map(\.id) == [rejectedID] && !resumed.syncing },
        "S-08 a reappearing original recovers on reconnect even when the card is offscreen")
      let uploads = try await control("status")["upload_keys"] as! [String]
      check(uploads.filter { $0 == original.id.uuidString.lowercased() }.count == 1 &&
        uploads.filter { $0 == denied.id.uuidString.lowercased() }.count == 1 &&
        resumed.records.first { $0.id == id.uuidString.lowercased() }?.assets?.first?.sha256 == original.sha256,
        "S-08 only the restored recording is sent, once, with its saved identity and checksum")
      resumed.pause()
    }
    try await checkReappearingFiles()

    let outage = makeStore("outage")
    let outageInput = root.appendingPathComponent("synthetic-outage.m4a")
    try Data("Synthetic unavailable upload".utf8).write(to: outageInput)
    outage.syncing = true
    let outageIDs = [UUID(), UUID()]
    for id in outageIDs {
      check(await outage.queueMediaCapture(outageInput, owner: owner, mime: "audio/mp4", id: id,
        createdAt: "2026-11-06T00:00:00Z", timezone: "UTC"), "Both media items have durable receipts")
    }
    let uploadIDs = outage.pending.compactMap { $0.localMedia?.id.uuidString.lowercased() }
    outage.recordDraft = "Synthetic later outage text"; _ = await outage.saveRecord()
    outage.messageDraft = "Synthetic later outage message"; await outage.sendMessage(deliveryInBackground: true)
    outage.syncing = false; await outage.flush()
    // Only /assets returns 503. The fixture continues accepting /records and /messages.
    check(outage.pending.map(\.id) == outageIDs && outage.syncDeliveryIssue != nil, "A media outage preserves its queue and retry status")
    let attempted = try await control("status")["upload_keys"] as! [String]
    check(uploadIDs.count == 2 && attempted.filter { uploadIDs.contains($0) } == [uploadIDs[0]],
      "A 503 does not retry the same media or skip its head")
    check(outage.records.contains { $0.text == "Synthetic later outage text" }
      && outage.messages.contains { $0.text == "Synthetic later outage message" } && outage.pendingMessages.isEmpty,
      "An unavailable media endpoint cannot stall unrelated notes and chat")

    // A transient error must not leave a recording without a recovery action.
    await outage.retryCapture(outageIDs[0])
    let manualAttempts = try await control("status")["upload_keys"] as! [String]
    check(manualAttempts.filter { uploadIDs.contains($0) } == [uploadIDs[0], uploadIDs[0]],
      "Retrying a waiting recording attempts its original upload key once, preserving media order")
    check(outage.captureWaitReason(outage.pending[0]) == .service && outage.lastCaptureAttempt[outageIDs[0]] != nil,
      "A retryable server outage has a visible reason and an attempt time")
    check(!outage.canRetryCapture(outage.pending[1]) && outage.captureWaitReason(outage.pending[1]) == .earlierCapture,
      "A recording behind another upload never offers a retry that would send a different recording")
    let localAudio = try await outage.pendingAudioURL(outageIDs[0])
    let expectedAudio = try Data(contentsOf: outageInput)
    check(try Data(contentsOf: localAudio) == expectedAudio,
      "U-02 a failed retry leaves a verified, exportable copy of the original")
    check((try? await outage.pendingAudioURL(UUID())) == nil,
      "U-02 an unrelated ID cannot resolve a pending original")
    try Data(repeating: 0, count: expectedAudio.count).write(to: localAudio, options: .atomic)
    check((try? await outage.pendingAudioURL(outageIDs[0])) == nil,
      "U-02 a same-size damaged file is not offered as the original")
    try expectedAudio.write(to: localAudio, options: .atomic)
    let otherOwner = ServiceUser(id: UUID(), email: "second-synthetic@example.test")
    outage.session = ServiceSession(user: otherOwner, accessToken: "synthetic-other")
    check((try? await outage.pendingAudioURL(outageIDs[0])) == nil,
      "Q-02 a different login cannot resolve the previous account's original")
    outage.session = ServiceSession(user: user, accessToken: "synthetic-offline")
    let outageEpoch = outage.connectionOwnerEpoch!
    outage.networkPathChanged(available: false, epoch: outageEpoch)
    outage.networkPathChanged(available: true, epoch: UUID())
    check(!outage.syncing && outage.captureWaitReason(outage.pending[0]) == .connection,
      "A retired connection cannot wake or relabel the active workspace")
    outage.networkPathChanged(available: true, epoch: outageEpoch)
    outage.networkPathChanged(available: true, epoch: outageEpoch)
    check(try await eventually { !outage.syncing }, "Path recovery drains without waiting for the sync cursor")
    outage.networkPathChanged(available: true, epoch: outageEpoch)
    outage.pause()
    outage.networkPathChanged(available: false, epoch: outageEpoch)
    outage.networkPathChanged(available: true, epoch: outageEpoch)
    check(!outage.syncing, "An unchanged path and a paused workspace never start another attempt")
    let reconnectedAttempts = try await control("status")["upload_keys"] as! [String]
    check(reconnectedAttempts.filter { uploadIDs.contains($0) } == Array(repeating: uploadIDs[0], count: 3),
      "One offline-to-online edge makes one more attempt with the same upload key")

    let transitioning = makeStore("interrupted-pass")
    let transitionEpoch = transitioning.connectionOwnerEpoch!
    transitioning.recordDraft = "Synthetic old connection"
    check(await transitioning.saveRecord(), "U-02 the first request starts on the old connection")
    check(try await eventually { (try await control("status")["attempts"] as? [String])?.contains("Synthetic old connection") == true },
      "U-02 the old request is still waiting for the service")
    transitioning.networkPathChanged(available: false, epoch: transitionEpoch)
    transitioning.networkPathChanged(available: true, epoch: transitionEpoch)
    transitioning.networkPathChanged(available: true, epoch: transitionEpoch)
    _ = try await control("release-transition")
    check(try await eventually { !transitioning.syncing }, "U-02 overlapping path changes settle")
    let transitionAttempts = try await control("status")["attempts"] as! [String]
    check(transitioning.pending.isEmpty && transitionAttempts.filter { $0 == "Synthetic old connection" }.count == 2,
      "OFFLINE-U02 a reconnect during an old request yields a single immediate retry after its failure")
    transitioning.pause()

    let orderedChat = makeStore("ordered-chat")
    orderedChat.syncing = true
    orderedChat.messageDraft = "Synthetic rejected first message"; await orderedChat.sendMessage(deliveryInBackground: true)
    orderedChat.messageDraft = "Synthetic dependent second message"; await orderedChat.sendMessage(deliveryInBackground: true)
    orderedChat.syncing = false; await orderedChat.flush()
    check(orderedChat.pendingMessages.count == 2 && orderedChat.messages.isEmpty, "A rejected chat head preserves dependent message FIFO")
    check(!(try await control("status")["attempts"] as! [String]).contains("Synthetic dependent second message"), "Later chat never reaches service ahead of a rejected first message")

    let recovered = makeStore("recovered", disk: mediaDisk, files: mediaFiles)
    recovered.state = try await mediaDisk.load(identity: owner)
    check(recovered.pending.count == 2, "Relaunch restores both queued originals")
    await recovered.flush()
    check(recovered.pending.allSatisfy { $0.syncBlocked == true }, "Relaunch restores explicit needs-attention state")
    check((try await control("status")["upload_keys"] as! [String]).filter { mediaUploadIDs.contains($0) }.count == blockedUploadKeys.count, "Relaunch does not automatically repeat blocked uploads")
    let selectedUploadKey = recovered.pending[0].localMedia!.id.uuidString.lowercased()
    let untouchedUploadKey = recovered.pending[1].localMedia!.id.uuidString.lowercased()
    await recovered.retryCapture(recovered.pending[0].id)
    let retriedUploadKeys = try await control("status")["upload_keys"] as! [String]
    check(retriedUploadKeys.filter { $0 == selectedUploadKey }.count == blockedUploadKeys.filter { $0 == selectedUploadKey }.count + 1, "Explicit retry enables exactly one HTTP attempt for its selected original")
    check(retriedUploadKeys.filter { $0 == untouchedUploadKey }.count == blockedUploadKeys.filter { $0 == untouchedUploadKey }.count, "Explicit retry leaves the other blocked original untouched")
    check(recovered.pending.allSatisfy { $0.syncBlocked == true }, "A rejected explicit retry returns to needs-attention without losing originals")
    recovered.recordDraft = "Synthetic write despite pull failure"
    recovered.syncing = true; _ = await recovered.saveRecord(); recovered.syncing = false
    await recovered.synchronize()
    check(recovered.records.contains { $0.text == "Synthetic write despite pull failure" }, "Unavailable pull endpoint cannot prevent outbound original sync")

    func feedbackReady(_ store: WorkspaceStore) {
      store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]),
        capabilities: .init(ai: true, voice: false, sync: true))
    }
    func storedFeedbackChoice(_ capture: QueuedCapture) throws -> Bool? {
      let value = try JSONSerialization.jsonObject(with: JSONEncoder().encode(capture)) as! [String: Any]
      return value["askFeedback"] as? Bool
    }
    @MainActor func checkRecordingInWriter() async throws {
      let cache = WorkspaceCache(root: root.appendingPathComponent("record-in-writer"))
      let files = ChatMediaStore(root: root.appendingPathComponent("writer-originals"))
      let phone = makeStore("writer-voice", disk: WorkspaceDisk(cache: cache), files: files)
      phone.syncing = true
      phone.transcribeNewVoice = true
      phone.state?.lastVerifiedVoiceTranscriptionAvailability = true
      let words = "Synthetic observations\n山谷里的雾。"
      phone.recordDraft = words
      guard let target = phone.writingRecordingTarget else { fatalError("K-10 start a writer-bound recording") }
      let url = root.appendingPathComponent("synthetic-writer.m4a")
      let bytes = Data(repeating: 67, count: 2048)
      try bytes.write(to: url)
      let speech = ChatTranscript(text: "Synthetic speech: 林晓。", provider: "user-edited")
      let recording = WritingRecording(target: target, id: UUID(), createdAt: "2026-12-26T20:00:00Z",
        timezone: "Asia/Shanghai", duration: 445, transcript: speech, transcribe: true)
      phone.currentWritingRecorder = { target }
      check(!(await phone.openWritingDraft(nil, session: target.session)) && phone.writingRecordingTarget == target,
        "K-10 a minimized recording retains its original writing document")
      let blocked = await phone.stageRecordAttachment(url, mime: "audio/mp4", owner: owner, writingSession: target.session)
      check(blocked == nil && phone.captureDrafts.isEmpty, "K-10 Files cannot replace an active recording")
      check(!(await phone.saveRecord()) && phone.recordDraft == words && phone.pending.isEmpty,
        "K-10 an unfinished recording cannot be separated from the note by a second save action")
      let added = words + "\nAdded while recording"
      phone.recordDraft = added
      check(await phone.stageWritingRecording(url, recording: recording),
        "K-10 attach audio to the same document, including later writing")
      check(await phone.stageWritingRecording(url, recording: recording),
        "K-10 a repeated completion returns the same local receipt")
      phone.currentWritingRecorder = nil
      let saved = try cache.load(identity: owner)!
      guard let draft = saved.mediaDrafts?.first, let original = draft.localMedia else { fatalError("K-10 original missing") }
      check(saved.mediaDrafts?.count == 1 && saved.writingDraft?.attachmentID == draft.id &&
        saved.writingDraft?.text == added && draft.id == recording.id && draft.canResumeWriting &&
        original.transcript == speech && original.transcribeOnSend == false && original.durationSeconds == 445 &&
        saved.pending.items.isEmpty, "K-10 finishing a recording keeps a draft; reviewed words need no second transcription")
      try FileManager.default.removeItem(at: url)
      check(try await files.bytes(original, owner: owner) == bytes, "K-10 the draft owns the exact recording before release")
      check(await phone.openWritingDraft(nil, session: target.session), "K-10 keep both parts together when starting another note")
      phone.recordDraft = "A different synthetic entry"
      check(!(await phone.stageWritingRecording(url, recording: recording)) && phone.recordAttachment == nil,
        "K-10 a late recorder cannot attach to a different document")
      phone.pause()
      let next = makeStore("writer-voice", disk: WorkspaceDisk(cache: cache), files: files)
      next.state = try cache.load(identity: owner)
      next.syncing = true
      check(next.state?.writingRecordingClaims?.contains(recording.id) == true &&
        next.ownsWritingRecording(recording.id, origin: owner.origin, userID: owner.userID) &&
        !next.ownsWritingRecording(recording.id, origin: owner.origin, userID: UUID()) &&
        !next.ownsWritingRecording(recording.id, origin: "https://other.example", userID: owner.userID),
        "K-10 a crash before marking the recorder staged cannot reissue the same original")
      next.finishWritingRecordingClaim(recording.id, origin: owner.origin, userID: owner.userID)
      check(next.state?.writingRecordingClaims?.isEmpty == true &&
        next.ownsWritingRecording(recording.id, origin: owner.origin, userID: owner.userID),
        "K-10 a migrated writing draft is authoritative even without a claim marker")
      check(await next.openWritingDraft(recording.id, session: next.writingSessionID),
        "K-10 pick up both layers after an offline relaunch")
      let corrected = added + "\nA second edit"
      check(next.recordDraft == added && next.recordAttachment?.localMedia?.transcript == speech,
        "K-10 relaunch never fills the writing field with recognized speech")
      check(await next.resendCapture(next.recordAttachment!, text: corrected, clearsWritingDraft: true),
        "K-10 save the combined note while disconnected")
      var item = try cache.load(identity: owner)!.pending.items.first!
      check(item.text == corrected && item.localRecord.meta?.transcript?.text == speech.text &&
        item.localRecord.meta?.transcript?.edited == true && item.localRecord.meta?.textLayer == "original_text",
        "A-05 a corrected name remains marked as reviewed alongside the author's separate text")
      item.asset = ServiceAsset(id: UUID().uuidString.lowercased(), mimeType: "audio/mp4")
      let body = try JSONSerialization.jsonObject(with: next.client!.captureBody(item)) as! [String: Any]
      let metadata = body["meta"] as! [String: Any]
      let transcript = metadata["transcript"] as! [String: Any]
      check(body["text"] as? String == corrected && metadata["text_layer"] as? String == "original_text" &&
        metadata["transcript_placement"] as? String == "attachment" &&
        transcript["text"] as? String == speech.text && transcript["edited"] as? Bool == true &&
        transcript["original_asset_id"] as? String == item.asset?.id, "K-10 the upload keeps all three layers linked")
      var delayed = item
      delayed.text = ""; delayed.transcriptProvider = nil; delayed.separateVoiceTranscript = nil
      var recognized = original
      recognized.transcript = ChatTranscript(text: "A late synthetic result", provider: "doubao")
      delayed.acceptRecognition(recognized, writingCaption: false)
      check(delayed.text.isEmpty && delayed.separateVoiceTranscript == true && delayed.localMedia?.transcript == recognized.transcript,
        "K-10 clearing the caption does not transfer ownership of the field to a late recognizer")
      next.pause()
    }
    try await checkRecordingInWriter()
    @MainActor func checkImportedRecordings() async throws {
      let cache = WorkspaceCache(root: root.appendingPathComponent("import-choice"))
      let files = ChatMediaStore(root: root.appendingPathComponent("import-files"))
      let initial = makeStore("import", disk: WorkspaceDisk(cache: cache), files: files)
      initial.syncing = true; initial.aiAfterCapture = true; initial.transcribeNewVoice = true
      feedbackReady(initial)
      let url = root.appendingPathComponent("synthetic-twin-import.m4a")
      try Data(repeating: 7, count: 1024).write(to: url)
      guard let draft = await initial.stageRecordAttachment(url, mime: "audio/mp4", owner: owner, input: .files)
        else { fatalError("A-07 Files import must stage its original") }
      check(draft.canResumeWriting && draft.askFeedback == false && draft.localMedia?.transcribeOnSend == nil,
        "A-07 imported audio keeps a resumable caption without opting into either processor")
      initial.pause()
      try FileManager.default.removeItem(at: url)
      var before = try cache.load(identity: owner)!
      before.mediaDrafts?[0].askFeedback = true
      try cache.save(before)
      let returned = makeStore("import", disk: WorkspaceDisk(cache: cache), files: files)
      returned.state = try cache.load(identity: owner)
      returned.syncing = true; returned.aiAfterCapture = true; returned.transcribeNewVoice = true
      feedbackReady(returned)
      let restored = returned.captureDrafts.first!
      check(restored.askFeedback == true && !restored.requestsCaptureFeedback,
        "A-07 an older Files draft never inherits the automatic reply preference")
      check(await returned.resendCapture(restored, text: "Synthetic caption on an old audio file"),
        "A-07 captioned audio can be saved while offline")
      let outgoing = returned.pending.first!
      let body = try JSONSerialization.jsonObject(with: returned.client!.captureBody(outgoing)) as! [String: Any]
      check(body["task_capture"] == nil && outgoing.localMedia?.transcribeOnSend != true &&
        (body["meta"] as? [String: Any])?["capture_mode"] as? String == "save_only",
        "A-07 caption edits cannot authorize task review or speech recognition")
      returned.syncing = false
      await returned.flush()
      let importedID = draft.id.uuidString.lowercased()
      let replies = try await control("status")["feedback_record_ids"] as! [String]
      check(returned.pending.isEmpty && returned.records.contains { $0.id == importedID && $0.text == outgoing.text } &&
        returned.state?.pendingTranscriptions?.isEmpty != false && !replies.contains(importedID),
        "A-07 reconnect saves the original and caption without a voice job or automatic reply")
      let session = returned.writingSessionID
      let a = root.appendingPathComponent("synthetic-a07-1.png")
      let b = root.appendingPathComponent("synthetic-a07-2.png")
      try Data(repeating: 11, count: 111).write(to: a)
      try Data(repeating: 22, count: 111).write(to: b)
      let first = await returned.stageRecordAttachment(a, mime: "image/png", owner: owner,
        writingSession: session, input: .photoPicker)
      let second = await returned.stageRecordAttachment(b, mime: "image/png", owner: owner,
        writingSession: session, input: .files)
      check(first?.requestsCaptureFeedback == true && second?.requestsCaptureFeedback == false &&
        second?.recordOriginals.count == 2, "A-07 a Files import cannot inherit a previous photo's automatic reply")
      var legacy = first!
      legacy.localMedia?.attachmentInput = nil
      check(!legacy.requestsCaptureFeedback, "A-07 an old photo has no evidence of which picker it came from")
      let video = root.appendingPathComponent("synthetic-imported-video.mp4")
      try Data(repeating: 33, count: 111).write(to: video)
      var oldVideo = await returned.stageRecordAttachment(video, mime: "video/mp4", owner: owner)!
      oldVideo.localMedia?.attachmentInput = nil; oldVideo.askFeedback = true
      check(oldVideo.canResumeWriting && !oldVideo.requestsCaptureFeedback,
        "A-07 old video imports never inherit the new diary preference")
      var revised = QueuedCapture(text: "Synthetic offline note", createdAt: draft.createdAt, kind: "text", askFeedback: true)
      revised.textRevisions = [QueuedCaptureRevision(id: UUID(), text: "Caption", appendedMedia: [draft.localMedia!])]
      check(!revised.requestsCaptureFeedback, "A-07 an edit that adds a file also suppresses the original automatic reply")
      let record = returned.records.first { $0.id == importedID }!
      var legacyRequest = QueuedRecordFeedback(id: draft.id, recordID: importedID, version: record.version, captureEvent: true)
      var old = CachedWorkspace(identity: owner, records: [record])
      old.recordFeedbackQueue = [importedID: legacyRequest]
      let oldCache = WorkspaceCache(root: root.appendingPathComponent("old-import-receipt"))
      try oldCache.save(old)
      let migrated = try oldCache.load(identity: owner)!
      check(migrated.recordFeedbackQueue?.isEmpty == true && migrated.records == old.records,
        "A-07 a crash between Files upload and automatic reply cannot authorize new processing after upgrade")
      legacyRequest.runID = "synthetic-run"
      check(legacyRequest.canRestore(in: []), "A-07 an accepted run remains observable")
      legacyRequest.runID = nil; legacyRequest.captureEvent = false; legacyRequest.id = UUID()
      check(legacyRequest.canRestore(in: old.records), "A-07 an intentional manual request remains eligible")
      legacyRequest.captureEvent = true; legacyRequest.verifiedCaptureSource = true
      check(legacyRequest.canRestore(in: []), "A-07 a verified new recording survives cache eviction")
      returned.pause()
    }
    try await checkImportedRecordings()
    @MainActor func checkDetachedMarkdown() async throws {
      let cache = WorkspaceCache(root: root.appendingPathComponent("imported-body"))
      let files = ChatMediaStore(root: root.appendingPathComponent("imported-text-files"))
      let phone = makeStore("imported-body", disk: WorkspaceDisk(cache: cache), files: files)
      phone.aiAfterCapture = true; phone.syncing = true; feedbackReady(phone)
      let session = phone.writingSessionID
      let words = "Synthetic imported words\n\n# Original"
      let file = root.appendingPathComponent("synthetic-body.md")
      try Data(words.utf8).write(to: file)
      let staged = await phone.stageRecordAttachment(file, mime: "text/markdown", owner: owner,
        writingSession: session, input: .files)!
      phone.recordDraft = words
      phone.updateUnsentCapture(staged.id, text: words, immediate: true)
      check(await phone.removeWritingAttachment(staged.localMedia!.id, owner: owner, session: session),
        "A-07 the copied Markdown remains editable after removing the file")
      let retained = try cache.load(identity: owner)
      check(retained?.writingDraft?.text == words && retained?.writingDraft?.attachmentID == nil &&
        retained?.writingDraft?.importedText == true, "A-07 the body keeps its own on-disk origin after detaching the file")
      check(await phone.openWritingDraft(nil, session: session), "A-07 park imported text before composing a different note")
      let parked = phone.captureDrafts.first { $0.text == words }!
      check(parked.hasImportedText, "A-07 parked text keeps the same processing boundary")
      phone.pause()
      let reopened = makeStore("imported-body", disk: WorkspaceDisk(cache: cache), files: files)
      reopened.state = try cache.load(identity: owner)
      reopened.aiAfterCapture = true; reopened.syncing = true; feedbackReady(reopened)
      let epoch = reopened.writingSessionID
      check(await reopened.openWritingDraft(parked.id, session: epoch), "A-07 resume the parked import on a new launch")
      let photo = root.appendingPathComponent("synthetic-body.png")
      try Data(repeating: 30, count: 100).write(to: photo)
      let attached = await reopened.stageRecordAttachment(photo, mime: "image/png", owner: owner,
        writingSession: epoch, input: .photoPicker)!
      check(!attached.requestsCaptureFeedback, "A-07 a new photo cannot authorize automatic replies to the imported text")
      check(await reopened.removeWritingAttachment(attached.localMedia!.id, owner: owner, session: epoch),
        "A-07 remove the second attachment")
      check(await reopened.saveRecord(), "A-07 detached text can be saved offline")
      let body = reopened.pending.first!
      let payload = try JSONSerialization.jsonObject(with: reopened.client!.captureBody(body)) as! [String: Any]
      check(body.text == words && !body.requestsCaptureFeedback && payload["task_capture"] == nil &&
        (payload["meta"] as? [String: Any])?["capture_mode"] as? String == "save_only",
        "A-07 detached text skips replies, tasks, panels and automatic Library organization")
      var frozen = body
      frozen.route = .library
      frozen.importedText = nil
      let previous = try reopened.client!.captureBody(frozen)
      frozen.importedText = true
      let accepted = try await reopened.client!.create(frozen, frozenBody: previous).record
      let replayed = try await reopened.client!.create(frozen, frozenBody: previous).record
      let requests = (try await control("status")["capture_routes"] as! [[String: String]]).filter { $0["id"] == accepted.id }
      check(replayed.id == accepted.id && requests.count == 2 &&
        requests.allSatisfy { $0["save_only"] == "1" && $0["key"] == accepted.id &&
          $0["path"] == "/api/v1/library/captures" },
        "A-07 the restriction also travels on an older frozen request without changing its receipt")
      reopened.recordDraft = "Synthetic new note after saving an import"
      check(await reopened.saveRecord(), "A-07 a new draft has independent settings")
      check(reopened.pending.last?.requestsCaptureFeedback == true && reopened.pending.last?.savesWithoutProcessing == false,
        "A-07 an import never disables the owner's preference for subsequent notes")
      reopened.pause()
    }
    try await checkDetachedMarkdown()
    let intentCache = WorkspaceCache(root: root.appendingPathComponent("feedback-choice"))
    let intentDisk = WorkspaceDisk(cache: intentCache)
    let intentStore = makeStore("feedback-choice", disk: intentDisk)
    intentStore.syncing = true; intentStore.aiAfterCapture = false
    intentStore.recordDraft = "Synthetic record A with feedback off"
    _ = await intentStore.saveRecord(); let recordA = intentStore.pending.last!
    intentStore.aiAfterCapture = true
    intentStore.recordDraft = "Synthetic record B with feedback on"
    _ = await intentStore.saveRecord(); let recordB = intentStore.pending.last!
    let intentSaved = try await intentDisk.load(identity: owner)!
    check(try storedFeedbackChoice(intentSaved.pending.items[0]) == false, "Feedback-off choice is durable on its own capture")
    check(try storedFeedbackChoice(intentSaved.pending.items[1]) == true, "Feedback-on choice is durable on its own capture")
    let intentRestart = makeStore("feedback-choice", disk: WorkspaceDisk(cache: intentCache))
    intentRestart.state = intentSaved; intentRestart.aiAfterCapture = true; feedbackReady(intentRestart)
    await intentRestart.flush()
    let feedbackAfterRestart = try await control("status")["feedback_record_ids"] as! [String]
    let firstChoiceIDs = Set([recordA.id.uuidString.lowercased(), recordB.id.uuidString.lowercased()])
    check(feedbackAfterRestart.filter { firstChoiceIDs.contains($0) } == [recordB.id.uuidString.lowercased()],
      "Enabling feedback for B cannot dispatch offline A after restart")

    let enabledCache = WorkspaceCache(root: root.appendingPathComponent("feedback-enabled"))
    let enabledDisk = WorkspaceDisk(cache: enabledCache)
    let enabledStore = makeStore("feedback-enabled", disk: enabledDisk)
    enabledStore.syncing = true; enabledStore.aiAfterCapture = true
    enabledStore.recordDraft = "Synthetic record C explicitly requests feedback"
    _ = await enabledStore.saveRecord(); let recordC = enabledStore.pending.last!
    let disabledLater = makeStore("feedback-enabled", disk: WorkspaceDisk(cache: enabledCache))
    disabledLater.state = try await enabledDisk.load(identity: owner)
    disabledLater.aiAfterCapture = false; feedbackReady(disabledLater)
    await disabledLater.flush()
    check((try await control("status")["feedback_record_ids"] as! [String]).filter { $0 == recordC.id.uuidString.lowercased() }.count == 1,
      "Changing the default to off preserves C's earlier explicit feedback choice")

    let oldQueue = makeStore("feedback-legacy"); feedbackReady(oldQueue)
    oldQueue.aiAfterCapture = true
    let legacyFeedback = QueuedCapture(text: "Synthetic old queue without feedback consent", createdAt: "2026-11-05T00:00:00Z")
    oldQueue.state?.pending.enqueue(legacyFeedback)
    await oldQueue.flush()
    check(!(try await control("status")["feedback_record_ids"] as! [String]).contains(legacyFeedback.id.uuidString.lowercased()),
      "A legacy queue without a stored feedback choice never acquires permission from the current default")

    let mediaIntentDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("feedback-media")))
    let mediaIntent = makeStore("feedback-media", disk: mediaIntentDisk); mediaIntent.syncing = true
    for ext in ["m4a", "mp4"] {
      let kind = ext == "m4a" ? "audio" : "video"
      for choice in [false, true] {
        mediaIntent.aiAfterCapture = choice
        check(await mediaIntent.queueMediaCapture(root.appendingPathComponent("synthetic-original." + ext), owner: owner,
          mime: kind + "/mp4", id: UUID(), createdAt: "2026-11-06T00:00:00Z", timezone: "UTC"),
          "New \(kind) capture queues with feedback choice \(choice)")
        let stored = try await mediaIntentDisk.load(identity: owner)!.pending.items.last!
        check(try storedFeedbackChoice(stored) == choice, "New \(kind) captures persist their own feedback choice before delivery")
      }
      mediaIntent.aiAfterCapture = true
      let oldAsset = ServiceAsset(id: UUID().uuidString.lowercased(), mimeType: kind + "/mp4")
      let oldPending = QueuedCapture(text: "Synthetic recovered media without feedback consent", createdAt: "2026-11-05T00:00:00Z",
        kind: kind, asset: oldAsset, timezone: "UTC")
      _ = await mediaIntent.queueMediaCapture(root.appendingPathComponent("synthetic-original." + ext), owner: owner,
        mime: kind + "/mp4", id: oldPending.id, createdAt: oldPending.createdAt, timezone: "UTC", recoveredCapture: oldPending)
      check(try storedFeedbackChoice(mediaIntent.pending.last!) == nil, "Recovered \(kind) nil feedback intent is never upgraded by a new default")
    }
    intentStore.pause(); intentRestart.pause(); enabledStore.pause(); disabledLater.pause(); oldQueue.pause(); mediaIntent.pause()

    let libraryCache = WorkspaceCache(root: root.appendingPathComponent("library-capture"))
    let libraryDisk = WorkspaceDisk(cache: libraryCache)
    let libraryStore = makeStore("library-capture", disk: libraryDisk)
    libraryStore.syncing = true
    libraryStore.recordDraft = "Synthetic Library lost acknowledgement"
    check(await libraryStore.saveRecord(), "The Library-capable app journals a note before capability discovery")
    check(try await libraryDisk.load(identity: owner)?.pending.items.first?.route == .resolve,
      "The unsent note waits to choose a route when connectivity returns")
    let savedLibraryID = libraryStore.pending[0].id.uuidString.lowercased()
    _ = try await control("library-on")
    libraryStore.syncing = false
    await libraryStore.flush()
    let libraryCheckpoint = try await libraryDisk.load(identity: owner)!
    check(libraryCheckpoint.pending.items.first?.route == .library && libraryCheckpoint.pending.items.first?.frozenBody != nil,
      "The Library route and body are both durable after a lost acknowledgement")
    libraryStore.pause()

    _ = try await control("library-off")
    let restartedLibrary = makeStore("library-capture", disk: WorkspaceDisk(cache: libraryCache))
    restartedLibrary.state = libraryCheckpoint
    await restartedLibrary.discoverConfiguration()
    await restartedLibrary.flush()
    let libraryAttempts = (try await control("status")["capture_routes"] as! [[String: String]]).filter { $0["id"] == savedLibraryID }
    check(libraryAttempts.count == 2 && libraryAttempts.allSatisfy { $0["path"] == "/api/v1/library/captures" && $0["key"] == savedLibraryID },
      "The original and idempotency key survive a relaunch and capability change on the exact same Library route")
    check(restartedLibrary.pending.isEmpty && restartedLibrary.records.contains { $0.id == savedLibraryID },
      "The replay acknowledges the saved original without requiring the organization to finish")
    var citedVersion = LibrarySource(recordID: "8b29ec75-4651-4fd4-b9b3-ab158a3f3349", version: 1,
      coordinate: "original_text", sourceHash: "synthetic-hash", quote: "verified excerpt")
    let libraryClient = restartedLibrary.client!
    let source = try await libraryClient.librarySource(citedVersion)
    check(source.text == "First synthetic original with a verified excerpt.",
      "Library source opens the complete cited revision after the record was edited")
    citedVersion.version = 2
    let mismatched = try? await libraryClient.librarySource(citedVersion)
    check(mismatched == nil, "A mismatched source quote never falls back to the current note")
    let preferences = try await libraryClient.librarySettings()
    check(preferences.enabled && preferences.agentReadEnabled == false, "Library settings distinguish organization from Agent read opt-in")
    let optedIn = try await libraryClient.setLibraryPreference(.agentReplies, enabled: true)
    check(optedIn.enabled && optedIn.agentReadEnabled == true, "Agent read opt-in preserves organization")
    let pausedOrganization = try await libraryClient.setLibraryPreference(.organization, enabled: false)
    check(!pausedOrganization.enabled && pausedOrganization.agentReadEnabled == true, "Turning off organization preserves Agent read opt-in")
    restartedLibrary.pause()

    let returning = makeStore("returning")
    returning.syncing = true; returning.recordDraft = "Synthetic automatic recovery"
    _ = await returning.saveRecord(); returning.syncing = false
    await returning.refresh() // First session refresh fails; polling must still start.
    check(try await eventually { returning.records.contains { $0.text == "Synthetic automatic recovery" } }, "OFFLINE-03 An offline first refresh still starts automatic outbound recovery")
    returning.pause(); store.pause(); slow.pause(); switching.pause(); isolated.pause(); recovered.pause(); outage.pause(); orderedChat.pause(); freezing.pause(); relaunched.pause(); secondLaunch.pause(); wiring.pause(); legacyRecovery.pause()
    let writing = makeStore("writing-recovery")
    let exactWriting = "## Synthetic writing\n\n**Original** 中文 👨‍👩‍👧‍👦  \n"
    writing.recordContext.writingStartedAt = "2000-01-01T00:00:00Z"
    writing.beginWriting()
    check(writing.recordContext.writingStartedAt != "2000-01-01T00:00:00Z", "Writing start belongs to opening a fresh editor rather than app launch")
    let place = CapturePlace(city: "武汉市", district: "武昌区")
    writing.recordContext.place = place
    let writingStarted = writing.recordContext.writingStartedAt
    check(await writing.saveWritingDraft(), "A place added before typing is saved with the draft")
    writing.beginWriting()
    check(writing.recordContext.place == place && writing.recordContext.writingStartedAt == writingStarted,
      "Reopening a place-only draft retains its location and start")
    writing.recordDraft = exactWriting
    writing.beginWriting()
    check(writing.recordContext.writingStartedAt == writingStarted, "Reopening an existing draft never invents a later writing start")
    check(await writing.saveWritingDraft(), "Closing writing commits the latest original to disk")
    let restoredWriting = WorkspaceStore(cache: WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("writing-recovery"))))
    restoredWriting.serverAddress = origin.absoluteString
    try await restoredWriting.activate(ServiceSession(user: user, accessToken: "synthetic-offline"))
    check(restoredWriting.recordDraft == exactWriting, "Relaunch restores exact Markdown bytes and whitespace")
    check(restoredWriting.recordContext.place == place, "Relaunch restores the separate place label")
    let otherWriter = ServiceUser(id: UUID(), email: "other-synthetic@example.test")
    try await restoredWriting.activate(ServiceSession(user: otherWriter, accessToken: "synthetic-other"))
    check(restoredWriting.recordDraft.isEmpty, "Account switching never exposes the previous writer's draft")
    check(restoredWriting.recordContext.place == nil, "Account switching never exposes the previous draft’s place")
    try await restoredWriting.activate(ServiceSession(user: user, accessToken: "synthetic-offline"))
    check(restoredWriting.recordDraft == exactWriting, "Returning to the original identity restores its own writing")
    let point = CaptureLocationSnapshot(latitude: 1, longitude: 2, horizontalAccuracyMeters: 30, capturedAt: "2026-11-08T12:00:00Z", precision: "full")
    restoredWriting.recordDraft += point.markdown
    restoredWriting.recordContext.location = point
    restoredWriting.recordDraft = exactWriting
    check(restoredWriting.recordContext.location == nil && restoredWriting.recordContext.place == place,
      "Editing text clears deleted legacy location metadata and retains the new place label")
    restoredWriting.syncing = true
    check(await restoredWriting.saveRecord(), "Writing with a place can be saved offline")
    check(restoredWriting.pending.last?.text == exactWriting && restoredWriting.pending.last?.captureContext?.place == place,
      "The pending original keeps its place outside the text")
    check(restoredWriting.recordContext.place == nil, "The next draft starts without the saved place")
    restoredWriting.recordDraft = "Synthetic writing after removing its place"
    restoredWriting.recordContext.place = place
    restoredWriting.recordContext.place = nil
    check(await restoredWriting.saveRecord(), "Removing a place leaves the draft ready to save")
    check(restoredWriting.pending.last?.text == "Synthetic writing after removing its place"
      && restoredWriting.pending.last?.captureContext?.place == nil, "A removed place is absent from the saved capture")
    writing.pause(); restoredWriting.pause()
    @MainActor func checkDeliveryLimits() async throws {
      let failures: [URLError.Code] = [.serverCertificateHasBadDate, .serverCertificateUntrusted,
        .serverCertificateNotYetValid, .serverCertificateHasUnknownRoot, .clientCertificateRequired,
        .clientCertificateRejected, .secureConnectionFailed, .appTransportSecurityRequiresSecureConnection]
      check(failures.allSatisfy { CaptureWaitReason(URLError($0)) == .unverifiedConnection },
        "N-12 certificate and transport protection errors are distinct from an offline path")
      check(CaptureWaitReason(URLError(.dataNotAllowed)) == .dataRestricted &&
        CaptureWaitReason(URLError(.notConnectedToInternet)) == .connection,
        "N-05 a cellular restriction is not presented as a trust failure")
      let limitCache = WorkspaceCache(root: root.appendingPathComponent("service-limit"))
      let files = ChatMediaStore(root: root.appendingPathComponent("service-limit-files"))
      let phone = makeStore("limit", disk: WorkspaceDisk(cache: limitCache), files: files)
      phone.syncing = true
      let large = UUID(), small = UUID()
      let bytes = Data(repeating: 19, count: 65_536)
      for (id, filename, payload) in [(large, "synthetic-over-limit.m4a", bytes),
        (small, "synthetic-reappeared-small-allowed.m4a", Data(repeating: 23, count: 512))] {
        let url = root.appendingPathComponent(filename)
        try payload.write(to: url)
        check(await phone.queueMediaCapture(url, owner: owner, mime: "audio/mp4", id: id,
          createdAt: "2026-11-06T00:00:00Z", timezone: "UTC", transcribe: false),
          "N-08 both originals are saved before the server checks their sizes")
      }
      phone.syncing = false
      await phone.flush()
      check(phone.pending.count == 1 && phone.pending.first?.id == large &&
        phone.pending.first?.blockedBySize == true && phone.pending.first?.waitingForLocalRecording == false &&
        phone.records.contains(where: { $0.id == small.uuidString.lowercased() }),
        "N-08 a 413 blocks just that original and permits the next recording to finish")
      phone.pause()
      let reopened = makeStore("limit", disk: WorkspaceDisk(cache: limitCache), files: files)
      reopened.state = try await WorkspaceDisk(cache: limitCache).load(identity: owner)
      await reopened.flush()
      let original = try await reopened.pendingAudioURL(large)
      let exported = try Data(contentsOf: original)
      let attempts = try await control("status")["upload_attempts"] as? [String]
      check(reopened.pending.first?.blockedBySize == true && exported == bytes &&
        attempts?.filter { $0 == "synthetic-over-limit.m4a" }.count == 1,
        "N-08 reopening preserves the reason and exact export bytes without a retry loop")
      reopened.pause()

      let writer = makeStore("feed-paused")
      _ = try await control("hold-feed")
      let pull = Task { await writer.synchronize() }
      check(try await eventually { try await control("feed-status")["waiting"] as? Bool == true },
        "N-10 sync GET is waiting while writes remain available")
      let words = "SYNTHETIC write ahead of a stale feed"
      writer.recordDraft = words
      check(await writer.saveRecord(), "N-10 the note gets a local receipt before the feed returns")
      check(try await eventually { writer.records.contains { $0.text == words } && writer.pending.isEmpty },
        "N-10 the independent upload completes before the feed is released")
      let status = try await control("feed-status")
      check(status["waiting"] as? Bool == true && status["released"] as? Bool == false,
        "N-10 the list was still unavailable at acknowledgment")
      _ = try await control("release-feed")
      await pull.value
      check(writer.records.filter { $0.text == words }.count == 1,
        "N-10 the delayed feed error cannot roll back the completed note")
      writer.pause()
    }
    try await checkDeliveryLimits()
    try await checkBackgroundRecording(root: root, owner: owner,
      session: ServiceSession(user: user, accessToken: "synthetic-offline"), check: check)
    try await checkDamagedQueue(root: root, owner: owner,
      session: ServiceSession(user: user, accessToken: "synthetic-offline"), check: check)
    try await checkPausedRecordings(root: root, owner: owner,
      session: ServiceSession(user: user, accessToken: "synthetic-offline"), check: check)
    try await checkWritingLimits(root: root, owner: owner,
      session: ServiceSession(user: user, accessToken: "synthetic-offline"), check: check)
    try await checkLongQueue(root: root, owner: owner,
      session: ServiceSession(user: user, accessToken: "synthetic-offline"), check: check)
    finished = true
    print("\(checks) offline capture checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
