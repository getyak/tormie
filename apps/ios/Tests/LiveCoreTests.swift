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
    check(location.markdown.contains("1.35208, 103.81984") && location.markdown.contains("±120 m"), "Legacy location text remains recognizable in old drafts")
    let desktopPlace = try decoder.decode(RecordMetadata.self, from: Data(#"{"capture_context":{"place_text":"Local cafe"}}"#.utf8))
    check(desktopPlace.captureContext?.savedLocationLabel == "Local cafe", "Desktop places do not require mobile writing metadata")
    var selected = context
    let station = SelectedCapturePlace(id: "osm:N123", label: "上海站", detail: "Shanghai", latitude: 31, longitude: 121, precision: "place", aliases: ["Shanghai Railway"])
    selected.replacePlace(station)
    contextual.captureContext = selected
    let selectedPayload = try JSONSerialization.jsonObject(with: client.captureBody(contextual)) as! [String: Any]
    let selectedMeta = selectedPayload["meta"] as! [String: Any]
    let restoredSelection = try decoder.decode(RecordMetadata.self, from: JSONSerialization.data(withJSONObject: selectedMeta))
    check(restoredSelection.captureContext?.selectedPlace == station && selected.location == nil && station.matches("railway"), "Explicit places survive delivery without the previous device fix")
    selected.replacePlace(text: "Local cafe")
    check(selected.selectedPlace == nil && selected.savedLocationLabel == "Local cafe", "A typed place replaces the previous selection")
    selected.replacePlace()
    check(selected.savedLocationLabel == nil, "Removing a place clears every location representation")
    let district = CapturePlace.resolved(locality: "武汉市", subLocality: "武昌区", subAdministrativeArea: nil,
      administrativeArea: "湖北省", countryCode: "CN", precise: true)
    check(district?.label == "武汉市 · 武昌区", "A mainland city and district form one short label")
    check(CapturePlace.resolved(locality: "广水市", subLocality: nil, subAdministrativeArea: "随州市",
      administrativeArea: "湖北省", countryCode: "CN", precise: true)?.label == "随州市 · 广水市",
      "A county-level city can be paired with the prefecture-level city")
    check(CapturePlace.resolved(locality: "西湖区", subLocality: "某某公园", subAdministrativeArea: "杭州市",
      administrativeArea: "浙江省", countryCode: "CN", precise: true)?.label == "杭州市 · 西湖区",
      "A landmark never takes the district’s place")
    check(CapturePlace.resolved(locality: "Beijing", subLocality: "Dongcheng", subAdministrativeArea: nil,
      administrativeArea: nil, countryCode: "CN", precise: true, formattedCity: "Beijing",
      postalDistrict: "Dongcheng")?.label == "Beijing · Dongcheng",
      "A romanized postal district does not need an English district suffix")
    check(CapturePlace.resolved(locality: "Guangshui", subLocality: nil, subAdministrativeArea: "Suizhou",
      administrativeArea: "Hubei", countryCode: "CN", precise: true, formattedCity: "Guangshui")?.label == "Guangshui",
      "Unconfirmed romanized names do not invent a city and district hierarchy")
    check(CapturePlace.resolved(locality: "海淀区", subLocality: nil, subAdministrativeArea: nil,
      administrativeArea: "北京市", countryCode: "CN", precise: false)?.label == "北京市",
      "Approximate permission never implies a district")
    check(CapturePlace.resolved(locality: "Cupertino", subLocality: "Apple Park", subAdministrativeArea: "Santa Clara County",
      administrativeArea: "California", countryCode: "US", precise: true)?.label == "Cupertino · Santa Clara County",
      "A structured county is usable outside mainland China")
    check(CapturePlace.resolved(locality: "Oslo", subLocality: nil, subAdministrativeArea: " oslo ",
      administrativeArea: nil, countryCode: "NO", precise: true)?.label == "Oslo", "Duplicate names collapse to a city")
    check(CapturePlace.resolved(locality: nil, subLocality: "Street name", subAdministrativeArea: nil,
      administrativeArea: "Some province", countryCode: nil, precise: true) == nil, "A missing city never produces a guessed place")
    contextual.captureContext = RecordCaptureContext(place: district)
    let placePayload = try JSONSerialization.jsonObject(with: client.captureBody(contextual)) as! [String: Any]
    let placeMetadata = placePayload["meta"] as! [String: Any]
    let placeWire = placeMetadata["capture_context"] as! [String: Any]
    let decodedPlace = try decoder.decode(RecordMetadata.self, from: JSONSerialization.data(withJSONObject: placeMetadata))
    check(decodedPlace.captureContext?.place == district && placeWire["location"] == nil && placePayload["text"] as? String == capture.text,
      "New places round-trip as metadata with no raw location or changes to the original")
    var writingState = state
    writingState.writingDraft = RecordWritingDraft(text: "**Original**\n" + location.markdown, context: context, attachmentID: capture.id)
    try cache.save(writingState)
    let reopened = try cache.load(identity: first)
    check(reopened?.writingDraft?.context == context && reopened?.writingDraft?.attachmentID == capture.id, "Writing recovery keeps owner-bound location and original attachment association")
    check(try cache.load(identity: otherUser) == nil, "Another identity cannot read a writing draft")
    check(try JSONDecoder().decode(QueuedCapture.self, from: Data("{\"text\":\"legacy\",\"createdAt\":\"2026-11-01\",\"id\":\"00000000-0000-0000-0000-000000000001\"}".utf8)).captureContext == nil, "Legacy queues decode without invented context")
    var portrait = ChatMediaDraft(owner: first, filename: "portrait.heic", fileExtension: "heic",
      mime: "image/heic", size: 20, sha256: "synthetic-1", createdAt: capture.createdAt, timezone: "UTC")
    var landscape = ChatMediaDraft(owner: first, filename: "landscape.png", fileExtension: "png",
      mime: "image/png", size: 24, sha256: "synthetic-2", createdAt: capture.createdAt, timezone: "UTC")
    portrait.asset = ServiceAsset(id: "receipt-1")
    landscape.asset = ServiceAsset(id: "receipt-2")
    var photoNote = QueuedCapture(text: "  Synthetic photo note\n", createdAt: capture.createdAt,
      kind: "image", asset: portrait.asset, localMedia: portrait)
    let legacyPhotoNote = try JSONDecoder().decode(QueuedCapture.self, from: JSONEncoder().encode(photoNote))
    check(legacyPhotoNote.recordOriginals == [portrait], "A previously saved single-image draft still opens as one original")
    photoNote.recordOriginals = [portrait, landscape]
    let savedPhotoNote = try JSONDecoder().decode(QueuedCapture.self, from: JSONEncoder().encode(photoNote))
    let photoPayload = try JSONSerialization.jsonObject(with: client.captureBody(savedPhotoNote)) as! [String: Any]
    let photoAssets = photoPayload["assets"] as? [[String: Any]]
    check(savedPhotoNote.recordOriginals == [portrait, landscape]
      && photoAssets?.compactMap({ $0["id"] as? String }) == ["receipt-1", "receipt-2"]
      && photoPayload["text"] as? String == photoNote.text,
      "One record body carries all uploaded photo originals in their durable selection order")
    landscape.asset = nil
    photoNote.recordOriginals = [portrait, landscape]
    check((try? client.captureBody(photoNote)) == nil, "An incomplete photo upload cannot freeze or send a partial note")
    print("\(checks) live core checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
