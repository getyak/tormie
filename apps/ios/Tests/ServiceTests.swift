import Foundation

@main struct ServiceTests {
  static func main() async throws {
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
    let url = URL(string: CommandLine.arguments[1])!
    let signedOut = try ServiceClient(baseURL: url)
    struct TransportEcho: Decodable, Sendable {
      var connection: Int
      var authorization: String
      var owner: String
      var cookie: String
    }
    let firstOwner = UUID(), secondOwner = UUID()
    let firstClient = try ServiceClient(baseURL: url, token: "synthetic-first", expectedUserID: firstOwner)
    let secondClient = try ServiceClient(baseURL: url, token: "synthetic-second", expectedUserID: secondOwner)
    let firstTransport: TransportEcho = try await firstClient.request("transport/probe")
    let repeatedTransport: TransportEcho = try await firstClient.request("transport/probe")
    check(firstTransport.connection == repeatedTransport.connection,
      "Sequential API reads reuse their live connection")
    let secondTransport: TransportEcho = try await secondClient.request("transport/probe")
    let anonymousTransport: TransportEcho = try await signedOut.request("transport/probe")
    check(secondTransport.authorization == "Bearer synthetic-second"
      && secondTransport.owner == secondOwner.uuidString.lowercased()
      && firstTransport.owner == firstOwner.uuidString.lowercased()
      && anonymousTransport.authorization.isEmpty && anonymousTransport.owner.isEmpty,
      "Pooled transport never caches another account's response or authorization")
    check([firstTransport, repeatedTransport, secondTransport, anonymousTransport].allSatisfy { $0.cookie.isEmpty },
      "Pooled requests cannot save or replay session cookies")
    let cancelledRead = Task { () throws -> TransportEcho in try await firstClient.request("transport/slow") }
    try await Task.sleep(for: .milliseconds(30))
    cancelledRead.cancel()
    _ = try? await cancelledRead.value
    let survivor: TransportEcho = try await secondClient.request("transport/probe")
    check(survivor.authorization == "Bearer synthetic-second", "Cancelling one read preserves other account requests")
    let config = try await signedOut.config()
    check(
      config.auth.mode == "server" && config.capabilities.sync && !config.capabilities.ai,
      "Service readiness comes from its actual capabilities")
    check(config.capabilities.notePlaces == true, "The service advertises Places explicitly")
    let auth = try await signedOut.signIn(email: "synthetic@example.test", password: " pass ")
    check(
      auth.user?.id.uuidString.lowercased() == "12345678-1234-4234-8234-123456789012"
        && auth.accessToken != nil, "Email login preserves password and requests native session")
    let client = try ServiceClient(baseURL: url, token: auth.accessToken)
    let placesClient = try ServiceClient(baseURL: url, token: auth.accessToken, expectedUserID: auth.user?.id)
    let notesMap = try await placesClient.notePlaces()
    guard let place = notesMap.places.first, let linkedNote = place.notes.first else {
      fatalError("Missing synthetic Places fixture")
    }
    check(place.place.precision == .area && place.place.selectionToken == nil && linkedNote.role == .captured
      && notesMap.unlocated.first?.role == nil, "Places preserves area precision and leaves unlocated notes without a role")
    let savedMatches = try await placesClient.searchSavedNotePlaces(query: "Test alias")
    check(savedMatches.places.first?.id == place.id, "Map search uses the account’s saved places and their aliases")
    let suggestions = try await placesClient.searchNotePlaces(recordID: linkedNote.id)
    check(suggestions.discoveryAvailable && suggestions.places.first?.selectionToken == "synthetic-selection",
      "Existing record suggestions use first-party search and return a selection token")
    let candidate = try await placesClient.searchNotePlaces(query: "Test + 市 & Park", discover: true)
    check(candidate.places.first?.precision == .place && candidate.discoveryUnavailable == true,
      "Explicit discovery sends only its editable query and preserves provider fallback")
    let updatedPlaces = try await placesClient.setNotePlace(recordID: linkedNote.id, role: .mentioned,
      selectionToken: suggestions.places.first?.selectionToken)
    check(updatedPlaces.places.first?.notes.first?.role == .mentioned,
      "Saving a selected place submits its opaque token and chosen role")
    let removedPlace = try await placesClient.setNotePlace(recordID: linkedNote.id, role: .mentioned, selectionToken: nil)
    check(removedPlace.places.isEmpty && removedPlace.unlocated.first?.id == linkedNote.id,
      "Removing one role submits an explicit null selection")
    let readingPage = try await client.records(query: "synthetic-page-size")
    check(readingPage.records.first?.text == "30", "Record requests use thirty-record batches over real HTTP")
    let page = try await client.records()
    check(
      page.records[0].meta?.sourceID == "synthetic-flomo-1"
        && page.records[0].meta?.sourceHash == "synthetic-source-fingerprint"
        && page.records[0].meta?.originalHTML == "<p>Synthetic</p>",
      "Imported source ID and original HTML decode without rendering")
    let next = try await client.records(cursor: page.nextCursor, query: "空 白 & ?")
    check(
      next.nextCursor == nil && next.total == 61,
      "Unicode search and opaque cursors survive URL encoding")
    let created = try await client.create(
      QueuedCapture(text: "  Original words\n", createdAt: "2026-10-30T01:02:03Z"))
    check(
      created.record.text == "  Original words\n",
      "Create sends exact original, iOS provenance, and stable retry identity")
    check(
      created.record.meta?.textLayer == "original_text",
      "Typed capture explicitly identifies its body as original text")
    let audioAsset = ServiceAsset(
      id: "synthetic-original-audio", sha256: "synthetic-hash", filename: "synthetic.m4a",
      mimeType: "audio/mp4", sizeBytes: 12, url: nil)
    let voice = try await client.create(
      QueuedCapture(
        text: "  Original words\n", createdAt: "2026-10-30T01:02:03Z", kind: "audio",
        asset: audioAsset, transcriptProvider: "synthetic-ASR"))
    check(
      voice.record.meta?.textLayer == "derived_transcript"
        && voice.record.meta?.transcript?.derived == true
        && voice.record.assets?.first?.id == audioAsset.id,
      "ASR body is derived while its original audio asset remains separately identified")
    let decoder = JSONDecoder()
    decoder.keyDecodingStrategy = .convertFromSnakeCase
    let caption = try decoder.decode(
      RecordMetadata.self,
      from: Data(
        """
        {"text_layer":"original_text","transcript":{"provider":"synthetic-ASR","derived":true,"original_asset_id":"synthetic-original-audio"}}
        """.utf8))
    let restoredCaption = try JSONDecoder().decode(
      RecordMetadata.self, from: JSONEncoder().encode(caption))
    check(
      restoredCaption.textLayer == "original_text" && restoredCaption.transcript?.derived == true,
      "Attached ASR metadata never reclassifies a typed caption, including after cache round-trip")
    check(
      voice.record.bodyIsDerivedTranscript, "Explicit ASR body marker enables transcript labels")
    var typedCaption = voice.record
    typedCaption.meta = restoredCaption
    check(
      !typedCaption.bodyIsDerivedTranscript,
      "Typed caption on an audio record keeps source-text labels")
    var rawAudio = voice.record
    rawAudio.meta = created.record.meta
    check(
      !rawAudio.bodyIsDerivedTranscript, "Original audio without ASR never gains a transcript label"
    )
    var legacyIOS = voice.record
    legacyIOS.meta?.textLayer = nil
    check(
      legacyIOS.bodyIsDerivedTranscript,
      "Legacy iOS derived metadata remains recognizable without a text-layer marker")
    var separate = legacyIOS
    separate.meta?.transcript?.text = "Synthetic speech"
    check(!separate.bodyIsDerivedTranscript && separate.attachedTranscriptText == "Synthetic speech"
      && separate.attachmentReference.coordinate == "original_text", "Legacy audio preserves a separate caption")
    let snapshot = RecordVersion(version: separate.version, text: separate.text, createdAt: nil, meta: separate.meta)
    let spoken = SourceReference(recordID: separate.id, version: separate.version, quote: "", kind: "audio", coordinate: "derived_transcript")
    check(snapshot.text(for: spoken) == "Synthetic speech", "A historical transcript citation never substitutes the caption")
    separate.meta?.transcript?.text = separate.text
    separate.meta?.textLayer = ""
    check(separate.bodyIsDerivedTranscript, "An empty legacy marker uses the iOS audio rule")
    separate.kind = "file"
    separate.meta?.textLayer = nil
    check(!separate.bodyIsDerivedTranscript, "An attached transcript does not reclassify a file")
    legacyIOS.meta?.source = "web"
    check(
      !legacyIOS.bodyIsDerivedTranscript,
      "Legacy attachment metadata alone cannot reclassify Web-typed source text")
    let messages = try await client.messages()
    let source = messages.messages[0].sources![0]
    check(
      source.version == 2 && source.quote == "  Original words\n",
      "Conversation sources decode immutable original versions")
    let sent = try await client.send(
      text: "Synthetic question", sources: [source], requestAI: false, id: UUID())
    check(
      sent.run?.status == "not_requested",
      "Sending preserves selected snapshot and explicit AI-off choice")
    let sync = try await client.sync(cursor: "0")
    check(
      sync.cursor == "1" && sync.changes.count == 1,
      "Sync keeps server cursor for successful local apply")
    do {
      _ = try await signedOut.records()
      check(false, "Expired session is typed for safe retry")
    } catch WorkspaceError.notAuthenticated {
      check(true, "Expired session is typed for safe retry")
    } catch { check(false, "Expired session is typed for safe retry") }
    let partial = try await client.run("synthetic-run")
    check(
      partial.partialText == "A partial synthetic reply" && partial.status == "running",
      "In-progress replies retain actual service text without fabricating completed bubbles")
    func previewAsset(_ id: String, mime: String = "image/jpeg") -> ServiceAsset {
      ServiceAsset(id: id, sha256: nil, filename: "synthetic.jpg", mimeType: mime,
        sizeBytes: nil, url: "https://never-fetch.example/private-original")
    }
    let preview = try await client.previewBytes(asset: previewAsset("preview-ok"))
    check(preview == Data("synthetic-image-preview".utf8),
      "Preview GET uses the authorized asset route and explicit image headers, never asset.url")
    var largeImage = previewAsset("preview-rendition")
    largeImage.sizeBytes = 12 * 1024 * 1024
    let rendition = try await client.previewBytes(asset: largeImage, rendition: true)
    check(rendition == Data("synthetic-image-rendition".utf8),
      "A large original loads its bounded server rendition without downloading the original")
    let fallback = try await client.previewBytes(asset: previewAsset("preview-rendition-fallback"), rendition: true)
    check(fallback == Data("synthetic-image-preview".utf8), "Older services retain the bounded original preview fallback")
    do {
      _ = try await client.previewBytes(asset: previewAsset("preview-guard"), rendition: true)
      check(false, "Invalid rendition digests fail closed")
    } catch PreviewReadError.invalidResponse { check(true, "Invalid rendition digests fail closed") }
    struct PreviewGuardStatus: Decodable { let closed: Bool }
    var guardClosed = false
    for _ in 0..<100 {
      let status: PreviewGuardStatus = try await client.request("preview-guard-status")
      if status.closed { guardClosed = true; break }
      try await Task.sleep(for: .milliseconds(5))
    }
    check(guardClosed, "Early rendition rejection closes only its response stream")
    var verifiedAsset = previewAsset("preview-ok")
    verifiedAsset.sha256 = "6FCE80F453F1DDCE9CFCD91AE0D9F5C7BC5BF9668EA71222A2BAD746BF0164DD"
    let verifiedPreview = try await client.previewBytes(asset: verifiedAsset)
    check(verifiedPreview == Data("synthetic-image-preview".utf8),
      "A matching declared SHA-256 accepts the bounded HTTP preview bytes")
    var mismatchedAsset = verifiedAsset
    mismatchedAsset.sha256 = String(repeating: "0", count: 64)
    do {
      _ = try await client.previewBytes(asset: mismatchedAsset)
      check(false, "A mismatched declared SHA-256 cannot become an image preview")
    } catch PreviewReadError.invalidResponse {
      check(true, "A mismatched declared SHA-256 cannot become an image preview")
    } catch { check(false, "A mismatched declared SHA-256 cannot become an image preview") }
    var malformedAsset = verifiedAsset
    malformedAsset.sha256 = String(repeating: "g", count: 64)
    do {
      _ = try await client.previewBytes(asset: malformedAsset)
      check(false, "Malformed declared SHA-256 values fail closed")
    } catch PreviewReadError.invalidResponse {
      check(true, "Malformed declared SHA-256 values fail closed")
    } catch { check(false, "Malformed declared SHA-256 values fail closed") }
    do {
      _ = try await client.previewBytes(asset: previewAsset("preview-declared-large"))
      check(false, "Real HTTP Content-Length above 8 MiB is rejected without downloading the declared original")
    } catch PreviewReadError.tooLarge {
      check(true, "Real HTTP Content-Length above 8 MiB is rejected without downloading the declared original")
    } catch { check(false, "Real HTTP Content-Length above 8 MiB is rejected without downloading the declared original") }
    do {
      _ = try await client.previewBytes(asset: previewAsset("preview-stream-large"))
      check(false, "Real HTTP streaming without Content-Length stops at the 8 MiB byte budget")
    } catch PreviewReadError.tooLarge {
      check(true, "Real HTTP streaming without Content-Length stops at the 8 MiB byte budget")
    } catch { check(false, "Real HTTP streaming without Content-Length stops at the 8 MiB byte budget") }
    do {
      _ = try await client.previewBytes(asset: previewAsset("preview-wrong-type"))
      check(false, "The HTTP response must itself be an image")
    } catch PreviewReadError.unsupportedType {
      check(true, "The HTTP response must itself be an image")
    } catch { check(false, "The HTTP response must itself be an image") }
    do {
      _ = try await client.previewBytes(asset: previewAsset("preview-redirect"))
      check(false, "Authenticated image previews never follow HTTP redirects")
    } catch PreviewReadError.invalidResponse {
      check(true, "Authenticated image previews never follow HTTP redirects")
    } catch { check(false, "Authenticated image previews never follow HTTP redirects") }
    do {
      _ = try await signedOut.previewBytes(asset: previewAsset("preview-ok"))
      check(false, "Image previews preserve the typed 401 session boundary")
    } catch WorkspaceError.notAuthenticated {
      check(true, "Image previews preserve the typed 401 session boundary")
    } catch { check(false, "Image previews preserve the typed 401 session boundary") }
    do {
      _ = try await client.previewBytes(asset: previewAsset("preview-ok", mime: "video/mp4"))
      check(false, "Non-image asset metadata cannot enter the automatic image reader")
    } catch PreviewReadError.unsupportedType {
      check(true, "Non-image asset metadata cannot enter the automatic image reader")
    } catch { check(false, "Non-image asset metadata cannot enter the automatic image reader") }
    struct PreviewCancelStatus: Decodable, Sendable { let started: Bool; let closed: Bool }
    let downloading = Task { try await client.previewBytes(asset: previewAsset("preview-cancel")) }
    var started = false
    for _ in 0..<100 {
      let status: PreviewCancelStatus = try await client.request("assets/preview-cancel-status")
      if status.started { started = true; break }
      try await Task.sleep(for: .milliseconds(5))
    }
    downloading.cancel()
    var cancelled = false
    do { _ = try await downloading.value }
    catch is CancellationError { cancelled = true }
    catch let error as URLError where error.code == .cancelled { cancelled = true }
    catch {}
    var closed = false
    for _ in 0..<100 {
      let status: PreviewCancelStatus = try await client.request("assets/preview-cancel-status")
      if status.closed { closed = true; break }
      try await Task.sleep(for: .milliseconds(5))
    }
    check(started && cancelled && closed,
      "Cancelling an active HTTP preview closes its response stream without waiting for the body")
    print("\(checks) HTTP boundary checks, \(failures) failures")
    if failures > 0 { exit(1) }
  }
}
