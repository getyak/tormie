import Foundation

@main struct LiveCoreTests {
  static func main() async throws {
    var failures = 0
    var checks = 0
    func check(_ condition: Bool, _ name: String) {
      checks += 1
      if condition {
        print("PASS \(name)")
      } else {
        failures += 1
        print("FAIL \(name)")
      }
    }
    let a = UUID()
    let decoder = JSONDecoder()
    decoder.keyDecodingStrategy = .convertFromSnakeCase
    let restoredProof = try decoder.decode(AuthResponse.self, from: Data("{\"user\":null,\"session\":{\"expires_at\":\"2030-01-01T00:00:00Z\"}}".utf8))
    check(restoredProof.effectiveExpiresAt == "2030-01-01T00:00:00Z",
      "Restoration reads the server's nested renewed expiry")
    let legacyProof = try decoder.decode(AuthResponse.self, from: Data("{\"expires_at\":\"2029-01-01T00:00:00Z\"}".utf8))
    check(legacyProof.effectiveExpiresAt == "2029-01-01T00:00:00Z",
      "Legacy sign-in expiry remains readable")
    let b = UUID()
    let first = try WorkspaceIdentity(baseURL: URL(string: "https://service.example/")!, userID: a)
    let same = try WorkspaceIdentity(baseURL: URL(string: "https://service.example")!, userID: a)
    let otherUser = try WorkspaceIdentity(
      baseURL: URL(string: "https://service.example")!, userID: b)
    let otherServer = try WorkspaceIdentity(
      baseURL: URL(string: "https://other.example")!, userID: a)
    check(first.storageKey == same.storageKey, "Trailing slash does not fork one account cache")
    check(
      first.storageKey != otherUser.storageKey && first.storageKey != otherServer.storageKey,
      "Cache separates user UUID and service origin")
    check(
      (try? WorkspaceIdentity(baseURL: URL(string: "http://service.example")!, userID: a)) == nil,
      "Remote services require HTTPS")
    check(
      (try? WorkspaceIdentity(baseURL: URL(string: "http://127.0.0.1:4318")!, userID: a)) != nil,
      "Local development accepts loopback HTTP")
    check(
      (try? WorkspaceIdentity(baseURL: URL(string: "https://secret@service.example")!, userID: a))
        == nil, "Service URLs reject embedded credentials")
    var outbox = CaptureOutbox()
    let capture = QueuedCapture(text: "  Original words\n", createdAt: "2026-10-30T01:02:03.000Z")
    outbox.enqueue(capture)
    outbox.enqueue(capture)
    check(outbox.items.count == 1, "Repeated save does not duplicate one queued operation")
    let bytes = try JSONEncoder().encode(outbox)
    var restored = try JSONDecoder().decode(CaptureOutbox.self, from: bytes)
    check(
      restored.items.first?.text == "  Original words\n" && restored.items.first?.id == capture.id,
      "Offline retry preserves text and stable idempotency ID")
    restored.acknowledge(UUID())
    check(restored.items.count == 1, "Unrelated acknowledgements do not discard pending captures")
    restored.acknowledge(capture.id)
    check(restored.items.isEmpty, "Confirmed upload removes only its operation")
    let ref = SourceReference(recordID: "r1", version: 1, quote: "old text")
    check(
      ref.contextKey == SourceReference(recordID: "r1", version: 1, quote: "old text").contextKey,
      "Reopening exact source version reuses context")
    check(
      ref.contextKey != SourceReference(recordID: "r1", version: 2, quote: "new text").contextKey,
      "New original version receives separate reference context")
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(
      "tormie-tests-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let cache = WorkspaceCache(root: root)
    let state = CachedWorkspace(identity: first, pending: outbox)
    try cache.save(state)
    check(
      try cache.load(identity: first)?.pending.items.first?.text == capture.text,
      "Atomic cache write retains pending original")
    check(
      try cache.load(identity: otherUser) == nil,
      "Another account cannot load previous account queue")
    let message = QueuedMessage(
      text: "  A sent original\n", sources: [ref], requestAI: false,
      createdAt: "2026-10-30T01:02:03Z")
    var withMessage = state
    withMessage.pendingMessages = [message]
    let restoredMessage = try JSONDecoder().decode(
      CachedWorkspace.self, from: JSONEncoder().encode(withMessage)
    ).pendingMessages.first
    check(
      restoredMessage?.id == message.id && restoredMessage?.sources.first?.version == 1
        && restoredMessage?.text == "  A sent original\n",
      "Message retry retains its own ID, original text and cited version")
    let disk = WorkspaceDisk(cache: cache)
    try await disk.save(withMessage, revision: 2)
    try await disk.save(CachedWorkspace(identity: first), revision: 1)
    let latest = try await disk.load(identity: first)
    check(
      latest?.pendingMessages.first?.id == message.id,
      "Delayed cache snapshot cannot erase a newer pending message")
    let newest = ServiceRecord(
      id: "r", text: "Current original", kind: "text", capturedAt: "2026-10-30T01:02:03.000Z",
      version: 2)
    let stale = ServiceRecord(
      id: "r", text: "Earlier original", kind: "text", capturedAt: "2026-10-30T01:02:03.000Z",
      version: 1)
    let merged = RecordMerge.apply(existing: [newest], incoming: [stale])
    check(
      merged.first?.text == "Current original" && merged.first?.version == 2,
      "Historical sync replay cannot replace a newer original with an earlier version")
    let localTime = ServiceRecord(
      id: "east", text: "Earlier absolute time", kind: "text",
      capturedAt: "2026-10-30T09:00:00+08:00", version: 1)
    let utcTime = ServiceRecord(
      id: "utc", text: "Later absolute time", kind: "text", capturedAt: "2026-10-30T02:00:00.000Z",
      version: 1)
    check(
      RecordMerge.apply(existing: [localTime], incoming: [utcTime]).first?.id == "utc",
      "Record order compares absolute dates with offsets and fractional seconds")
    let location = CaptureLocationSnapshot(latitude: 1.35208, longitude: 103.81984, horizontalAccuracyMeters: 120,
      capturedAt: "2026-11-08T12:00:00Z", precision: "reduced")
    let context = RecordCaptureContext(writingStartedAt: "2026-11-08T11:55:00Z", timezone: "Asia/Singapore", locale: "zh_CN", location: location)
    var contextual = capture; contextual.captureContext = context
    let client = try ServiceClient(baseURL: URL(string: "https://service.example")!)
    let payload = try JSONSerialization.jsonObject(with: client.captureBody(contextual)) as! [String: Any]
    let metadata = payload["meta"] as! [String: Any]
    let wire = metadata["capture_context"] as! [String: Any]
    check(wire["format"] as? String == "markdown" && wire["writing_started_at"] as? String == context.writingStartedAt, "Capture context retains authored format and writing start separately from save time")
    let decodedMetadata = try decoder.decode(RecordMetadata.self, from: JSONSerialization.data(withJSONObject: metadata))
    let foreignMetadata = try decoder.decode(RecordMetadata.self, from: Data("{\"capture_context\":{\"future_schema\":2},\"source\":\"another-client\"}".utf8))
    check(foreignMetadata.captureContext == nil && foreignMetadata.source == "another-client", "Unknown optional capture schemas never hide another client's original")
    check(decodedMetadata.captureContext == context, "Location precision, time, source and locale survive the service wire format")
    check(location.markdown.contains("1.35208, 103.81984") && location.markdown.contains("±120 m"), "Visible location includes coordinates, uncertainty and map destination for later source quoting")
    var writingState = state
    writingState.writingDraft = RecordWritingDraft(text: "**Original**\n" + location.markdown, context: context, attachmentID: capture.id)
    try cache.save(writingState)
    let reopened = try cache.load(identity: first)
    check(reopened?.writingDraft?.context == context && reopened?.writingDraft?.attachmentID == capture.id, "Writing recovery keeps owner-bound location and original attachment association")
    check(try cache.load(identity: otherUser) == nil, "Another identity cannot read a writing draft")
    check(try JSONDecoder().decode(QueuedCapture.self, from: Data("{\"text\":\"legacy\",\"createdAt\":\"2026-11-01\",\"id\":\"00000000-0000-0000-0000-000000000001\"}".utf8)).captureContext == nil, "Legacy queues decode without invented context")
    print("\(checks) live core checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
