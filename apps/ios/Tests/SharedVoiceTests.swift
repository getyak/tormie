import Foundation

private extension WorkspaceDisk {
  func holdVoiceMove(_ ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) {
    ready.yield()
    _ = release.wait(timeout: .now() + 10)
  }
}

// These disposable fixtures deliberately exercise AI/ASR after account permission.
@MainActor private func grantSyntheticProcessing(_ store: WorkspaceStore) {
  guard let user = store.session?.user.id else { preconditionFailure("Synthetic processing requires a bound account") }
  store.processingPrivacy = ProcessingPrivacy(userId: user, aiProcessing: true, voiceTranscription: true,
    disclosure: .init(version: "synthetic-permission-v1",
      ai: .init(provider: "Synthetic fixture", model: "synthetic", description: "Only explicit synthetic test text."),
      voice: .init(provider: "Synthetic fixture", model: "synthetic", description: "Only explicit synthetic test audio."),
      terms: "Synthetic local fixture; no real provider calls.", policyUrl: "https://tormie.com/app-privacy/"))
}

@main @MainActor struct SharedVoiceTests {
  static func main() async throws {
    var checks = 0
    func check(_ value: Bool, _ name: String) { checks += 1; if !value { fatalError(name) } }
    do {
      let wall = Date(timeIntervalSince1970: 1_770_000_000), clock = ContinuousClock.now
      let target = wall.addingTimeInterval(90)
      let timer = DeliveryTimer(target, now: wall, clock: clock)!
      for shift in [-3600.0, 3600.0] {
        let changed = wall.addingTimeInterval(shift)
        let projected = timer.projected(for: target, now: changed, clock: clock.advanced(by: .seconds(26)))!
        check(abs(projected.timeIntervalSince(changed) - 64) < 0.001,
          "Clock corrections cannot shorten or stretch the remaining wait")
        check(timer.projected(for: target, now: changed, clock: clock.advanced(by: .seconds(90)))! <= changed,
          "An elapsed retry can resume even after a backwards clock adjustment")
      }
      let future = Date().addingTimeInterval(3600)
      let until = future.addingTimeInterval(30)
      let stored = DeliveryTimer(until, now: future)!
      let restored = try JSONDecoder().decode(DeliveryTimer.self, from: JSONEncoder().encode(stored))
      check(restored == stored && abs(restored.projected(for: until)!.timeIntervalSinceNow - 30) < 1,
        "After a restart a backwards adjustment can cost at most the original wait")
      check(restored.projected(for: target) == target && restored.projected(for: nil) == nil,
        "A stale timer cannot override a changed or cancelled deadline")
      check(DeliveryTimer(.distantFuture) == nil && DeliveryTimer(.distantPast) == nil,
        "An uncommitted operation cannot acquire an automatic delivery date")
    }
    let decoder = JSONDecoder(); decoder.keyDecodingStrategy = .convertFromSnakeCase
    let payload = Data(#"{"id":"11111111-1111-4111-8111-111111111111","text":"Synthetic typed caption","kind":"audio","captured_at":"2026-11-11T00:00:00Z","version":1,"assets":[{"id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","mime_type":"audio/wav"}],"meta":{"text_layer":"original_text","transcript":{"provider":"synthetic","derived":true,"text":"Synthetic recognized words","original_asset_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}},"voice_processing":{"id":"job-1","record_id":"11111111-1111-4111-8111-111111111111","asset_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","expected_version":1,"status":"processing","attempt":1,"updated_at":"2026-11-11T00:00:01Z"}}"#.utf8)
    let record = try decoder.decode(ServiceRecord.self, from: payload)
    @MainActor func checkVoiceCardLabels() {
      var note = record
      note.voiceProcessing = nil
      check(VoiceCardStatus(note, state: .idle) == .none, "U-04 a transcript already present needs no prompt")
      note.meta?.transcript = nil
      note.meta?.textLayer = "derived_transcript"
      check(VoiceCardStatus(note, state: .idle) == .none, "U-04 older derived bodies never ask for a first transcript")
      note.meta?.textLayer = "original_text"
      check(VoiceCardStatus(note, state: .idle) == .original, "U-04 unrequested text stays still with an explicit action")
      check(VoiceCardStatus(note, state: .inProgress) == .requested, "U-03 missing admission is not proof of active speech")
      check(VoiceCardStatus(record, state: .inProgress) == .processing, "U-03 only a processing job animates")
      let deadline = Date().addingTimeInterval(900)
      check(VoiceCardStatus(note, state: .waiting(deadline)) == .waiting(deadline),
        "U-05 retain the actual backoff instead of asking for another upload")
      check(VoiceCardStatus(note, state: .failed) == .failed && VoiceCardStatus(note, state: .needsReview) == .review,
        "U-05 keep review and failed recognition separate")
      note.voiceProcessing = record.voiceProcessing
      note.voiceProcessing?.status = "failed"
      note.voiceProcessing?.error = VoiceServiceError(code: "voice_no_speech", message: "Synthetic silence", retryable: false)
      check(VoiceCardStatus(note, state: .failed) == .noSpeech,
        "T-06 a quiet recording is not a server or connection error")
      note.voiceProcessing?.expectedVersion = 2
      check(VoiceCardStatus(note, state: .failed) == .failed,
        "T-06 ignore silence reports about a different recording version")
      note.voiceProcessing?.expectedVersion = 1
      note.voiceProcessing?.assetID = "unrelated"
      check(VoiceCardStatus(note, state: .failed) == .failed,
        "T-06 a result for a different asset cannot describe this recording")
      note.version = 0
      check(VoiceCardStatus(note, state: .failed) == .none, "U-05 a local original never claims to have synced")
    }
    checkVoiceCardLabels()
    let oldFeedback = try JSONSerialization.data(withJSONObject: ["id": record.id, "recordID": record.id, "version": 1, "includeTranscript": false])
    var legacyEvent = try JSONDecoder().decode(QueuedRecordFeedback.self, from: oldFeedback)
    check(legacyEvent.captureEvent == nil && legacyEvent.isCaptureFeedback, "An older automatic feedback checkpoint keeps its creation event identity")
    legacyEvent.id = UUID()
    check(!legacyEvent.isCaptureFeedback, "An older manual request keeps its own delivery identity")
    legacyEvent.id = UUID(uuidString: record.id)!
    legacyEvent.retryRunID = UUID().uuidString
    check(!legacyEvent.isCaptureFeedback, "A stored manual retry cannot become a note creation event")
    let encoded = try JSONSerialization.jsonObject(with: JSONEncoder().encode(record)) as! [String: Any]
    check(encoded["voiceProcessing"] != nil, "Shared processing survives native cache round trips at the same content version")
    let meta = encoded["meta"] as? [String: Any]
    check((meta?["transcript"] as? [String: Any])?["text"] as? String == "Synthetic recognized words", "Typed caption and attached recognized words survive decoding together")
    check(record.reference.quote == "Synthetic typed caption" && record.reference.version == 1, "Derived attached text cannot rewrite exact original references")
    let failedPayload = Data(String(decoding: payload, as: UTF8.self).replacingOccurrences(of: #""status":"processing""#, with: #""status":"failed","error":{"code":"synthetic_unavailable","message":"Synthetic retry needed","retryable":true}"#).utf8)
    check((try? decoder.decode(ServiceRecord.self, from: failedPayload)) != nil, "A structured service failure keeps the original and list readable")
    guard CommandLine.arguments.count > 1 else { print("\(checks) shared voice model checks, 0 failures"); return }
    let origin = URL(string: CommandLine.arguments[1])!
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("synthetic-shared-voice-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let user = ServiceUser(id: UUID(uuidString: "12345678-1234-4234-8234-123456789012")!)
    let owner = try WorkspaceIdentity(baseURL: origin, userID: user.id)
    let disk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("cache")))
    let files = ChatMediaStore(root: root.appendingPathComponent("files"))
    func makeStore(cacheRoot: URL? = nil, diskOverride: WorkspaceDisk? = nil) -> WorkspaceStore {
      let cache = WorkspaceCache(root: cacheRoot ?? root.appendingPathComponent("cache"))
      let store = WorkspaceStore(cache: diskOverride ?? WorkspaceDisk(cache: cache), chatFiles: files)
      store.serverAddress = origin.absoluteString; store.session = ServiceSession(user: user, accessToken: "synthetic-only")
      grantSyntheticProcessing(store)
      store.state = CachedWorkspace(identity: owner); store.aiAfterCapture = false
      return store
    }
    let store = makeStore(); store.config = try await store.client!.config()
    let audio = record.assets!.first!
    @MainActor func checkTiming() throws {
      func timed(_ wire: String) throws -> TranscriptTiming {
        try decoder.decode(TranscriptTiming.self, from: Data(wire.utf8))
      }
      var note = record
      note.voiceProcessing = nil
      let words = "甲🌱。\n中段。\n尾声。"
      note.meta?.transcript?.text = words
      note.meta?.transcript?.cues = try timed("[[0,4,0,1500],[5,8,4250,7200],[9,12,8600,11000]]")
      let lines = note.recordingPassages(for: audio, owner: owner)
      check(lines.count == 3 && lines[1].text == "中段。" && lines[1].start == 4.25 && lines.last?.end == 11,
        "P-07 UTF-16 sentence ranges retain the exact millisecond target after an emoji")
      let cached = try JSONDecoder().decode(ServiceRecord.self, from: JSONEncoder().encode(note))
      check(cached.recordingPassages(for: audio, owner: owner) == lines, "P-07 exact offline timing round trip")
      check(note.recordingPassages(for: audio, owner: nil).isEmpty, "P-07 no timeline without a current owner")
      for wire in ["{}", "[[0,4,1,20],null]", "[[0,4,100,20]]", "[[0,2,0,300]]", "[[0,14,0,200]]",
        "[[0,4,1,10],[2,4,11,20]]", "[[0,4,1,10],[5,8,8,30]]", "[[0,4,1,1000000000000]]"] {
        var invalid = note
        invalid.meta?.transcript?.cues = try timed(wire)
        check(invalid.recordingPassages(for: audio, owner: owner).isEmpty,
          "P-08 reject invalid sentence timing: \(wire)")
        check(invalid.editableTranscript == words, "P-08 invalid timing leaves the original readable")
      }
      for word in ["e\u{301}", "👨‍👩‍👧‍👦", "👍🏽", "🇨🇳"] {
        var partial = note
        partial.meta?.transcript?.text = word + "。"
        for offset in 1..<word.utf16.count {
          partial.meta?.transcript?.cues = try timed("[[0,\(offset),0,120]]")
          check(partial.recordingPassages(for: audio, owner: owner).isEmpty,
            "P-08 skip a span ending inside a composed character")
          partial.meta?.transcript?.cues = try timed("[[\(offset),\(word.utf16.count + 1),0,120]]")
          check(partial.recordingPassages(for: audio, owner: owner).isEmpty,
            "P-08 skip a span starting inside a composed character")
        }
      }
      var edited = note
      edited.meta?.transcript?.edited = true
      check(edited.recordingPassages(for: audio, owner: owner).isEmpty, "P-08 edited words retire all prior timings")
      edited = note
      edited.meta?.textLayer = "derived_transcript"
      check(edited.recordingPassages(for: audio, owner: owner).isEmpty, "P-08 mismatched derived body cannot reuse offsets")
      var other = audio
      other.id = UUID().uuidString.lowercased()
      note.assets = [audio, other]
      check(note.recordingPassages(for: other, owner: owner).isEmpty && note.recordingPassages(for: audio, owner: owner).isEmpty,
        "P-07 combined offsets never substitute for per-original timing")
      let first = note.meta!.transcript!
      var next = first
      next.text = "第二条"; next.originalAssetID = other.id; next.cues = try timed("[[0,3,10,200]]")
      note.meta?.transcript?.originalAssetIDs = [audio.id, other.id]
      note.meta?.transcript?.originalAssetID = nil
      note.meta?.transcript?.text = words + "\n\n第二条"
      note.meta?.transcripts = [audio.id: first, other.id: next]
      check(note.recordingPassages(for: other, owner: owner).first?.text == "第二条" &&
        note.recordingPassages(for: audio, owner: owner) == lines, "P-07 each audio track uses only its own verified offsets")
      note.meta?.transcripts?[other.id]?.originalAssetID = audio.id
      check(note.recordingPassages(for: other, owner: owner).isEmpty, "P-08 swapped source identity suppresses timing")
    }
    try checkTiming()
    @MainActor func checkSyncNoteSections() throws {
      let phone = makeStore()
      var captures = (0..<10).map { index in
        QueuedCapture(text: "Synthetic note \(index)", createdAt: record.capturedAt, kind: "text")
      }
      captures[3].syncBlocked = true
      let rejected = captures[3].recordID
      phone.state?.pending.items = captures
      check(phone.syncNoteItems.count == 10 && phone.syncNoteItems.filter { $0.group == .attention }.map(\.id) == [rejected]
        && phone.syncNoteItems.filter { $0.group == .delivery }.count == 9 && phone.hasSyncNoteIssue,
        "U-06 only one invalid original needs attention among ten unsent notes")
      phone.state?.pending.items = [captures[3]]
      check(phone.syncNoteItems.map(\.id) == [rejected] && phone.syncNoteItems.first?.status == .blocked,
        "U-06 completing nine uploads leaves the exact invalid card reachable")
      var conflict = captures[3]
      conflict.conflictedTextRevision = UUID()
      phone.state?.pending.items = [conflict]
      check(phone.syncNoteItems.first?.status == .compare, "U-10 a conflict takes precedence over retry")
      var uploading = captures[0]
      uploading.id = UUID(uuidString: record.id)!
      phone.state?.pending.items = [uploading]
      phone.state?.records = [record]
      check(phone.syncNoteItems.count == 1 && phone.syncNoteItems.first?.group == .delivery,
        "U-10 the first receipt cannot double the count during a local save")
      phone.state?.pending.items = []
      check(phone.syncNoteItems.map(\.id) == [record.id] && phone.syncNoteItems.first?.status == .processing,
        "U-10 the upload becomes one processing job under the original note ID")
      var failed = record
      failed.voiceProcessing?.status = "failed"
      failed.voiceProcessing?.error = VoiceServiceError(code: "voice_no_speech", message: "Synthetic silence", retryable: false)
      phone.state?.records = [failed]
      check(phone.syncNoteItems.first?.status == .noSpeech && phone.hasSyncNoteIssue,
        "U-10 an empty result remains reachable without an automated retry")
      phone.state?.pendingTranscriptions = [QueuedVoiceTranscription(id: UUID(), recordID: record.id,
        expectedVersion: record.version, retryAfter: Date().addingTimeInterval(90))]
      check(phone.syncNoteItems.first?.group == .transcription && !phone.hasSyncNoteIssue,
        "U-10 the menu and the list agree when a retry supersedes a visible failure")
      phone.state?.pendingTranscriptions = []
      var resolved = record
      resolved.voiceProcessing = nil
      phone.state?.records = [resolved]
      check(phone.syncNoteItems.isEmpty && !phone.hasSyncNoteActivity && !phone.hasSyncNoteIssue,
        "U-10 the completed recording leaves the list without manual cleanup")
      phone.state?.records = [failed]
      check(phone.syncNoteItems.isEmpty, "U-06 old failures loaded with history do not create fresh alerts")
      phone.state?.pendingTranscriptions = [QueuedVoiceTranscription(id: UUID(), recordID: record.id,
        expectedVersion: record.version, retryAfter: Date().addingTimeInterval(90))]
      check(phone.syncNoteItems.first?.status == .requested && !phone.hasSyncNoteIssue,
        "U-10 a pending explicit retry supersedes the previous failed job")
      phone.state = nil
      check(phone.syncNoteItems.isEmpty && !phone.hasSyncNoteActivity && !phone.hasSyncNoteIssue,
        "U-10 signing out clears all source previews and counters")
    }
    try checkSyncNoteSections()
    @MainActor func checkRecordingLocator() {
      let session = store.writingSessionID
      let media = ChatMediaDraft(owner: owner, filename: "Synthetic.wav", fileExtension: "wav",
        mime: "audio/wav", size: 4096, sha256: String(repeating: "a", count: 64),
        createdAt: "2026-12-25T23:59:59Z", timezone: "UTC", durationSeconds: 445)
      let pending = QueuedCapture(text: "", createdAt: media.createdAt, kind: "audio", localMedia: media)
      let item = pending.localRecord
      let preview = NoteAudioPreview(session: session, recordID: item.id, media: media, file: root.appendingPathComponent("Synthetic.wav"))
      var delivered = media.previewAsset
      delivered.id = UUID().uuidString.lowercased()
      check(item.meta?.audioDurationSeconds == 445 && pending.hasPendingVoicePlayer,
        "U-07 pending audio carries its duration across midnight")
      check(preview.matches(session: session, owner: owner, recordID: item.id, asset: delivered),
        "T-12 a new asset ID keeps the verified bytes on the same playback timeline")
      check(!preview.matches(session: UUID(), owner: owner, recordID: item.id, asset: delivered) &&
        !preview.matches(session: session, owner: nil, recordID: item.id, asset: delivered) &&
        !preview.matches(session: session, owner: owner, recordID: item.id.uppercased() + "X", asset: delivered),
        "Q-05 playback cannot move between records or sessions")
      var wrong = delivered
      wrong.sha256 = String(repeating: "b", count: 64)
      check(!preview.matches(session: session, owner: owner, recordID: item.id, asset: wrong),
        "T-12 an equally sized replacement must not inherit playback")
      var receipt = item; receipt.version = 1; receipt.assets = [delivered]
      var newer = record; newer.id = "new"; newer.capturedAt = "2026-12-26T00:01:00Z"
      let feed = RecordFeedSnapshot(identity: owner, rows: [newer, receipt, record].map(RecordCardItem.init))
      let before = feed.rows(including: [RecordCardItem(item)], replacingWithLocal: [item.id])
      check(before.map(\.id) == feed.rows.map(\.id) && before.count == 3 &&
        before[1].record.version == 0 && feed.rows[1].record.version == 1,
        "U-08 a simultaneous sync receipt and local copy share the same position and a single ID")
    }
    checkRecordingLocator()
    var voice = QueuedCapture(text: "Spoken note", createdAt: "2026-12-20T00:00:00Z", kind: "audio",
      asset: audio, transcriptProvider: "doubao", askFeedback: false)
    func reviewIntent(_ value: QueuedCapture) throws -> String? {
      let body = try store.client!.captureBody(value)
      return (try JSONSerialization.jsonObject(with: body) as? [String: Any])?["task_capture"] as? String
    }
    check(try reviewIntent(voice) == nil, "A detached audio asset has no new-note intent")
    voice.reviewVoiceNote = true
    check(try reviewIntent(voice) == "new", "A new recording enters normal note review")
    voice.askFeedback = true
    check(try reviewIntent(voice) == "digest", "An explicit reply suppresses a second response")
    let range = try await store.client!.audioRange(asset: audio, owner: owner, start: 3, end: 7)
    check(range.data == Data("34567".utf8) && range.totalBytes == 10, "Native streaming requests authenticated bounded ranges at exact original byte offsets")
    let request = try store.client!.audioPlaybackRequest(asset: audio, owner: owner)
    check(request.url?.query == nil && request.url?.absoluteString.contains("synthetic-only") == false, "Playback URLs never contain bearer tokens")
    do { _ = try await store.client!.audioRange(asset: audio, owner: owner, start: 0, end: 131_072); check(false, "Oversized reads must be rejected") }
    catch { check(true, "Native audio buffering is bounded before a request starts") }
    let cancelledRange = Task {
      withUnsafeCurrentTask { $0?.cancel() }
      return try await store.client!.audioRange(asset: audio, owner: owner, start: 0, end: 0)
    }
    do { _ = try await cancelledRange.value; check(false, "An already cancelled audio read must stop without starting playback") }
    catch { check(error is CancellationError || (error as? URLError)?.code == .cancelled,
      "An already cancelled audio read returns a cancellation error without crashing") }
    let image = try decoder.decode(ServiceAsset.self, from: Data(#"{"id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","mime_type":"image/png","size_bytes":10}"#.utf8))
    struct StreamAck: Decodable { var ok: Bool }
    struct StreamStatus: Decodable { var requests: Int; var waiting: String; var closed: Int }
    let streamingClient = store.client!
    @MainActor func checkStream(_ kind: String) async throws {
      for phase in ["headers", "body"] {
        let _: StreamAck = try await streamingClient.request("qa-stream-mode", method: "POST",
          body: streamingClient.json(["mode": kind + ":" + phase]))
        let reading = Task<Data, Error> {
          if kind == "audio" {
            return try await streamingClient.audioRange(asset: audio, owner: owner, start: 0, end: 9).data
          }
          return try await streamingClient.previewBytes(asset: image, maximumBytes: 64)
        }
        var state: StreamStatus = try await streamingClient.request("qa-stream-status")
        for _ in 0..<200 {
          if state.waiting == phase { break }
          try await Task.sleep(for: .milliseconds(10)); state = try await streamingClient.request("qa-stream-status")
        }
        check(state.waiting == phase && state.requests == 1, "The synthetic server must hold the exact \(kind) \(phase) boundary")
        let started = ContinuousClock.now
        reading.cancel()
        var cancelled = false
        do { _ = try await reading.value }
        catch { cancelled = error is CancellationError || (error as? URLError)?.code == .cancelled }
        let elapsed = ContinuousClock.now - started
        for _ in 0..<100 {
          state = try await streamingClient.request("qa-stream-status")
          if state.closed > 0 { break }
          try await Task.sleep(for: .milliseconds(10))
        }
        let _: StreamAck = try await streamingClient.request("qa-stream-release", method: "POST", body: streamingClient.json([:]))
        check(cancelled && elapsed < .seconds(2), "Cancelling \(kind) before \(phase) completion must return without awaiting the five-second server fallback")
        check(state.closed == 1, "Cancelling \(kind) must close its actual HTTP stream, not just discard a late result")
      }
    }
    for kind in ["audio", "preview"] { try await checkStream(kind) }
    let _: StreamAck = try await streamingClient.request("qa-stream-mode", method: "POST", body: streamingClient.json(["mode": ""]))
    let other = try WorkspaceIdentity(baseURL: origin, userID: UUID())
    do { _ = try store.client!.audioPlaybackRequest(asset: audio, owner: other); check(false, "Cross-account streams must be rejected") }
    catch { check(true, "A stale owner cannot open the authenticated original") }
    let valid = VoiceWaveform(schemaVersion: 1, status: "complete", durationSeconds: 10, startSeconds: 0, endSeconds: 10, peaks: [0, 1, 0], rms: [0, 0.5, 0])
    check(valid.isValid, "True quiet intervals retain their static time positions")
    var tooMany = valid; tooMany.peaks = Array(repeating: 0, count: 257); tooMany.rms = tooMany.peaks
    check(!tooMany.isValid, "Unbounded waveform responses are rejected")
    var invalid = valid; invalid.peaks[0] = .nan
    check(!invalid.isValid, "Nonfinite waveform values cannot reach rendering")
    var terminal = record; terminal.voiceProcessing?.status = "complete"; terminal.voiceProcessing?.updatedAt = "2026-11-11T00:00:03Z"
    let ordered = RecordMerge.apply(existing: [terminal], incoming: [record])
    check(ordered.first?.voiceProcessing?.status == "complete", "An out-of-order same-version progress receipt cannot regress completed shared processing")
    var tied = record; tied.voiceProcessing?.updatedAt = terminal.voiceProcessing!.updatedAt
    check(RecordMerge.apply(existing: [terminal], incoming: [tied]).first?.voiceProcessing?.status == "complete",
      "A same-millisecond receipt from the same job cannot regress terminal shared processing")
    @MainActor func checkTerminalReceipts() throws {
      var failed = terminal
      failed.voiceProcessing?.status = "failed"
      var retry = record
      retry.voiceProcessing?.id = "job-2"
      retry.voiceProcessing?.attempt = 2
      for pair in [(failed, retry), (retry, failed)] {
        check(RecordMerge.apply(existing: [pair.0], incoming: [pair.1]).first == retry,
          "T-11 a new attempt outranks the earlier failure in both arrival orders")
      }
      var stale = record
      stale.voiceProcessing?.updatedAt = "2026-11-11T00:00:10Z"
      check(RecordMerge.apply(existing: [terminal], incoming: [stale]).first == terminal,
        "T-11 a delayed active response cannot reopen the same completed job")
      stale.voiceProcessing?.status = "queued"
      for pair in [(record, stale), (stale, record)] {
        check(RecordMerge.apply(existing: [pair.0], incoming: [pair.1]).first == stale,
          "T-11 a later busy-provider receipt may move an active job back to queued")
      }
      var next = retry
      next.voiceProcessing?.expectedVersion = 2
      next.voiceProcessing?.attempt = 1
      next.voiceProcessing?.id = "job-3"
      next.version = 2
      retry.version = 2
      check(RecordMerge.apply(existing: [next], incoming: [retry]).first == next,
        "T-11 retry numbering restarts on a newer version")
      retry.updatedAt = "2026-11-11T00:00:04Z"
      var restored = retry
      restored.voiceProcessing = nil
      restored.updatedAt = "2026-11-11T00:00:05Z"
      for pair in [(restored, retry), (retry, restored)] {
        check(RecordMerge.apply(existing: [pair.0], incoming: [pair.1]).first == restored,
          "T-11 restoring the same version clears all earlier jobs")
      }
    }
    try checkTerminalReceipts()
    let input = root.appendingPathComponent("synthetic.wav")
    try Data("SYNTHETIC transport bytes; waveform test does not decode audio".utf8).write(to: input)
    let id = UUID()
    check(await store.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: id,
      createdAt: "2026-11-11T00:00:00Z", timezone: "UTC", transcribe: true), "Capture originals are journaled before background work")
    for _ in 0..<200 { if !store.syncing { break }; try await Task.sleep(for: .milliseconds(10)) }
    await store.flush()
    struct Counts: Decodable, Sendable { var legacy: Int; var creates: Int; var admissions: Int; var keys: [String]; var selectedAssets: [String?]; var savedBeforeAdmission: Bool; var feedback: Int; var feedbackIncludes: [Bool?]; var lastUploadDigest: String? }
    struct Ack: Decodable, Sendable { var ok: Bool }
    let counts: Counts = try await store.client!.request("qa-counts")
    check(counts.legacy == 0 && counts.admissions > 0 && counts.savedBeforeAdmission, "Capability-enabled capture saves its original before any shared ASR admission and never calls legacy ASR")
    check(counts.selectedAssets == [audio.id], "New capture admission selects exactly its uploaded original")
    let journal = try await disk.load(identity: owner)!
    let journalObject = try JSONSerialization.jsonObject(with: JSONEncoder().encode(journal)) as! [String: Any]
    check((journalObject["pendingTranscriptions"] as? [Any])?.count == 1, "An uncertain job acknowledgement remains a durable account-bound admission obligation")
    check(((journalObject["pendingTranscriptions"] as? [[String: Any]])?.first?["assetID"] as? String) == audio.id, "The exact selected original is frozen in the durable admission receipt")
    check(journal.pending.items.isEmpty && journal.records.first?.assets?.count == 1, "A saved original is readable while job admission waits")
    store.pause()
    @MainActor func checkColdConfigurationLimit() async throws {
      let cooling = makeStore(cacheRoot: root.appendingPathComponent("configuration-limit"))
      cooling.state = journal
      guard let client = cooling.client, let epoch = cooling.connectionOwnerEpoch, let original = journal.records.first else {
        throw WorkspaceError.invalidResponse
      }
      let _: Ack = try await client.request("qa-mode", method: "POST", body: client.json(["mode": "config-throttled"]))
      await cooling.flush()
      guard case .waiting(let deadline) = cooling.voiceTextState(for: original), deadline > Date() else {
        fatalError("N-11 cold configuration Retry-After should stay visible on the original")
      }
      let _: Ack = try await client.request("qa-mode", method: "POST", body: client.json(["mode": ""]))
      cooling.networkPathChanged(available: false, epoch: epoch)
      cooling.networkPathChanged(available: true, epoch: epoch)
      await cooling.flush()
      let stillWaiting: Counts = try await client.request("qa-counts")
      check(cooling.config == nil && stillWaiting.admissions == counts.admissions &&
        cooling.state?.pendingTranscriptions?.count == 1,
        "N-11 reconnect and manual retry both respect an explicit configuration deadline")
      cooling.pause()
    }
    try await checkColdConfigurationLimit()
    let recovered = makeStore(); recovered.state = journal; recovered.config = nil
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": "config-unavailable"]))
    await recovered.flush()
    check(recovered.state?.pendingTranscriptions?.count == 1, "Restored standalone admission survives unavailable configuration")
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": ""]))
    await recovered.flush()
    let retried: Counts = try await recovered.client!.request("qa-counts")
    check(retried.admissions == counts.admissions + 1 && Set(retried.keys).count == 1 && retried.creates == 1,
      "Restart reuses the admitted action key without uploading or saving a duplicate original")
    check(retried.selectedAssets == [audio.id, audio.id], "Restored admission retries preserve the same selected original and body")
    let retryJournal = try await disk.load(identity: owner)!
    check(retryJournal.records.first?.voiceProcessing?.assetIDs == [audio.id], "Shared asset_ids selection survives native wire and cache round trips")
    let retryObject = try JSONSerialization.jsonObject(with: JSONEncoder().encode(retryJournal)) as! [String: Any]
    check((retryObject["pendingTranscriptions"] as? [Any])?.isEmpty == true, "Only confirmed shared admission releases its durable obligation")
    let saved = recovered.records.first!
    check(recovered.voiceTextState(for: saved) == .inProgress, "Every native presentation reads the shared queued or processing state")
    var completed = saved; completed.version = 2; completed.voiceProcessing?.status = "complete"
    recovered.state?.records = [completed]
    recovered.state?.pendingTranscriptions = [.init(id: UUID(), recordID: saved.id, expectedVersion: 1, blocked: true)]
    check(recovered.voiceTextState(for: completed) == .idle, "An obsolete blocked admission cannot hide a later successful shared transcript")
    recovered.state?.pendingTranscriptions = []; recovered.state?.records = [saved]
    var changed = saved; changed.version += 1; changed.text = "SYNTHETIC human correction"
    recovered.state?.records = [changed]
    check(!(await recovered.transcribeSavedVoice(saved, requestID: UUID())), "A stale card cannot admit transcription over a newer human edit")
    check(RecordMerge.apply(existing: [changed], incoming: [saved]).first?.text == changed.text, "Out-of-order job records cannot replace human content revisions")
    check(await recovered.stageChatMedia(input, mime: "audio/wav", transcribe: true), "Conversation audio keeps explicit transcription intent")
    await recovered.sendMessage()
    check(recovered.pendingMessages.first?.attachments?.first?.source != nil
      && recovered.pendingMessages.first?.attachments?.first?.voiceJobID != nil,
      "A pending voice conversation checkpoints its saved original and admitted shared job before waiting for words")
    await recovered.flush()
    check(recovered.pendingMessages.isEmpty && recovered.messages.last?.sources?.last?.version == 2,
      "Conversation continuation uses the completed exact transcript version without another provider dispatch")
    let chatCounts: Counts = try await recovered.client!.request("qa-counts")
    check(chatCounts.legacy == 0 && chatCounts.creates == 2 && chatCounts.admissions == retried.admissions + 1,
      "Capture and conversation each save once and share durable service jobs")
    check((chatCounts.selectedAssets.last ?? nil) == audio.id, "Conversation admission selects exactly its saved media original")
    recovered.aiAfterCapture = true; recovered.config?.capabilities.ai = true
    check(await recovered.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: UUID(),
      createdAt: "2026-11-11T00:00:00Z", timezone: "UTC", transcribe: true), "A new capture can explicitly request later AI feedback")
    for _ in 0..<200 { if !recovered.syncing { break }; try await Task.sleep(for: .milliseconds(10)) }
    await recovered.flush()
    let feedbackCounts: Counts = try await recovered.client!.request("qa-counts")
    check(feedbackCounts.feedback == 1, "The per-capture AI choice survives shared asynchronous transcription without changing ASR consent")
    check((feedbackCounts.feedbackIncludes.last ?? nil) == true, "A new explicit post-ASR feedback choice includes recognized words with its pinned source version")
    await recovered.flush()
    let finalCounts: Counts = try await recovered.client!.request("qa-counts")
    check(finalCounts.feedback == 1, "Routine synchronization never repeats completed capture feedback")
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": "feedback-unavailable"]))
    check(await recovered.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: UUID(),
      createdAt: "2026-11-11T00:00:00Z", timezone: "UTC", transcribe: true), "A chosen feedback action can wait durably for its provider")
    for _ in 0..<200 { if !recovered.syncing { break }; try await Task.sleep(for: .milliseconds(10)) }
    await recovered.flush()
    check(recovered.state?.pendingVoiceFeedback?.count == 1, "A transient feedback failure retains the explicit choice")
    let feedbackJournal = try await WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("cache"))).load(identity: owner)!
    let feedbackObject = try JSONSerialization.jsonObject(with: JSONEncoder().encode(feedbackJournal)) as! [String: Any]
    check(((feedbackObject["pendingVoiceFeedback"] as? [[String: Any]])?.first?["includeTranscript"] as? Bool) == true,
      "The transcript inclusion choice is durable before feedback retry")
    recovered.config = nil
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": ""]))
    await recovered.flush()
    let restoredFeedbackCounts: Counts = try await recovered.client!.request("qa-counts")
    check(recovered.state?.pendingVoiceFeedback?.isEmpty == true && restoredFeedbackCounts.feedback == 2,
      "A restored feedback-only outbox rediscovers configuration and finishes its exact authorized source")
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": "feedback-conflict"]))
    check(await recovered.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: UUID(),
      createdAt: "2026-11-11T00:00:00Z", timezone: "UTC", transcribe: true), "A deferred feedback choice can encounter a changed source at admission")
    for _ in 0..<200 { if !recovered.syncing { break }; try await Task.sleep(for: .milliseconds(10)) }
    await recovered.flush()
    check(recovered.state?.pendingVoiceFeedback?.count == 1, "A feedback version conflict retains its explicit per-capture choice")
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": "human-edit"]))
    await recovered.flush()
    check(recovered.state?.pendingVoiceFeedback?.count == 1, "Later sync must preserve conflicted feedback for explicit review instead of silently discarding it")
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": ""]))
    check(await recovered.stageChatMedia(input, mime: "audio/wav", transcribe: true), "A restorable shared voice message can begin admission")
    await recovered.sendMessage()
    let waitingID = recovered.pendingMessages.first!.id
    let availableConfig = recovered.config
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": "config-unavailable"]))
    recovered.config = nil
    let priorCount = recovered.messages.count
    await recovered.flush()
    check(recovered.pendingMessages.first?.id == waitingID && recovered.pendingMessages.first?.attachments?.first?.transcribeOnSend == true && recovered.messages.count == priorCount,
      "Unknown configuration after a saved-source checkpoint must retain explicit shared ASR intent instead of sending an empty original")
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": ""]))
    recovered.config = availableConfig
    await recovered.flush()
    check(recovered.pendingMessages.isEmpty && recovered.messages.last?.sources?.last?.version == 2, "The same admitted voice message resumes after configuration recovers")
    @MainActor func checkChangedJob(_ mode: String) async throws {
      let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": mode]))
      let beforeMessages = recovered.messages.count
      check(await recovered.stageChatMedia(input, mime: "audio/wav", transcribe: true), "A second explicit voice message can wait for its own shared job")
      await recovered.sendMessage()
      let pending = recovered.pendingMessages.first!
      let admittedID = pending.attachments!.first!.voiceJobID
      if mode == "restored-without-job" {
        check(pending.attachments?.first?.voiceJobExpectedUpdatedAt == "2026-11-11T00:00:00.010Z",
          "T-10 chat pins the original observed before speech starts")
      }
      await recovered.flush()
      check(recovered.messages.count == beforeMessages && recovered.pendingMessages.isEmpty,
        "A newer job or human edit cannot substitute its words into an already queued message")
      let review = recovered.unsentMessageDrafts.first { $0.id == pending.id }
      check(review?.attachments?.first?.source?.version == (mode == "restored-before-send" ? 2 : 1)
        && review?.attachments?.first?.voiceJobID == admittedID,
        "A changed-source message keeps its original exact-version context and admitted job in a durable review draft")
      check(try await WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("cache"))).load(identity: owner)?.messageDrafts?.contains(where: { $0.id == pending.id }) == true,
        "Required message review survives client closure")
    }
    for mode in ["other-job", "human-edit", "original-unavailable", "restored-without-job", "restored-before-send"] { try await checkChangedJob(mode) }
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": ""]))
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": "admission-uncertain"]))
    check(await recovered.stageChatMedia(input, mime: "audio/wav", transcribe: true), "A new shared message can lose its admission acknowledgement")
    await recovered.sendMessage()
    let uncertain = recovered.pendingMessages.first!
    let uncertainMedia = uncertain.attachments!.first!
    check(uncertainMedia.source?.version == 1 && uncertainMedia.voiceJobID == nil && uncertainMedia.transcribeOnSend == true,
      "An uncertain acknowledgement retains its saved original and stable pending admission")
    await recovered.flush(); await recovered.flush()
    let uncertainCounts: Counts = try await recovered.client!.request("qa-counts")
    check(recovered.pendingMessages.isEmpty && uncertainCounts.keys.filter { $0.lowercased() == uncertainMedia.id.uuidString.lowercased() }.count == 2,
      "A transient shared admission retry preserves the exact action key and continues once")
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": "admission-conflict"]))
    check(await recovered.stageChatMedia(input, mime: "audio/wav", transcribe: true), "A new shared message can encounter an admission version conflict")
    let conflictMediaID = recovered.chatMedia.first!.id
    let beforeConflicted = recovered.messages.count
    await recovered.sendMessage()
    check(recovered.pendingMessages.isEmpty && recovered.messages.count == beforeConflicted && recovered.unsentMessageDrafts.contains(where: { $0.attachments?.first?.id == conflictMediaID && $0.attachments?.first?.voiceJobID == nil && $0.attachments?.first?.voiceJobExpectedVersion == 1 && $0.attachments?.first?.source?.version == 1 }),
      "A permanent first-admission conflict becomes a durable review draft instead of blocking chat forever")
    recovered.messageDraft = "SYNTHETIC independent following message"
    await recovered.sendMessage()
    check(recovered.pendingMessages.isEmpty && recovered.messages.contains(where: { $0.text == "SYNTHETIC independent following message" }), "An independent following message can send while the changed original waits for review")
    check(try await WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("cache"))).load(identity: owner)?.messageDrafts?.contains(where: { $0.attachments?.first?.id == conflictMediaID && $0.attachments?.first?.source?.version == 1 }) == true,
      "The permanent admission review preserves its exact original on disk after later chat sends")
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": ""]))
    @MainActor func checkRevokedFeedback() async throws {
      let api = recovered.client!
      grantSyntheticProcessing(recovered)
      let _: Ack = try await api.request("qa-mode", method: "POST", body: api.json(["mode": "privacy-held"]))
      let prior = Task { @MainActor in try? await recovered.readProcessingPermission(api) }
      let barrier: Ack = try await api.request("qa-privacy-barrier")
      check(barrier.ok, "A-02 chat begins while a previous permission read is in flight")
      let _: Ack = try await api.request("qa-mode", method: "POST", body: api.json(["mode": "voice-consent-denied"]))
      check(await recovered.stageChatMedia(input, mime: "audio/wav", transcribe: true), "A-02 stage a synthetic voice attachment")
      let held = recovered.chatMedia.first!
      let message = "SYNTHETIC keep my unsent words and voice together"
      let beforeDenied = recovered.messages.count
      recovered.messageDraft = message
      await recovered.sendMessage()
      let _: Ack = try await api.request("qa-release-privacy", method: "POST", body: api.json([:]))
      let returned = await prior.value
      let unsent = recovered.unsentMessageDrafts.first { $0.attachments?.first?.id == held.id }
      let bytes = try await files.bytes(held, owner: owner)
      check(unsent?.text == message && unsent?.attachments?.first?.transcriptionFailed == true &&
        unsent?.attachments?.first?.transcribeOnSend == false && recovered.pendingMessages.isEmpty &&
        recovered.messages.count == beforeDenied && returned?.voiceTranscription != true &&
        !recovered.canQueueVoiceTranscription && bytes == (try? Data(contentsOf: input)),
        "A-02 a Chat denial retires a late allow read and keeps the message and recording together for review")
      grantSyntheticProcessing(recovered)
      let _: Ack = try await api.request("qa-mode", method: "POST", body: api.json(["mode": "settings-held"]))
      let oldUpdate = Task { @MainActor in try await recovered.updateProcessingPermission(ai: false, voice: true, model: nil) }
      let updating: Ack = try await api.request("qa-privacy-barrier")
      check(updating.ok, "A-02 settings submit one scoped change with both observed permissions")
      let _: Ack = try await api.request("qa-mode", method: "POST", body: api.json(["mode": "legacy-revoked"]))
      try await recovered.readProcessingPermission(api)
      let _: Ack = try await api.request("qa-release-privacy", method: "POST", body: api.json([:]))
      try await oldUpdate.value
      check(!recovered.canQueueVoiceTranscription && !recovered.voiceProcessingAllowed,
        "A-02 a late settings response cannot undo a newer permission read")
      grantSyntheticProcessing(recovered)
      let _: Ack = try await api.request("qa-mode", method: "POST", body: api.json(["mode": ""]))
    }
    try await checkRevokedFeedback()
    let chosenID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
    let multiID = UUID().uuidString.lowercased()
    let multi: RecordResponse = try await recovered.client!.request("records", method: "POST", body: recovered.client!.json([
      "id": multiID, "text": "", "kind": "audio", "assets": [chosenID, audio.id], "captured_at": "2026-11-11T00:00:00Z"]))
    recovered.state?.records.append(multi.record)
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": "admission-uncertain"]))
    var failedSecond = multi.record
    failedSecond.voiceProcessing = record.voiceProcessing
    failedSecond.voiceProcessing?.status = "failed"; failedSecond.voiceProcessing?.recordID = multiID
    failedSecond.voiceProcessing?.assetID = audio.id; failedSecond.voiceProcessing?.assetIDs = [audio.id]
    let beforeSelection: Counts = try await recovered.client!.request("qa-counts")
    check(!(await recovered.transcribeSavedVoice(failedSecond, requestID: UUID())),
      "U-05 a failed second recording cannot authorize a first-file retry")
    check(!(await recovered.transcribeSavedVoice(multi.record, requestID: UUID(), assetID: UUID().uuidString)),
      "U-05 a selected original must belong to the displayed version")
    let noSelection: Counts = try await recovered.client!.request("qa-counts")
    check(noSelection.admissions == beforeSelection.admissions, "U-05 no speech admission without a confirmed recording")
    check(!(await recovered.transcribeSavedVoice(multi.record, requestID: UUID(), assetID: chosenID)),
      "A displayed saved-record original can retain an uncertain exact-source admission")
    var reordered = multi.record; reordered.assets?.reverse()
    recovered.state?.records.removeAll { $0.id == multiID }; recovered.state?.records.append(reordered)
    await recovered.flush()
    let selectedRetry: Counts = try await recovered.client!.request("qa-counts")
    check(Array(selectedRetry.selectedAssets.suffix(2)) == [chosenID, chosenID], "Saved-record retry cannot substitute the record's later first asset for the originally displayed waveform")
    check(recovered.records.first(where: { $0.id == multiID })?.voiceProcessing?.assetID == chosenID,
      "The admitted saved-record job remains pinned to its chosen waveform original")
    let _: Ack = try await recovered.client!.request("qa-mode", method: "POST", body: recovered.client!.json(["mode": ""]))
    let legacyKey = UUID()
    let legacyBody = try JSONSerialization.data(withJSONObject: ["id": legacyKey.uuidString, "recordID": saved.id, "expectedVersion": 1])
    recovered.state?.pendingTranscriptions = [try JSONDecoder().decode(QueuedVoiceTranscription.self, from: legacyBody)]
    let beforeLegacy: Counts = try await recovered.client!.request("qa-counts")
    await recovered.flush()
    let afterLegacy: Counts = try await recovered.client!.request("qa-counts")
    check(afterLegacy.selectedAssets.count == beforeLegacy.selectedAssets.count + 1 && afterLegacy.selectedAssets[beforeLegacy.selectedAssets.count] == nil,
      "An older cached receipt preserves its original selector-free retry body instead of changing idempotency input")
    let oldFeedbackBody = try JSONSerialization.data(withJSONObject: ["id": UUID().uuidString, "recordID": saved.id, "expectedVersion": 1, "jobID": "synthetic-job"])
    recovered.state?.pendingVoiceFeedback?.append(try JSONDecoder().decode(QueuedVoiceFeedback.self, from: oldFeedbackBody))
    let oldFeedbackCount = afterLegacy.feedbackIncludes.count
    await recovered.flush()
    let oldFeedbackRetry: Counts = try await recovered.client!.request("qa-counts")
    check(oldFeedbackRetry.feedbackIncludes.count == oldFeedbackCount + 1 && oldFeedbackRetry.feedbackIncludes[oldFeedbackCount] == nil,
      "An older feedback receipt preserves transcript-flag omission instead of changing its retry body")
    var failed = saved; failed.voiceProcessing?.status = "failed"
    recovered.state?.records = [failed]
    let late = Task { await recovered.transcribeSavedVoice(failed, requestID: UUID(uuidString: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")!) }
    for _ in 0..<100 {
      if recovered.voiceTextState(for: failed) == .inProgress { break }
      try await Task.sleep(for: .milliseconds(5))
    }
    check(recovered.voiceTextState(for: failed) == .inProgress, "An explicit retry overrides an older shared failure while admission is pending")
    let manualKey = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    let manualControl = recovered.client!
    for _ in 0..<200 {
      let receipts: Counts = try await recovered.client!.request("qa-counts")
      if receipts.keys.last?.lowercased() == manualKey { break }
      try await Task.sleep(for: .milliseconds(5))
    }
    await recovered.flush()
    let racing: Counts = try await recovered.client!.request("qa-counts")
    check(racing.keys.filter { $0.lowercased() == manualKey }.count == 1,
      "T-01 an automatic wake-up during explicit retry shares one admission and key")
    await recovered.logout(revoke: false)
    let _: Ack = try await manualControl.request("qa-release-manual", method: "POST", body: manualControl.json([:]))
    check(!(await late.value) && recovered.state == nil, "A late shared-job acknowledgement cannot reopen a closed account")
    check(recovered.voiceTextState(for: saved) == .idle, "Account closure clears shared presentation progress")
    func waitForReconnect(_ condition: () async throws -> Bool) async throws -> Bool {
      // A failed sync pass backs off for eight seconds before trying again.
      let deadline = ContinuousClock.now + .seconds(30)
      while true {
        if try await condition() { return true }
        if ContinuousClock.now >= deadline { return false }
        try await Task.sleep(for: .milliseconds(25))
      }
    }
    let reconnectRoot = root.appendingPathComponent("reconnect")
    let reconnectDisk = WorkspaceDisk(cache: WorkspaceCache(root: reconnectRoot))
    let onlineVoice = makeStore(cacheRoot: reconnectRoot)
    onlineVoice.config = try await onlineVoice.client!.config()
    @MainActor func checkSilenceAfterChanges() throws {
      var caption = record
      caption.meta?.transcript = nil
      caption.voiceProcessing?.status = "failed"
      caption.voiceProcessing?.error = VoiceServiceError(code: "voice_no_speech", message: "Synthetic silence", retryable: false)
      check(onlineVoice.voiceTextState(for: caption) == .failed, "T-06 an unresolved failure remains visible")
      caption.version += 1
      check(onlineVoice.voiceTextState(for: caption) == .idle &&
        VoiceCardStatus(caption, state: onlineVoice.voiceTextState(for: caption)) == .none,
        "T-06 saving a caption resolves the card without retrying recognition")
      check(onlineVoice.voiceCardAccess(for: caption) == .available,
        "T-06 the one unchanged original remains available for a later explicit request")
      caption.text = ""
      caption.assets?.append(ServiceAsset(id: UUID().uuidString, mimeType: "image/jpeg"))
      check(onlineVoice.voiceTextState(for: caption) == .failed &&
        VoiceCardStatus(caption, state: onlineVoice.voiceTextState(for: caption)) == .noSpeech,
        "T-06 adding only a photo retains the recording's caption and retry options")
      caption.voiceProcessing?.assetID = UUID().uuidString
      check(onlineVoice.voiceTextState(for: caption) == .idle, "T-06 replaced audio has no inherited failure")
      check(onlineVoice.voiceCardAccess(for: caption) == .choose,
        "T-06 never silently redirect a previous failed job to another original")
      caption.voiceProcessing?.status = "needs_review"
      check(onlineVoice.voiceTextState(for: caption) == .needsReview, "T-06 late words still need review after editing")
    }
    try checkSilenceAfterChanges()
    check(onlineVoice.transcribeNewVoice, "A fresh device defaults to transcribing new recordings")
    for _ in 0..<200 {
      if try await reconnectDisk.load(identity: owner)?.lastVerifiedVoiceTranscriptionAvailability == true { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    check(try await reconnectDisk.load(identity: owner)?.lastVerifiedVoiceTranscriptionAvailability == true,
      "PRODUCT-02 the verified owner’s availability persists without an unrelated write")
    let control = onlineVoice.client!
    onlineVoice.state = nil
    onlineVoice.session = nil
    let beforeOffline: Counts = try await control.request("qa-counts")
    let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "offline-capture"]))
    let coldVoice = makeStore(cacheRoot: reconnectRoot)
    coldVoice.state = nil
    coldVoice.processingPrivacy = nil
    try await coldVoice.activate(ServiceSession(user: user, accessToken: "synthetic-only"))
    let recordingID = UUID()
    check(await coldVoice.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: recordingID,
      createdAt: "2026-11-30T00:00:00Z", timezone: "UTC", recordingID: recordingID),
      "PRODUCT-02 a new recording saves on a cold offline start")
    guard let pendingOffline = try await reconnectDisk.load(identity: owner)?.pending.items.first(where: { $0.id == recordingID }),
      let offlineMedia = pendingOffline.localMedia else { fatalError("PRODUCT-02 local recording did not reach durable storage") }
    check(try reviewIntent(pendingOffline) != nil, "A queued recording retains review intent until transcription")
    check(offlineMedia.transcribeOnSend == true, "PRODUCT-02 cold offline recording retains the previously enabled transcription intent")
    let originalBytes = try Data(contentsOf: input)
    check(try await files.bytes(offlineMedia, owner: owner) == originalBytes,
      "PRODUCT-02 the local original is exact before reconnect")
    // The capture starts its own delivery pass. Wait for its offline result before reopening the cache.
    check(try await waitForReconnect { !coldVoice.syncing && coldVoice.syncDeliveryIssue != nil },
      "PRODUCT-02 the cold capture reached its offline delivery failure")
    let interrupted: Counts = try await control.request("qa-counts")
    check(interrupted.creates == beforeOffline.creates && interrupted.admissions == beforeOffline.admissions,
      "PRODUCT-02 no original or transcription is dispatched while transport is unavailable")
    coldVoice.state = nil
    coldVoice.session = nil
    let resumedVoice = makeStore(cacheRoot: reconnectRoot)
    resumedVoice.state = nil
    resumedVoice.processingPrivacy = nil
    try await resumedVoice.activate(ServiceSession(user: user, accessToken: "synthetic-only"))
    let resumedRecordID = recordingID.uuidString.lowercased()
    let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "config-unavailable"]))
    resumedVoice.startSync()
    let retainedAdmission = try await waitForReconnect {
      guard !resumedVoice.syncing, resumedVoice.syncDeliveryIssue != nil,
        let checkpoint = try await reconnectDisk.load(identity: owner) else { return false }
      return checkpoint.pending.items.isEmpty && checkpoint.records.contains { $0.id == resumedRecordID }
        && checkpoint.pendingTranscriptions?.contains {
          $0.recordID == resumedRecordID && $0.id == offlineMedia.id && $0.assetID == audio.id && $0.blocked != true
        } == true
    }
    check(retainedAdmission, "PRODUCT-02 partial reconnect leaves a durable admission for the exact original")
    let partlySynced: Counts = try await control.request("qa-counts")
    check(partlySynced.creates == beforeOffline.creates + 1 && partlySynced.admissions == beforeOffline.admissions,
      "PRODUCT-02 a partial recovery saves the original before transcription configuration is available")
    let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": ""]))
    let acknowledgedAdmission = try await waitForReconnect {
      guard !resumedVoice.syncing, let checkpoint = try await reconnectDisk.load(identity: owner) else { return false }
      return checkpoint.pending.items.isEmpty && checkpoint.records.contains {
        $0.id == resumedRecordID && $0.voiceProcessing?.assetID == audio.id
      } && checkpoint.pendingTranscriptions?.contains { $0.recordID == resumedRecordID } != true
    }
    resumedVoice.pause()
    let syncedVoice: Counts = try await control.request("qa-counts")
    let createdCount = syncedVoice.creates - beforeOffline.creates
    let admissionCount = syncedVoice.admissions - beforeOffline.admissions
    check(acknowledgedAdmission && createdCount == 1 && admissionCount == 1,
      "PRODUCT-02 reconnect automatically creates and admits one voice job (creates: \(createdCount), admissions: \(admissionCount), durable receipt: \(acknowledgedAdmission))")
    let completedVoiceCapture = try await control.transcription(resumedRecordID)
    check(completedVoiceCapture.job?.status == "complete" && completedVoiceCapture.record.version == 2
      && completedVoiceCapture.record.assets?.first?.id == audio.id, "PRODUCT-02 cloud completion preserves the same original asset")
    check(try await files.bytes(offlineMedia, owner: owner) == originalBytes, "PRODUCT-02 original bytes remain intact after transcription")

    // No refresh or periodic polling. The foreground path event alone must
    // wake the saved capture and then its uncertain transcription receipt.
    @MainActor func checkForegroundReconnect() async throws -> (ServiceRecord, VoiceProcessing) {
      let hot = makeStore(cacheRoot: root.appendingPathComponent("hot-reconnect"))
      hot.config = try await control.config()
      hot.transcribeNewVoice = true
      let epoch = hot.connectionOwnerEpoch!
      let hotID = UUID()
      let hotRecordID = hotID.uuidString.lowercased()
      hot.networkPathChanged(available: false, epoch: epoch)
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "offline-capture"]))
      check(await hot.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: hotID,
        createdAt: "2026-11-30T00:00:00Z", timezone: "UTC", recordingID: hotID),
        "V-01 a foreground recording saves during an outage")
      check(try await waitForReconnect { !hot.syncing && hot.syncDeliveryIssue != nil },
        "V-01 the original survives an interrupted upload")
      let hotMedia = hot.pending.first!.localMedia!
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "admission-uncertain"]))
      hot.networkPathChanged(available: true, epoch: epoch)
      check(try await waitForReconnect {
        !hot.syncing && hot.pending.isEmpty && hot.state?.pendingTranscriptions?.first?.recordID == hotRecordID
      }, "T-01 an uncertain transcription stays attached to the acknowledged original")
      hot.networkPathChanged(available: false, epoch: epoch)
      hot.networkPathChanged(available: true, epoch: epoch)
      hot.networkPathChanged(available: true, epoch: epoch)
      check(try await waitForReconnect {
        !hot.syncing && hot.records.contains { $0.id == hotRecordID && $0.voiceProcessing?.assetID == audio.id }
      }, "T-01 the next connection resumes transcription without user action")
      let hotCounts: Counts = try await control.request("qa-counts")
      check(hotCounts.creates == syncedVoice.creates + 1 && hotCounts.admissions == syncedVoice.admissions + 2
        && Set(hotCounts.keys.suffix(2).map { $0.lowercased() }) == [hotMedia.id.uuidString.lowercased()],
        "V-01 the recording creates once and both transcription attempts use the original key")
      check(try await files.bytes(hotMedia, owner: owner) == originalBytes, "V-01 reconnect retains the local audio unchanged")
      // There is no active sync stream, feedback request, or pending upload.
      // Only a read of this job may update the card after a dropped event.
      guard let awaitingResult = hot.records.first(where: { $0.id == hotRecordID }),
        awaitingResult.voiceProcessing?.isActive == true else { throw WorkspaceError.invalidResponse }
      guard let activeJob = awaitingResult.voiceProcessing else { throw WorkspaceError.invalidResponse }
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "result-pending"]))
      let initialReads: [String: Int] = try await control.request("qa-result-reads")
      check(await hot.checkTranscriptionStatus(activeJob, sessionID: UUID()) == .retired,
        "T-04 an old sign-in cannot request another reading")
      async let firstCheck = hot.checkTranscriptionStatus(activeJob, sessionID: epoch)
      async let secondCheck = hot.checkTranscriptionStatus(activeJob, sessionID: epoch)
      let manualChecks = await [firstCheck, secondCheck]
      let beforeReads: [String: Int] = try await control.request("qa-result-reads")
      let afterCheck: Counts = try await control.request("qa-counts")
      check(manualChecks == [.unchanged, .unchanged] && beforeReads[hotRecordID] == (initialReads[hotRecordID] ?? 0) + 1 &&
        afterCheck.admissions == hotCounts.admissions && afterCheck.creates == hotCounts.creates &&
        hot.voiceTextState(for: awaitingResult) == .inProgress,
        "T-04 repeated checks share one GET, leave the original and do not request recognition again")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "result-throttled"]))
      hot.networkPathChanged(available: false, epoch: epoch)
      hot.networkPathChanged(available: true, epoch: epoch)
      check(try await waitForReconnect {
        let reads: [String: Int] = try await control.request("qa-result-reads")
        return reads[hotRecordID] == (beforeReads[hotRecordID] ?? 0) + 1
      }, "N-09 the existing job read encounters a service cooldown")
      let feedbackProbe = QueuedVoiceFeedback(id: UUID(), recordID: hotRecordID,
        expectedVersion: awaitingResult.version, jobID: awaitingResult.voiceProcessing?.id)
      hot.state?.pendingVoiceFeedback = [feedbackProbe]
      await hot.flush()
      check(hot.state?.pendingVoiceFeedback == [feedbackProbe], "N-09 the pending feedback remains intact during cooldown")
      hot.state?.pendingVoiceFeedback = []
      let coolingDown = await hot.checkTranscriptionStatus(activeJob, sessionID: epoch)
      if case .waiting(let until) = coolingDown {
        check(until > Date(), "T-04 manual status checks respect the shared Retry-After deadline")
      } else { check(false, "T-04 expected delayed reading instead of a new request") }
      for _ in 0..<3 {
        hot.networkPathChanged(available: false, epoch: epoch)
        hot.networkPathChanged(available: true, epoch: epoch)
        try await Task.sleep(for: .milliseconds(60))
      }
      let duringCooldown: [String: Int] = try await control.request("qa-result-reads")
      check(duringCooldown[hotRecordID] == (beforeReads[hotRecordID] ?? 0) + 1,
        "N-09 rapid network switches cannot cut short the job's Retry-After")
      try await Task.sleep(for: .milliseconds(2100))
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "result-ready"]))
      hot.networkPathChanged(available: false, epoch: epoch)
      hot.networkPathChanged(available: true, epoch: epoch)
      hot.networkPathChanged(available: true, epoch: epoch)
      let resultDisk = WorkspaceDisk(cache: WorkspaceCache(root: root.appendingPathComponent("hot-reconnect")))
      for _ in 0..<200 {
        if let saved = try await resultDisk.load(identity: owner),
          saved.records.first(where: { $0.id == hotRecordID })?.voiceProcessing?.status == "complete" { break }
        try await Task.sleep(for: .milliseconds(20))
      }
      let reloaded = try await resultDisk.load(identity: owner)
      let finalCard = hot.recordFeed.rows.filter { $0.id == hotRecordID }
      check(finalCard.count == 1 && finalCard.first?.record.version == 2 &&
        finalCard.first?.record.text == "SYNTHETIC shared chat recognized words" &&
        reloaded?.records.first(where: { $0.id == hotRecordID }) == finalCard.first?.record &&
        hot.voiceTextState(for: awaitingResult) != .inProgress,
        "T-02 a missing completion event reconciles the same card and disk without leaving Notes")
      hot.networkPathChanged(available: false, epoch: epoch)
      hot.networkPathChanged(available: true, epoch: epoch)
      let afterReads: [String: Int] = try await control.request("qa-result-reads")
      let reconnectedCounts: Counts = try await control.request("qa-counts")
      check(await hot.checkTranscriptionStatus(activeJob, sessionID: epoch) == .retired,
        "T-04 a stale progress button no longer reads a completed job")
      check(afterReads[hotRecordID] == (duringCooldown[hotRecordID] ?? 0) + 1 &&
        reconnectedCounts.admissions == hotCounts.admissions && reconnectedCounts.feedback == hotCounts.feedback &&
        reconnectedCounts.creates == hotCounts.creates && reconnectedCounts.legacy == hotCounts.legacy,
        "T-02 a result refresh only reads the active job, never submitting or processing twice")
      hot.pause()
      return (awaitingResult, activeJob)
    }
    let (awaitingResult, activeJob) = try await checkForegroundReconnect()
    check(syncedVoice.lastUploadDigest == offlineMedia.sha256, "PRODUCT-02 the uploaded original and offline file have the same digest")

    @MainActor func checkRevokedVoicePermission() async throws {
      grantSyntheticProcessing(resumedVoice)
      resumedVoice.transcribeNewVoice = true
      resumedVoice.processingPrivacy = nil
      check(resumedVoice.canQueueVoiceTranscription, "A-02 an offline choice can use this owner's last verified permission")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "privacy-held"]))
      let priorRead = Task { @MainActor in try? await resumedVoice.readProcessingPermission(control) }
      let privacyBarrier: Ack = try await control.request("qa-privacy-barrier")
      check(privacyBarrier.ok, "A-02 the older privacy read was already outstanding")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "voice-consent-denied"]))
      let deniedID = UUID()
      check(await resumedVoice.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: deniedID,
        createdAt: "2026-11-30T00:00:00Z", timezone: "UTC", recordingID: deniedID),
        "PRODUCT-02 revocation does not prevent saving an original audio card")
      for _ in 0..<200 {
        if !resumedVoice.syncing { break }; try await Task.sleep(for: .milliseconds(10))
      }
      await resumedVoice.flush()
      check(resumedVoice.pending.isEmpty && resumedVoice.records.first(where: { $0.id == deniedID.uuidString.lowercased() })?.hasOriginalAudio == true,
        "PRODUCT-02 denied transcription leaves the original available")
      let _: Ack = try await control.request("qa-release-privacy", method: "POST", body: control.json([:]))
      let staleAllow = await priorRead.value
      let rejectedCheckpoint = try await reconnectDisk.load(identity: owner)
      check(staleAllow == nil && !resumedVoice.canTranscribeVoice && !resumedVoice.canUseLiveCaptions &&
        !resumedVoice.canQueueVoiceTranscription && rejectedCheckpoint?.lastVerifiedVoiceTranscriptionAvailability == false,
        "A-02 an older allow response cannot undo a denial in memory, live captions or the offline checkpoint")
      let afterDenial: Counts = try await control.request("qa-counts")
      let nextID = UUID()
      check(await resumedVoice.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: nextID,
        createdAt: "2026-11-30T00:00:00Z", timezone: "UTC", recordingID: nextID),
        "PRODUCT-02 a second recording still saves after explicit revocation")
      for _ in 0..<200 {
        if !resumedVoice.syncing { break }; try await Task.sleep(for: .milliseconds(10))
      }
      await resumedVoice.flush()
      let nextCounts: Counts = try await control.request("qa-counts")
      check(nextCounts.admissions == afterDenial.admissions && nextCounts.creates == afterDenial.creates + 1,
        "PRODUCT-02 new recordings remain original-only after authoritative denial")
      resumedVoice.pause()
    }
    try await checkRevokedVoicePermission()

    @MainActor func checkRetryDelays() async throws {
      let now = Date(timeIntervalSince1970: 1_800_000_000)
      check(ServiceRequestError.retryDate(" 90 ", now: now) == now.addingTimeInterval(90),
        "N-09 relative delays use the receipt time")
      check(ServiceRequestError.retryDate("Sun, 06 Nov 1994 08:49:37 GMT",
        serverDate: "Sun, 06 Nov 1994 08:49:07 GMT", now: now) == now.addingTimeInterval(30),
        "N-09 an HTTP date follows the server clock despite a skewed device")
      for value in ["", "0", "-5", "2.3", "nan", "9999999999999999999999"] {
        check(ServiceRequestError.retryDate(value) == nil, "N-09 malformed delays never strand the queue")
      }
      check(CaptureWaitReason(URLError(.dataNotAllowed)) == .dataRestricted &&
        CaptureWaitReason(URLError(.cannotFindHost)) == .service, "N-02 N-05 distinguish service failure from data restrictions")
      struct Attempts: Decodable, Sendable { var attempts: Int; var admissions: Int; var creates: Int; var keys: [String] }
      let folder = root.appendingPathComponent("portal")
      let portal = makeStore(cacheRoot: folder)
      portal.config = try await control.config()
      let epoch = portal.connectionOwnerEpoch!
      let id = UUID(), key = id.uuidString.lowercased()
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "portal"]))
      check(await portal.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: id,
        createdAt: "2026-11-30T00:00:00Z", timezone: "UTC", recordingID: id, transcribe: true),
        "N-01 save an original behind a guest network")
      check(try await waitForReconnect {
        guard !portal.syncing, let capture = portal.pending.first else { return false }
        return portal.captureWaitReason(capture) == .service
      }, "N-01 HTML status 200 is never an upload receipt or a reason to discard the session")
      let held = try await portal.pendingAudioURL(id)
      check(try Data(contentsOf: held) == originalBytes && portal.records.isEmpty && portal.identity == owner,
        "N-01 the account and playable original remain local")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "maintenance"]))
      portal.networkPathChanged(available: false, epoch: epoch)
      portal.networkPathChanged(available: true, epoch: epoch)
      check(try await waitForReconnect { !portal.syncing && portal.pending.first?.retryAfter != nil },
        "N-09 a maintenance response schedules another attempt")
      let disk = WorkspaceDisk(cache: WorkspaceCache(root: folder))
      let paused = try await disk.load(identity: owner)
      check(paused?.pending.items.first?.retryAfter != nil && !portal.canRetryCapture(portal.pending[0]) &&
        !portal.pending[0].canUndo(at: Date()), "N-09 deadline survives on disk without reopening Undo")
      let before: Attempts = try await control.request("qa-counts")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "speech-wait"]))
      for _ in 0..<5 {
        portal.networkPathChanged(available: false, epoch: epoch)
        portal.networkPathChanged(available: true, epoch: epoch)
        await portal.retryCapture(id)
        await portal.flush()
      }
      let during: Attempts = try await control.request("qa-counts")
      check(during.attempts == before.attempts, "N-03 N-11 repeated reconnects, manual retry and flush honor Retry-After")
      check(try await waitForReconnect { !portal.syncing && portal.pending.isEmpty &&
        portal.state?.pendingTranscriptions?.first?.retryAfter != nil }, "T-05 upload wakes without a tap and speech waits independently")
      let card = portal.records.first { $0.id == key }!
      if case .waiting = portal.voiceTextState(for: card) {} else { fatalError("T-05 show the retry time on the same card") }
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": ""]))
      await portal.flush()
      let speechWaiting: Attempts = try await control.request("qa-counts")
      check(speechWaiting.admissions == before.admissions + 1 && speechWaiting.creates == before.creates + 1,
        "T-05 refresh cannot duplicate admission before the speech deadline")
      check(try await waitForReconnect { !portal.syncing &&
        portal.records.contains { $0.id == key && $0.voiceProcessing?.isActive == true } },
        "T-05 the same pending transcription resumes after the advertised wait")
      let resumed: Attempts = try await control.request("qa-counts")
      check(resumed.attempts == before.attempts + 1 && resumed.admissions == before.admissions + 2 &&
        Set(resumed.keys.suffix(2)).count == 1 && resumed.creates == speechWaiting.creates,
        "T-05 reuse the original upload, card and speech request identifier")
      portal.pause()
    }
    try await checkRetryDelays()

    // Older services perform recognition before creating the record. A path
    // can become available before the account permission read has returned.
    @MainActor func checkLegacyVoiceDelivery() async throws {
      struct LegacyCounts: Decodable, Sendable { var uploads: Int; var creates: Int; var legacy: Int; var privacyReads: Int? }
      let legacyRoot = root.appendingPathComponent("legacy-reconnect")
      let legacy = makeStore(cacheRoot: legacyRoot)
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "legacy-unavailable"]))
      legacy.config = try await control.config()
      legacy.config?.capabilities.voiceJobs = false
      let legacyID = UUID()
      let beforeLegacyReconnect: LegacyCounts = try await control.request("qa-counts")
      legacy.syncing = true
      check(await legacy.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: legacyID,
        createdAt: "2026-11-30T00:00:00Z", timezone: "UTC", recordingID: legacyID, transcribe: true),
        "V-05 a legacy capture retains its authorized choice")
      legacy.processingPrivacy = nil
      legacy.syncing = false
      await legacy.flush()
      let waitingLegacy: LegacyCounts = try await control.request("qa-counts")
      let savedLegacy = try await WorkspaceDisk(cache: WorkspaceCache(root: legacyRoot)).load(identity: owner)
      check(waitingLegacy.legacy == beforeLegacyReconnect.legacy && waitingLegacy.creates == beforeLegacyReconnect.creates
        && savedLegacy?.pending.items.first?.localMedia?.transcribeOnSend == true
        && savedLegacy?.pending.items.first?.asset?.id == audio.id,
        "V-05 a slow permission read cannot consume the intent or lose the original upload receipt")
      check(waitingLegacy.privacyReads == (beforeLegacyReconnect.privacyReads ?? 0) + 1,
        "A-10 the blocked head checks its own missing permission without a global refresh")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "legacy-approved"]))
      let legacyEpoch = legacy.connectionOwnerEpoch!
      legacy.networkPathChanged(available: false, epoch: legacyEpoch)
      legacy.networkPathChanged(available: true, epoch: legacyEpoch)
      check(try await waitForReconnect { !legacy.syncing && legacy.pending.isEmpty },
        "A-10 the recovered path re-reads permission without foregrounding or changing the preference")
      let completedLegacy: LegacyCounts = try await control.request("qa-counts")
      check(completedLegacy.legacy == beforeLegacyReconnect.legacy + 1 && completedLegacy.uploads == beforeLegacyReconnect.uploads + 1
        && completedLegacy.creates == beforeLegacyReconnect.creates + 1 && legacy.pending.isEmpty
        && legacy.records.first?.text == "SYNTHETIC approved transcript",
        "V-05 once permission is known the legacy recording finishes without a second upload")
      legacy.pause()
      let revoked = makeStore(cacheRoot: root.appendingPathComponent("legacy-denied"))
      revoked.config = legacy.config
      let revokedID = UUID()
      revoked.syncing = true
      check(await revoked.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: revokedID,
        createdAt: "2026-11-30T00:00:00Z", timezone: "UTC", recordingID: revokedID, transcribe: true),
        "A-02 queue the original before a later permission change")
      revoked.processingPrivacy = nil
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "legacy-other-owner"]))
      // Let the automatic delivery attempt observe the fixture barrier before
      // releasing the lane. A second flush does not join an existing pass.
      revoked.syncing = false
      await revoked.flush()
      check(try await waitForReconnect { !revoked.syncing }, "Q-02 the wrong-owner response is fully handled")
      let rejectedPrivacy: LegacyCounts = try await control.request("qa-counts")
      check(!revoked.pending.isEmpty && revoked.processingPrivacy == nil &&
        rejectedPrivacy.privacyReads == (completedLegacy.privacyReads ?? 0) + 1 &&
        rejectedPrivacy.creates == completedLegacy.creates && rejectedPrivacy.legacy == completedLegacy.legacy,
        "Q-02 another account's permission is ineligible for this recording")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "legacy-revoked"]))
      await revoked.flush()
      let revokedCounts: LegacyCounts = try await control.request("qa-counts")
      check(revoked.processingPrivacy?.voiceTranscription == false &&
        revokedCounts.privacyReads == (rejectedPrivacy.privacyReads ?? 0) + 1, "A-02 re-read the correct owner's denial")
      check(revoked.pending.isEmpty && revokedCounts.creates == completedLegacy.creates + 1 &&
        revokedCounts.uploads == completedLegacy.uploads + 1, "A-02 a denial syncs the original once")
      check(revokedCounts.legacy == completedLegacy.legacy, "A-02 a denial never attempts a provider request")
      revoked.pause()
    }
    try await checkLegacyVoiceDelivery()
    @MainActor func checkWritingOnOlderSharedService() async throws {
      let phone = makeStore(cacheRoot: root.appendingPathComponent("writing-old-service"))
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "legacy-approved"]))
      phone.config = try await control.config()
      check(phone.config?.capabilities.voiceJobs == true &&
        phone.config?.capabilities.voiceAttachmentTranscripts == nil, "K-10 service predates attachment-only jobs")
      let before: Counts = try await control.request("qa-counts")
      phone.syncing = true
      let id = UUID()
      check(await phone.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: id,
        createdAt: "2026-11-30T00:02:00Z", timezone: "UTC", recordingID: id, transcribe: true),
        "K-10 stage a synthetic voice while offline")
      phone.state?.pending.items[0].recordedWhileWriting = true
      phone.state?.pending.items[0].text = ""
      phone.syncing = false
      await phone.flush()
      check(try await waitForReconnect { !phone.syncing && phone.pending.isEmpty },
        "K-10 an older shared service still accepts the original")
      guard let saved = phone.records.first(where: { UUID(uuidString: $0.id) == id }) else {
        fatalError("K-10 missing writing receipt")
      }
      check(saved.text.isEmpty && saved.meta?.transcriptPlacement == "attachment" &&
        saved.meta?.transcript?.text == "SYNTHETIC approved transcript" &&
        saved.meta?.textLayer == "original_text",
        "K-10 a cleared caption stays empty when legacy recognition finishes")
      check(!(await phone.transcribeSavedVoice(saved, requestID: UUID())),
        "K-10 manual retry cannot ask an older job to replace the written body")
      phone.state?.pendingTranscriptions = [.init(id: UUID(), recordID: saved.id, expectedVersion: saved.version,
        assetID: audio.id, requiresAttachmentPlacement: true)]
      await phone.flush()
      check(try await waitForReconnect { !phone.syncing }, "K-10 defer an already-frozen request on downgrade")
      let after: Counts = try await control.request("qa-counts")
      check(after.creates == before.creates + 1 && after.legacy == before.legacy + 1 &&
        after.admissions == before.admissions && phone.state?.pendingTranscriptions?.count == 1,
        "K-10 no shared admission can leak through either retry path")
      struct AttachmentCalls: Decodable, Sendable { var attachmentKeys: [String]? }
      guard let requestID = phone.state?.pendingTranscriptions?.first?.id.uuidString.lowercased(),
        let epoch = phone.connectionOwnerEpoch else { fatalError("K-10 pending receipt") }
      // Simulate a reconnect with yesterday's capabilities still in memory.
      phone.config?.capabilities.voiceAttachmentTranscripts = true
      await phone.flush()
      check(try await waitForReconnect { !phone.syncing }, "K-10 settle the unavailable attachment endpoint")
      let stale: AttachmentCalls = try await control.request("qa-counts")
      let ordinary: Counts = try await control.request("qa-counts")
      check(stale.attachmentKeys == [requestID] && ordinary.admissions == after.admissions &&
        phone.state?.pendingTranscriptions?.first?.blocked != true && phone.config?.capabilities.voiceAttachmentTranscripts == false,
        "K-10 even a stale capability cannot route an attachment to a body-writing service")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "writer-supported"]))
      phone.networkPathChanged(available: false, epoch: epoch)
      phone.networkPathChanged(available: true, epoch: epoch)
      check(try await waitForReconnect { !phone.syncing && phone.state?.pendingTranscriptions?.isEmpty == true },
        "K-10 the pending attachment resumes on a compatible service")
      let resumed: AttachmentCalls = try await control.request("qa-counts")
      check(resumed.attachmentKeys == [requestID, requestID] && phone.records.first?.text == "",
        "K-10 the dedicated endpoint receives the original key and preserves the empty caption")
      phone.pause()
    }
    try await checkWritingOnOlderSharedService()
    @MainActor func checkFilteredRecordings() async throws {
      let scoped = makeStore(cacheRoot: root.appendingPathComponent("filtered-job"))
      scoped.config = try await scoped.client!.config()
      let scope = scoped.recordTagScope
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": ""]))
      scope.bind(owner: owner, client: nil)
      await scope.updateCache([awaitingResult])
      await scope.setKind(.audio)
      check(scoped.records.isEmpty && scoped.canReadVoiceProgress(activeJob),
        "T-04 a filtered-only card is a real source for checking its job")
      let read = await scoped.checkTranscriptionStatus(activeJob, sessionID: scoped.writingSessionID)
      check(read == .updated && scope.snapshot.rows.first?.record.voiceProcessing?.status == "complete" &&
        scoped.records.first?.voiceProcessing?.status == "complete",
        "T-04 the filtered card receives the verified transcript without changing pages")
      check(!scoped.canReadVoiceProgress(activeJob), "T-04 a superseded filtered job cannot request another read")
      scoped.pause()

      let manual = makeStore(cacheRoot: root.appendingPathComponent("manual-after-undo"))
      manual.config = try await manual.client!.config()
      let originalOnly = { () -> ServiceRecord in
        var value = awaitingResult
        value.voiceProcessing = nil
        return value
      }()
      manual.recordTagScope.bind(owner: owner, client: nil)
      await manual.recordTagScope.updateCache([originalOnly])
      await manual.recordTagScope.setKind(.audio)
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "admission-retired"]))
      let beforeUndo: Counts = try await control.request("qa-counts")
      let staleRequest = UUID()
      check(!(await manual.transcribeSavedVoice(originalOnly, requestID: staleRequest)),
        "T-10 a rejected request that left the outbox is not a successful admission")
      let rejected: Counts = try await control.request("qa-counts")
      check(rejected.admissions == beforeUndo.admissions + 1 && rejected.keys.last?.lowercased() == staleRequest.uuidString.lowercased() &&
        manual.state?.pendingTranscriptions?.isEmpty == true && manual.detailError != nil,
        "T-10 changing the source cancels exactly the submitted request and asks for review")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": ""]))
      let freshRequest = UUID()
      check(await manual.transcribeSavedVoice(originalOnly, requestID: freshRequest),
        "T-04 an explicit action on a filtered-only recording receives a matching server receipt")
      let accepted: Counts = try await control.request("qa-counts")
      check(accepted.admissions == rejected.admissions + 1 && accepted.keys.last?.lowercased() == freshRequest.uuidString.lowercased(),
        "T-10 a later explicit request has its own identity")
      manual.pause()

      let filtered = makeStore(cacheRoot: root.appendingPathComponent("only-filter-saw-restore"))
      filtered.config = try await filtered.client!.config()
      filtered.state?.pendingVoiceFeedback = [.init(id: UUID(), recordID: originalOnly.id, expectedVersion: 1)]
      var latest = originalOnly
      latest.updatedAt = "2026-11-11T00:01:00.001Z"
      filtered.recordTagScope.bind(owner: owner, client: nil)
      await filtered.recordTagScope.updateCache([latest])
      await filtered.recordTagScope.setKind(.audio)
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "filtered-restore"]))
      let exactID = UUID()
      let held = Task { await filtered.transcribeSavedVoice(latest, requestID: exactID) }
      let barrier: Ack = try await control.request("qa-filtered-barrier")
      check(barrier.ok && filtered.records.first?.updatedAt == latest.updatedAt,
        "T-10 accepting the filtered action pins the version that actually authorized it")
      filtered.recordTagScope.clear()
      await filtered.synchronize(waitForWrites: false)
      check(filtered.state?.syncCursor == "1" && filtered.state?.pendingTranscriptions?.first?.id == exactID &&
        filtered.state?.pendingVoiceFeedback?.isEmpty == true && filtered.records.first?.updatedAt == latest.updatedAt,
        "T-10 late deletion after closing the filter drops only the obsolete feedback")
      let _: Ack = try await control.request("qa-release-filtered", method: "POST", body: control.json([String: String]()))
      check(await held.value, "T-10 the accepted in-flight request still reaches the originating action")
      let last: Counts = try await control.request("qa-counts")
      check(last.keys.filter { $0.lowercased() == exactID.uuidString.lowercased() }.count == 1 &&
        filtered.records.first?.voiceProcessing?.isActive == true, "T-10 filtering and Undo cannot duplicate a live job")
      filtered.pause()
    }
    try await checkFilteredRecordings()
    @MainActor func checkReceiptRecovery(_ relaunch: Bool) async throws {
      struct ReceiptCounts: Decodable, Sendable {
        let uploads: Int, creates: Int, admissions: Int, keys: [String]
        let receiptReplays: Int?
      }
      let folder = root.appendingPathComponent(relaunch ? "cold-receipt" : "warm-receipt")
      let backup = root.appendingPathComponent(UUID().uuidString)
      let cache = WorkspaceCache(root: folder)
      let capture = makeStore(cacheRoot: folder)
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "hold-original-receipt"]))
      capture.config = try await capture.client!.config()
      let before: ReceiptCounts = try await control.request("qa-counts")
      let captureID = UUID()
      check(await capture.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: captureID,
        createdAt: "2026-11-11T00:00:00Z", timezone: "UTC", transcribe: true),
        "S-03 the original and explicit choice are durable before delivery")
      let ready: Ack = try await control.request("qa-receipt-ready")
      guard ready.ok, let sent = try cache.load(identity: owner)?.pending.items.first,
        let media = sent.localMedia, sent.asset != nil, sent.frozenBody != nil else { throw WorkspaceError.invalidResponse }
      try FileManager.default.moveItem(at: folder, to: backup)
      try Data("Synthetic disk failure at receipt".utf8).write(to: folder)
      let _: Ack = try await control.request("qa-release-receipt", method: "POST", body: control.json([String:String]()))
      check(try await waitForReconnect { !capture.syncing }, "S-03 the failed local acknowledgement settles")
      check(capture.pending.first?.frozenBody == sent.frozenBody && capture.pending.first?.id == captureID &&
        capture.state?.pendingTranscriptions?.isEmpty != false, "S-03 no premature recognition can race recovery")
      let held: ReceiptCounts = try await control.request("qa-counts")
      check(held.creates == before.creates + 1 && held.admissions == before.admissions,
        "S-03 the remote original exists once while the local acknowledgement is unavailable")
      try FileManager.default.removeItem(at: folder)
      try FileManager.default.moveItem(at: backup, to: folder)
      let retry: WorkspaceStore
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "replay-without-jobs"]))
      if relaunch {
        capture.pause()
        retry = makeStore(cacheRoot: folder)
        retry.state = try cache.load(identity: owner)
      } else { retry = capture }
      if !relaunch { retry.config = try await retry.client!.config() }
      else { check(retry.config == nil, "S-03 a cold replay starts without a configuration snapshot") }
      await retry.flush()
      check(try await waitForReconnect { !retry.syncing }, "S-03 replay settles after restoring storage")
      check(retry.config?.capabilities.voiceJobs == false, "S-03 the service temporarily withdrew shared jobs")
      let paused: ReceiptCounts = try await control.request("qa-counts")
      let waitingLedger = try cache.load(identity: owner)
      check(paused.admissions == held.admissions && retry.pending.isEmpty &&
        waitingLedger?.pendingTranscriptions?.count == 1 && waitingLedger?.pendingTranscriptions?.first?.id == media.id &&
        waitingLedger?.pendingTranscriptions?.first?.assetID == sent.asset?.id,
        "S-03 a service downgrade cannot erase the frozen choice or silently fall back to another recognizer")
      guard let waiting = retry.records.first, case .waiting = retry.voiceTextState(for: waiting) else {
        throw WorkspaceError.invalidResponse
      }
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "shared-restored"]))
      let epoch = retry.connectionOwnerEpoch!
      retry.networkPathChanged(available: false, epoch: epoch)
      retry.networkPathChanged(available: true, epoch: epoch)
      check(try await waitForReconnect { !retry.syncing && retry.records.first?.voiceProcessing?.isActive == true },
        "S-03 reconnect discovers that shared jobs are available without another launch or upload")
      let settled: ReceiptCounts = try await control.request("qa-counts")
      check(settled.creates == held.creates && settled.uploads == before.uploads + 1 &&
        (settled.receiptReplays ?? 0) == (before.receiptReplays ?? 0) + 1 &&
        settled.admissions == before.admissions + 1 && settled.keys.last?.lowercased() == media.id.uuidString.lowercased(),
        "S-03 replay only the frozen request, never its upload or a second transcription")
      let ledger = try cache.load(identity: owner)
      check(ledger?.pending.items.isEmpty == true && ledger?.pendingTranscriptions?.isEmpty != false &&
        ledger?.records.count == 1 && ledger?.records.first?.id == sent.recordID &&
        ledger?.records.first?.voiceProcessing?.isActive == true, "S-03 one verified recording survives a second reopen")
      let bytes = try await files.bytes(media, owner: owner)
      check(bytes == (try Data(contentsOf: input)), "S-03 acknowledgement recovery never changes the local audio bytes")
      retry.pause()
    }
    for relaunch in [false, true] { try await checkReceiptRecovery(relaunch) }
    @MainActor func checkImmediateReceipt(_ mode: String) async throws {
      let phone = makeStore(cacheRoot: root.appendingPathComponent(mode))
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "admission-uncertain"]))
      phone.config = try await control.config()
      let id = UUID().uuidString.lowercased()
      let original: RecordResponse = try await control.request("records", method: "POST", body: control.json([
        "id": id, "text": "", "kind": "audio", "assets": [audio.id], "captured_at": "2026-11-11T00:00:00Z"]))
      phone.state?.records = [original.record]
      let key = UUID()
      phone.state?.pendingTranscriptions = [.init(id: key, recordID: id, expectedVersion: 1, assetID: audio.id)]
      await phone.flush()
      check(phone.syncNoteItems.map(\.id) == [id] && phone.syncNoteItems.first?.status == .requested,
        "T-03 a lost receipt stays in the list under its original note identity")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": mode]))
      await phone.flush()
      let expected: SyncNoteItem.Status = mode == "receipt-failed" ? .failed : .review
      check(phone.state?.pendingTranscriptions?.isEmpty == true && phone.hasSyncNoteActivity && phone.hasSyncNoteIssue &&
        phone.syncNoteItems.map(\.id) == [id] && phone.syncNoteItems.first?.status == expected,
        "U-10 the first receipt can already be a terminal result that needs attention")
      let final: Counts = try await control.request("qa-counts")
      check(final.keys.filter { $0.lowercased() == key.uuidString.lowercased() }.count == 2,
        "T-03 recovering the first result reuses the original request key")
      phone.pause()
    }
    for mode in ["receipt-failed", "receipt-review"] { try await checkImmediateReceipt(mode) }
    @MainActor func checkFirstOfflineRecording() async throws {
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": ""]))
      let before: Counts = try await control.request("qa-counts")
      let coldRoot = root.appendingPathComponent("no-prior-voice-permission")
      let phone = makeStore(cacheRoot: coldRoot)
      phone.processingPrivacy = nil
      phone.state = CachedWorkspace(identity: owner)
      phone.transcribeNewVoice = true; phone.aiAfterCapture = true; phone.syncing = true
      let id = UUID()
      check(!phone.canQueueVoiceTranscription && !phone.shouldTranscribeNewVoice,
        "V-06 a device preference alone cannot authorize the first offline recording")
      check(await phone.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: id,
        createdAt: "2026-12-26T12:00:00Z", timezone: "UTC", recordingID: id),
        "V-06 saving the original is independent of permission verification")
      let snapshot = try WorkspaceCache(root: coldRoot).load(identity: owner)!
      check(snapshot.pending.items.first?.localMedia?.transcribeOnSend == false &&
        snapshot.pending.items.first?.requestsCaptureFeedback == false,
        "V-06 both choices remain off at the durable checkpoint")
      phone.pause()
      let fresh = makeStore(cacheRoot: coldRoot)
      fresh.processingPrivacy = nil
      fresh.state = snapshot
      fresh.config = try await control.config()
      await fresh.flush()
      guard let original = fresh.records.first(where: { $0.id == id.uuidString.lowercased() }) else {
        fatalError("V-06 reconnect must deliver an original without a processing permission")
      }
      check(fresh.pending.isEmpty && fresh.voiceCardAccess(for: original) == .unverified,
        "V-06 an unverified account sees a permissions route, not an enabled transcription action")
      grantSyntheticProcessing(fresh)
      fresh.processingPrivacy?.voiceTranscription = false
      let denied = await fresh.transcribeSavedVoice(original, requestID: UUID())
      check(fresh.voiceCardAccess(for: original) == .off && !denied,
        "V-06 a disabled account cannot submit through an old transcription action")
      grantSyntheticProcessing(fresh)
      await fresh.flush()
      let after: Counts = try await control.request("qa-counts")
      check(after.creates == before.creates + 1 && after.admissions == before.admissions &&
        after.legacy == before.legacy && after.feedback == before.feedback &&
        fresh.voiceCardAccess(for: original) == .available,
        "V-06 enabling permission later never processes the backlog")
      let request = UUID()
      check(await fresh.transcribeSavedVoice(original, requestID: request),
        "V-06 the saved original can still be transcribed explicitly")
      let explicit: Counts = try await control.request("qa-counts")
      check(explicit.admissions == before.admissions + 1 && explicit.feedback == before.feedback &&
        explicit.keys.last?.lowercased() == request.uuidString.lowercased(),
        "V-06 only the selected recording is admitted once and no reply is requested")
      fresh.pause()
    }
    try await checkFirstOfflineRecording()
    @MainActor func checkProbeWhileUploading() async throws {
      struct ProbeCounts: Decodable, Sendable {
        var attempts: Int; var admissions: Int; var configurationReads: Int; var creates: Int
      }
      let phone = makeStore(cacheRoot: root.appendingPathComponent("configuration-wakeup"))
      phone.state = journal
      let control = phone.client!, epoch = phone.connectionOwnerEpoch!
      let original = journal.records.first!
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "configuration-hold-upload"]))
      let before: ProbeCounts = try await control.request("qa-counts")
      let other = UUID()
      check(await phone.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: other,
        createdAt: "2026-11-11T00:00:00Z", timezone: "UTC", transcribe: false), "N-11 stage an unrelated long upload")
      check(try await waitForReconnect {
        guard case .waiting = phone.voiceTextState(for: original) else { return false }
        let during: ProbeCounts = try await control.request("qa-counts")
        return during.attempts == before.attempts + 1
      }, "N-11 the unrelated task owns the upload lane during configuration cooldown")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": ""]))
      phone.networkPathChanged(available: false, epoch: epoch)
      phone.networkPathChanged(available: true, epoch: epoch)
      await phone.discoverConfiguration()
      await phone.flush()
      let prior: ProbeCounts = try await control.request("qa-counts")
      check(prior.configurationReads == before.configurationReads + 1 && prior.admissions == before.admissions,
        "N-11 foreground discovery and path recovery honor the same server deadline")
      check(try await waitForReconnect { phone.state?.pendingTranscriptions?.isEmpty == true },
        "N-11 deadline wakes a second voice pass without waiting for upload or polling")
      let after: ProbeCounts = try await control.request("qa-counts")
      check(phone.syncing && phone.pending.first?.id == other && after.configurationReads == prior.configurationReads + 1 &&
        after.creates == before.creates && after.admissions == before.admissions + 1,
        "N-11 one configuration read and one admission recover the original independently")
      let _: Ack = try await control.request("qa-release-upload", method: "POST", body: control.json([String:String]()))
      check(try await waitForReconnect { !phone.syncing }, "N-11 finish the isolated upload")
      phone.pause()
    }
    try await checkProbeWhileUploading()
    @MainActor func checkAdmissionWhileAway() async throws {
      let phone = makeStore(cacheRoot: root.appendingPathComponent("maps-admission"))
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": ""]))
      phone.config = try await control.config()
      phone.transcribeNewVoice = true
      let epoch = phone.connectionOwnerEpoch!
      let id = UUID(), key = id.uuidString.lowercased()
      let before: Counts = try await control.request("qa-counts")
      phone.networkPathChanged(available: false, epoch: epoch)
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "offline-capture"]))
      check(await phone.queueMediaCapture(input, owner: owner, mime: "audio/wav", id: id,
        createdAt: "2026-11-30T00:00:00Z", timezone: "UTC", recordingID: id),
        "V-08 keep the offline recording before switching apps")
      check(try await waitForReconnect { !phone.syncing && phone.syncDeliveryIssue != nil },
        "V-08 foreground upload finished offline")
      guard let media = phone.pending.first?.localMedia else { throw WorkspaceError.invalidResponse }
      var released = 0
      check(phone.beginRecordingWindow(release: { released += 1 }) != nil, "V-08 request background time")
      phone.pause()
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "admission-uncertain"]))
      phone.networkPathChanged(available: true, epoch: epoch)
      check(try await waitForReconnect {
        !phone.syncing && phone.pending.isEmpty && phone.state?.pendingTranscriptions?.first?.recordID == key
      }, "V-08 the original crossed the wire but the speech receipt was lost")
      phone.networkPathChanged(available: false, epoch: epoch)
      phone.networkPathChanged(available: true, epoch: epoch)
      check(try await waitForReconnect {
        !phone.syncing && phone.records.contains { $0.id == key && $0.voiceProcessing?.assetID == audio.id }
      }, "V-08 the second path restores only the missing speech receipt")
      let after: Counts = try await control.request("qa-counts")
      check(after.creates == before.creates + 1 && after.admissions == before.admissions + 2 &&
        Set(after.keys.suffix(2).map { $0.lowercased() }) == [media.id.uuidString.lowercased()] &&
        after.feedback == before.feedback && released == 1,
        "V-08 no second note, unrelated feedback or duplicate operation key")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": ""]))
    }
    try await checkAdmissionWhileAway()
    @MainActor func checkWithdrawDuringRecognition(diskFault: Bool) async throws {
      struct ChatCounts: Decodable, Sendable { let chatPosts: Int }
      let folder = root.appendingPathComponent(UUID().uuidString)
      let phone = makeStore(cacheRoot: folder)
      let before: ChatCounts = try await control.request("qa-counts")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "hold-chat-result"]))
      phone.config = try await phone.client!.config()
      check(await phone.stageChatMedia(input, mime: "audio/wav", transcribe: true),
        "G-09 the new voice message has its own recording")
      await phone.sendMessage()
      guard let pending = phone.pendingMessages.first, let media = pending.attachments?.first,
        media.voiceJobID != nil, phone.canKeepVoiceMessage(pending) else { throw WorkspaceError.invalidResponse }
      var frozen = pending
      frozen.wireBody = Data("already sent or waiting for its receipt".utf8)
      check(!phone.canKeepVoiceMessage(frozen), "G-09 an ambiguous send can never promise recall")
      let read = Task { await phone.flush() }
      let ready: Ack = try await control.request("qa-chat-result-ready")
      check(ready.ok, "G-09 recognition result is held in flight")
      phone.messageDraft = "Synthetic next message"
      if diskFault {
        let backup = root.appendingPathComponent(UUID().uuidString)
        try FileManager.default.moveItem(at: folder, to: backup)
        try Data("Synthetic no space".utf8).write(to: folder)
        check(await phone.keepVoiceMessage(pending.id) == .failed,
          "G-09 failed persistence cannot produce a successful draft receipt")
        try FileManager.default.removeItem(at: folder)
        try FileManager.default.moveItem(at: backup, to: folder)
        check(phone.pendingMessages.first?.id == pending.id && phone.unsentMessageDrafts.isEmpty,
          "G-09 rollback restores the previous queue, with sending paused")
      }
      var replacement: UUID?
      if !diskFault, case let .saved(id) = await phone.keepVoiceMessage(pending.id) { replacement = id }
      let _: Ack = try await control.request("qa-release-chat-result", method: "POST", body: control.json([String:String]()))
      await read.value
      await phone.flush()
      if diskFault, case let .saved(id) = await phone.keepVoiceMessage(pending.id) { replacement = id }
      guard let replacement, let snapshot = try WorkspaceCache(root: folder).load(identity: owner),
        let draft = snapshot.messageDrafts?.first, let kept = draft.attachments?.first else {
        throw WorkspaceError.invalidResponse
      }
      check(draft.id == replacement && replacement != pending.id && snapshot.pendingMessages.isEmpty &&
        snapshot.messageDrafts?.count == 1 && kept.id == media.id && kept.source == media.source &&
        kept.transcribeOnSend == false && kept.voiceJobID == nil && kept.transcript == nil,
        "G-09 cold recovery preserves the exact original without accepting delayed words or restarting speech")
      let originalBytes = try Data(contentsOf: input)
      check(try await files.bytes(kept, owner: owner) == originalBytes, "G-09 the recording is still available offline")
      let after: ChatCounts = try await control.request("qa-counts")
      check(after.chatPosts == before.chatPosts && phone.messages.isEmpty && phone.messageDraft == "Synthetic next message",
        "G-09 no message POST and no overwrite of later writing")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": ""]))
    }
    try await checkWithdrawDuringRecognition(diskFault: false)
    try await checkWithdrawDuringRecognition(diskFault: true)
    @MainActor func checkWithdrawBeforeLegacySpeech() async throws {
      let phone = makeStore(cacheRoot: root.appendingPathComponent("legacy-withdraw"))
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": "privacy-held"]))
      phone.config = try await control.config()
      phone.config?.capabilities.voiceJobs = false
      check(await phone.stageChatMedia(input, mime: "audio/wav", transcribe: true), "G-09 legacy attachment staged")
      let item = QueuedMessage(text: "", sources: [], requestAI: false, createdAt: "2026-11-06T00:00:00Z",
        attachments: phone.chatMedia)
      phone.state?.pendingMessages = [item]
      phone.chatMedia = []
      phone.processingPrivacy = nil
      let before: Counts = try await control.request("qa-counts")
      let read = Task { await phone.flush() }
      let blocked: Ack = try await control.request("qa-privacy-barrier")
      check(blocked.ok, "G-09 the original waits for a fresh permission read")
      guard case .saved = await phone.keepVoiceMessage(item.id) else { throw WorkspaceError.invalidResponse }
      let _: Ack = try await control.request("qa-release-privacy", method: "POST", body: control.json([String:String]()))
      await read.value
      let after: Counts = try await control.request("qa-counts")
      check(after.legacy == before.legacy && after.creates == before.creates && phone.messages.isEmpty &&
        phone.pendingMessages.isEmpty && phone.conversationUnsentMessageDrafts.count == 1,
        "G-09 a late legacy permission response cannot initiate recognition or send")
      let _: Ack = try await control.request("qa-mode", method: "POST", body: control.json(["mode": ""]))
    }
    try await checkWithdrawBeforeLegacySpeech()
    @MainActor func checkWithdrawMiddleMessage() async throws {
      let folder = root.appendingPathComponent("held-middle")
      try Data("Synthetic unwritable workspace".utf8).write(to: folder)
      let disk = WorkspaceDisk(cache: WorkspaceCache(root: folder))
      let phone = makeStore(diskOverride: disk)
      phone.config = try await control.config()
      check(await phone.stageChatMedia(input, mime: "audio/wav"), "G-09 middle attachment staged")
      let original = ["A", "B", "C"].map { text in
        QueuedMessage(text: text, sources: [], requestAI: false, createdAt: "2026-11-06T00:00:00Z",
          attachments: text == "B" ? phone.chatMedia : nil, notBefore: .distantFuture)
      }
      phone.state?.pendingMessages = original
      let ready = AsyncStream<Void>.makeStream(), release = DispatchSemaphore(value: 0)
      let blocker = Task.detached { await disk.holdVoiceMove(ready.continuation, release: release) }
      var events = ready.stream.makeAsyncIterator()
      _ = await events.next()
      let move = Task { await phone.keepVoiceMessage(original[1].id) }
      for _ in 0..<1000 {
        if !phone.unsentMessageDrafts.isEmpty { break }
        await Task.yield()
      }
      let provisional = phone.unsentMessageDrafts.first
      check(provisional != nil && phone.conversationUnsentMessageDrafts.isEmpty && phone.recoverableCaptures.isEmpty,
        "G-09 a provisional replacement is not exposed for editing")
      if let provisional { phone.updateUnsentCapture(provisional.id, text: "Should not reach disk") }
      check(phone.unsentMessageDrafts.first?.text == "B", "G-09 no edit can target an uncommitted replacement")
      release.signal(); await blocker.value
      check(await move.value == .failed && phone.pendingMessages == original && phone.unsentMessageDrafts.isEmpty,
        "G-09 failed withdrawal of B leaves A, B and C in the original order")
    }
    try await checkWithdrawMiddleMessage()
    @MainActor func checkInterviewChoices() async throws {
      let folder = root.appendingPathComponent("interview")
      let phone = makeStore(cacheRoot: folder)
      phone.config = try await control.config()
      phone.syncing = true
      phone.aiAfterCapture = false
      let before: Counts = try await control.request("qa-counts")
      let identifiers = [UUID(), UUID(), UUID()]
      for (index, id) in identifiers.enumerated() {
        let sound = folder.deletingLastPathComponent().appendingPathComponent(id.uuidString + ".wav")
        var bytes = try Data(contentsOf: input)
        bytes.append(UInt8(index))
        try bytes.write(to: sound)
        check(await phone.queueMediaCapture(sound, owner: owner, mime: "audio/wav", id: id,
          createdAt: "2026-12-27T01:02:0\(index)Z", timezone: "UTC", transcribe: index != 0, duration: 12),
          "J-02 an interview recording has its own local receipt")
      }
      guard let privateTake = phone.pending.first(where: { $0.id == identifiers[2] }),
        let media = privateTake.localMedia, let authorized = phone.pending.first(where: { $0.id == identifiers[1] })?.localMedia
      else { throw WorkspaceError.invalidResponse }
      check(await phone.setVoiceHold(true, capture: privateTake, sessionID: phone.writingSessionID),
        "J-02 keep the third interview as an unsent draft before any upload")
      let retained = try await files.bytes(media, owner: owner)
      guard let snapshot = try WorkspaceCache(root: folder).load(identity: owner) else { throw WorkspaceError.invalidResponse }
      check(snapshot.pending.items.count == 3 && snapshot.pending.items.first?.localMedia?.transcribeOnSend == false &&
        snapshot.pending.items.last?.isHeldVoiceDraft == true, "J-02 all three choices survive the offline checkpoint")
      phone.pause()
      let fresh = makeStore(cacheRoot: folder)
      fresh.state = snapshot
      fresh.config = try await control.config()
      fresh.aiAfterCapture = false
      await fresh.flush()
      await fresh.flush()
      let after: Counts = try await control.request("qa-counts")
      let admitted = after.keys.dropFirst(before.keys.count).map { $0.lowercased() }
      check(after.creates == before.creates + 2 && admitted == [authorized.id.uuidString.lowercased()] &&
        after.feedback == before.feedback && after.legacy == before.legacy,
        "J-02 only the selected interview is transcribed and no AI feedback is dispatched")
      check(fresh.pending.count == 1 && fresh.pending.first?.id == privateTake.id &&
        fresh.pending.first?.isHeldVoiceDraft == true && fresh.pending.first?.asset == nil &&
        fresh.messages.isEmpty, "J-02 the third interview remains on this device after two reconnects")
      check(try await files.bytes(media, owner: owner) == retained, "J-02 the private interview remains byte-identical")
    }
    try await checkInterviewChoices()
    print("\(checks) shared voice model checks, 0 failures")
  }
}
