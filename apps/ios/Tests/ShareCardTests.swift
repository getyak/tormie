import Foundation

@main struct ShareCardTests {
  static func main() {
    let decoder = JSONDecoder()
    decoder.keyDecodingStrategy = .convertFromSnakeCase
    for flag in ["", ",\"reading_links\":false", ",\"reading_links\":true"] {
      let data = Data("{\"ai\":false,\"voice\":true,\"sync\":true\(flag)}".utf8)
      let settings = try! decoder.decode(ServiceConfig.Capabilities.self, from: data)
      precondition((settings.readingLinks == true) == flag.hasSuffix("true"))
    }
    var journeyOptions = ShareCardOptions(); journeyOptions.showsNotes = true; journeyOptions.showsDays = true
    let stats = ServiceShareStats(total: 5019, firstCapturedAt: "2026-03-07T23:00:00-05:00", asOf: "2026-03-09T01:00:00-04:00")
    precondition(stats.journey(journeyOptions, timeZone: TimeZone(identifier: "America/New_York")!) == "5,019 NOTES · 3 DAYS")
    journeyOptions.showsDays = false
    precondition(stats.journey(journeyOptions) == "5,019 NOTES")
    precondition(ServiceShareStats(total: -1, firstCapturedAt: nil, asOf: "invalid").journey(journeyOptions).isEmpty)
    precondition(journeyOptions.footerHeight == 300)
    precondition(ShareCardStyle.terracotta.footerComposition == "center")
    precondition(ShareCardStyle.postcard.footerComposition == "split")
    let hidden = "PRIVATE SOURCE NEVER SELECTED"
    let source = SourceReference(recordID: UUID().uuidString, version: 1, quote: hidden)
    let first = ServiceMessage(id: "one", role: "user", text: "  Synthetic words\n👩🏽‍🚀 中文  ", createdAt: "2026-11-05T00:00:00Z")
    let second = ServiceMessage(id: "two", role: "assistant", text: "**Synthetic reply**", sources: [source], createdAt: first.createdAt)
    var authored = second; authored.agentID = UUID().uuidString; authored.agentName = "Original Beta"
    precondition(ShareCardDocument.messages([authored], selected: [authored.id]).blocks.first?.author == "Original Beta")
    let omitted = ServiceMessage(id: "three", role: "user", text: hidden, createdAt: first.createdAt)
    let document = ShareCardDocument.messages([first, second, omitted], selected: ["one", "two"])
    precondition(document.blocks.map(\.author) == ["You", "Tormie"])
    precondition(document.blocks.map(\.text) == [first.text, second.text])
    precondition(!document.copyText.contains(hidden))
    precondition(ShareCardDestination.allCases == [.system, .xiaohongshu, .wechat, .threads, .jike])
    precondition(ShareCardDestination.xiaohongshu.format(.auto) == .portrait)
    precondition(ShareCardDestination.xiaohongshu.format(.square) == .square)
    precondition(ShareCardDestination.system.format(.auto) == .auto)
    precondition(ShareCardDestination.xiaohongshu.action(for: document, includesPhotos: false) == .saveImages)
    precondition(ShareCardDestination.wechat.action(for: document, includesPhotos: false) == .shareImages)
    precondition(document.weChatQuote == "> You\n>   Synthetic words\n> 👩🏽‍🚀 中文  \n\n> Tormie\n> **Synthetic reply**")
    precondition(!document.weChatQuote.contains(hidden))
    let short = ShareCardDocument(title: "Note", blocks: [.init(text: "中文 👩🏽‍🚀\n&A+B #test?")])
    guard case .openThreads(let url) = ShareCardDestination.threads.action(for: short, includesPhotos: false)
    else { preconditionFailure("Short text should open the Threads composer") }
    let intent = URLComponents(url: url, resolvingAgainstBaseURL: false)
    precondition(intent?.scheme == "https" && intent?.host == "www.threads.com" && intent?.path == "/intent/post")
    precondition(intent?.queryItems == [URLQueryItem(name: "text", value: short.copyText)])
    precondition(!url.absoluteString.contains("A+B"), "A literal plus must survive form decoding")
    precondition(ShareCardDestination.threads.action(for: short, includesPhotos: true) == .shareImages)
    precondition(ShareCardDestination.jike.action(for: short, includesPhotos: false) == .copyText)
    precondition(ShareCardDestination.jike.action(for: short, includesPhotos: true) == .saveImages)
    let long = ShareCardDocument(title: "Note", blocks: [.init(text: String(repeating: "文", count: 501))])
    precondition(ShareCardDestination.threads.action(for: long, includesPhotos: false) == .shareImages)
    precondition(ShareCardDestination.jike.action(for: long, includesPhotos: false) == .saveImages)
    precondition(ShareCardDocument.messages([omitted], selected: []).blocks.isEmpty)
    let record = ServiceRecord(id: "record", text: first.text, kind: "text", capturedAt: first.createdAt, version: 1)
    precondition(ShareCardDocument.record(record).copyText == first.text)
    let entry = LibraryEntry(id: "selected-entry", type: "film.watch", revision: 1, summary: "Watched a synthetic film.",
      occurredAt: first.createdAt, evidenceKind: "direct_experience",
      entities: [LibraryEntity(id: "synthetic-film", type: "film", name: hidden, revision: 1)],
      source: LibrarySource(recordID: "source-note", version: 2, coordinate: "original_text", sourceHash: "synthetic-hash", quote: hidden))
    let entryDocument = ShareCardDocument.libraryEntry(entry)
    precondition(entryDocument.copyText == entry.summary && entryDocument.date == nil && entryDocument.images.isEmpty)
    precondition(ShareCardStyle.allCases.count == 8 && ShareCardFormat.allCases.count == 4)
    precondition(ShareCardFormat.story.height == 1920)
    precondition(ShareCardOptions().format == .auto && ShareCardOptions().textSize == 0)
    precondition(ShareCardOptions().showsDate && ShareCardOptions().includesImages)
    var metadataOptions = ShareCardOptions(); metadataOptions.showsCount = true; metadataOptions.showsTime = true
    precondition(document.metadata(metadataOptions).contains("2 messages"))
    precondition(document.metadata(metadataOptions).contains("2026"))
    var missingDate = document; missingDate.date = nil
    precondition(missingDate.metadata(metadataOptions) == "2 messages")
    missingDate.date = "invalid"
    precondition(missingDate.metadata(metadataOptions) == "2 messages")
    metadataOptions.font = .cursive
    precondition(metadataOptions.typography.fonts == ["TormieCursive-Regular", "TormieLetter-Regular"])
    precondition(metadataOptions.footerHeight < 250)
    precondition(ShareCardDocument.record(record).automaticTextSize == 72)
    var photoRecord = record
    photoRecord.text = ""
    photoRecord.assets = [ServiceAsset(id: "photo", mimeType: "image/png"), ServiceAsset(id: "audio", mimeType: "audio/mp4")]
    photoRecord.meta = RecordMetadata(captureContext: RecordCaptureContext(place: CapturePlace(city: "Synthetic City", district: "North District")))
    let photoDocument = ShareCardDocument.record(photoRecord)
    var placeOptions = ShareCardOptions()
    placeOptions.showsDate = false
    placeOptions.showsSignature = false
    precondition(photoDocument.metadata(placeOptions).isEmpty)
    placeOptions.showsLocation = true
    precondition(photoDocument.metadata(placeOptions) == "Synthetic City · North District")
    precondition(placeOptions.footerHeight == 180)
    precondition(ShareCardDocument.record(record).metadata(placeOptions).isEmpty)
    precondition(!photoDocument.copyText.contains("Synthetic City"))
    var legacyRecord = photoRecord
    let legacyLocation = CaptureLocationSnapshot(latitude: 12.34567, longitude: -81.23456,
      horizontalAccuracyMeters: 40, capturedAt: first.createdAt, precision: "full")
    legacyRecord.meta = RecordMetadata(captureContext: RecordCaptureContext(location: legacyLocation))
    precondition(ShareCardDocument.record(legacyRecord).metadata(placeOptions) == "12.35, -81.23")
    precondition(ShareCardDocument.record(legacyRecord).metadata(ShareCardOptions(showsDate: false)).isEmpty)
    precondition(photoDocument.hasContent && !photoDocument.hasWords)
    precondition(photoDocument.images.map(\.id) == ["photo"])
    precondition(photoDocument.copyText.isEmpty)
    precondition(ShareCardOptions.recommended(for: photoDocument).style == .paper)
    precondition(ShareCardOptions.recommended(for: ShareCardDocument.record(record)).style == .editorial)
    precondition(ShareCardOptions.recommended(for: document).style == .paper)
    precondition(ShareDraft.days("2026-03-07T23:58:00-05:00", "2026-03-09T00:01:00-04:00", zone:TimeZone(identifier:"America/New_York")!) == 2)
    let synthetic = "Synthetic mail@example.test (/Users/test/private) @handle"
    let risks = ShareDraft.risks(in: synthetic)
    precondition(risks.contains("mail@example.test") && risks.contains("@handle"))
    var draft = ShareDraft(blocks:photoDocument.blocks)
    draft.edition = .compare
    precondition(!draft.hasPair && photoDocument.audio.count == 1)
    let other = ShareCardBlock(text:synthetic,date:"2026-03-09T00:00:00Z",origin:"second")
    draft.blocks.append(other)
    draft.blocks[0].chapter = "Contact for review: mail@example.test"
    precondition(draft.hasPair)
    for word in risks { draft.replacements[word] = .mask }
    draft.anonymous = true
    let safe = draft.project(photoDocument,language:.english,dates:true)
    precondition(safe.date == nil && safe.span == nil && safe.locationLabel == nil)
    precondition(!safe.copyText.contains("example") && !safe.copyText.contains("handle") && !safe.copyText.contains("/Users/"))
    precondition(safe.blocks[0].author == "Contact for review: •••")
    let safeOptions = draft.settings(journeyOptions)
    precondition(!safeOptions.showsNotes && !safeOptions.showsDate && !safeOptions.showsSignature)
    draft.blocks = [other]; draft.anonymous = false
    let remaining = draft.project(photoDocument,language:.english,dates:true)
    precondition(remaining.date == other.date && remaining.images.isEmpty && remaining.audio.isEmpty && remaining.locationLabel == nil)
    precondition(photoDocument.images.count == 1 && photoDocument.locationLabel != nil)
    // Both native and browser clients consume the same synthetic contract.
    let fixtureURL = URL(fileURLWithPath: #filePath).absoluteURL.deletingLastPathComponent()
      .appendingPathComponent("../../../tests/fixtures/share-contract.json").standardized
    let fixture = try! JSONSerialization.jsonObject(with: Data(contentsOf: fixtureURL)) as! [String: Any]
    let rows = (fixture["messages"] as! [[String: Any]]).map {
      ServiceMessage(id: $0["id"] as! String, role: $0["role"] as! String,
        text: $0["text"] as! String, createdAt: $0["created_at"] as? String ?? "")
    }
    let chosen = ShareCardDocument.messages(rows, selected: Set(fixture["selected"] as! [String]))
    precondition(chosen.copyText == fixture["expectedText"] as! String)
    precondition(ShareCardStyle.allCases.map(\.rawValue) == fixture["styles"] as! [String])
    for format in fixture["formats"] as! [[String: Any]] {
      precondition(ShareCardFormat(rawValue: format["id"] as! String)?.height == format["height"] as? Int)
    }
    print("Share selection, exact text, privacy and shared fixture checks passed")
  }
}
