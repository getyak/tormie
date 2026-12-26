import Foundation

@main struct SystemCaptureTests {
  static func check(_ value: Bool) { precondition(value) }
  // Each expectation is a received-original contract, not a value rebuilt by the assembler.
  static func sharedTextPreservesOriginalOccurrences() throws {
    let cases: [(String, [SystemShareTextItem], [String], String)] = [
      ("one provider and its description alias", [.init(attributedText: "A", providerTexts: ["A"])], [], "A"),
      ("two intentional provider occurrences", [.init(attributedText: "A", providerTexts: ["A", "A"])], [], "A\n\nA"),
      ("separate items retain identical originals", [.init(attributedText: "A", providerTexts: ["A"]), .init(attributedText: "A", providerTexts: ["A"])], [], "A\n\nA"),
      ("provider order survives one description alias", [.init(attributedText: "A", providerTexts: ["B", "A", "C"])], [], "B\n\nA\n\nC"),
      ("different description is original content", [.init(attributedText: "A", providerTexts: ["B"])], [], "A\n\nB"),
      ("item order is preserved", [.init(attributedText: "A", providerTexts: ["B"]), .init(attributedText: "C", providerTexts: ["D"])], [], "A\n\nB\n\nC\n\nD"),
      ("metadata-only input", [.init(attributedText: "A", providerTexts: [])], [], "A"),
      ("provider-only input", [.init(attributedText: nil, providerTexts: ["A"])], [], "A"),
      ("whitespace is not normalized", [.init(attributedText: " A ", providerTexts: ["A"])], [], " A \n\nA"),
      ("line endings are not normalized", [.init(attributedText: "A\r\nB", providerTexts: ["A\nB"])], [], "A\r\nB\n\nA\nB"),
      ("NFC does not erase an NFD original", [.init(attributedText: "\u{e9}", providerTexts: ["e\u{301}"])], [], "\u{e9}\n\ne\u{301}"),
      ("NFD does not erase an NFC original", [.init(attributedText: "e\u{301}", providerTexts: ["\u{e9}"])], [], "e\u{301}\n\n\u{e9}"),
      ("identical emoji providers are independent", [.init(attributedText: nil, providerTexts: ["👩🏽‍💻", "👩🏽‍💻"])], [], "👩🏽‍💻\n\n👩🏽‍💻"),
      ("source URL role stays separate", [.init(attributedText: "https://example.invalid/a", providerTexts: [])], ["https://example.invalid/a"], "https://example.invalid/a\n\nhttps://example.invalid/a"),
      ("mixed share retains selection once and URL", [.init(attributedText: "Original selection", providerTexts: ["Original selection"])], ["https://example.invalid/a"], "Original selection\n\nhttps://example.invalid/a"),
    ]
    for (name, items, urls, expected) in cases {
      let actual = try SystemShareText.assemble(items, sourceURLs: urls)
      guard actual.utf8.elementsEqual(expected.utf8) else {
        FileHandle.standardError.write(Data("FAIL shared text: \(name); expected \(expected.utf8.count) bytes, got \(actual.utf8.count)\n".utf8))
        exit(1)
      }
    }
    let selection = String(repeating: "x", count: 130_000)
    let once = try SystemShareText.assemble([.init(attributedText: selection, providerTexts: [selection])])
    check(once.utf8.elementsEqual(selection.utf8))
    let exact = try SystemShareText.assemble([.init(attributedText: nil, providerTexts: [String(repeating: "p", count: 127_999), String(repeating: "q", count: 127_999)])])
    check(exact.utf8.count == 256_000 && exact.hasPrefix("pp") && exact.hasSuffix("qq"))
    do {
      _ = try SystemShareText.assemble([.init(attributedText: String(repeating: "a", count: 130_000), providerTexts: [String(repeating: "b", count: 130_000)])])
      FileHandle.standardError.write(Data("FAIL shared text: independent originals exceeded the unchanged budget\n".utf8)); exit(1)
    } catch SystemCaptureError.tooLarge {}
    do {
      _ = try SystemShareText.assemble([.init(attributedText: selection, providerTexts: [selection])], sourceURLs: ["https://example.invalid/" + String(repeating: "u", count: 130_000)])
      FileHandle.standardError.write(Data("FAIL shared text: source URL escaped the combined budget\n".utf8)); exit(1)
    } catch SystemCaptureError.tooLarge {}
    do {
      _ = try SystemShareText.assemble([.init(attributedText: nil, providerTexts: [String(repeating: "x", count: 256_001)])])
      FileHandle.standardError.write(Data("FAIL shared text: oversized provider accepted\n".utf8)); exit(1)
    } catch SystemCaptureError.tooLarge {}
  }
  static func orderedShareAfterCloudRetry() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let journal = SystemCaptureJournal(root: root.appendingPathComponent("journal"))
    let account = try SystemCaptureAccount(origin: "https://example.org", userID: UUID())
    let context = try journal.activate(account)
    let other = SystemCaptureContext(account: account, generation: UUID(), expiresAt: context.expiresAt)
    let folder = root.appendingPathComponent("provider")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let originals = (0..<3).map { Data(repeating: UInt8(4 + $0), count: 110 + $0) }
    func copy(_ index: Int, available: Bool = true) throws -> SystemSharedContent {
      let file = folder.appendingPathComponent("synthetic-\(index).jpg")
      try (available ? originals[index] : Data()).write(to: file)
      return .file(.init(url: file, filename: file.lastPathComponent, mime: "image/jpeg"))
    }
    let annotation = "  Synthetic photo notes\n第二次编辑  "
    var batch = try SystemShareSelection(context: context, descriptions: ["source", nil], providerCounts: [2, 1])
    try batch.accept(copy(0), slot: 0, link: false, current: context)
    do { try batch.accept(copy(1, available: false), slot: 1, link: false, current: context)
      fatalError("A cloud placeholder is not a prepared original") } catch SystemCaptureError.unsupported {}
    let id = UUID()
    do { _ = try batch.stage(in: journal, id: id, annotation: annotation, visibleSource: batch.supplied)
      fatalError("Partial share accepted") } catch SystemCaptureError.unavailable {}
    check(try journal.pending(account: account).isEmpty)
    do { try batch.accept(copy(1), slot: 1, link: false, current: other)
      fatalError("A later login cannot inherit a selection") } catch SystemCaptureError.signIn {}
    do { try batch.accept(copy(2), slot: 2, link: false, current: context)
      fatalError("Cannot skip an unavailable slot") } catch SystemCaptureError.conflict {}
    check(batch.completed == 1 && batch.files.count == 1 && !batch.ready)
    try batch.accept(copy(1), slot: 1, link: false, current: context)
    try batch.accept(copy(2), slot: 2, link: false, current: context)
    let receipt = try batch.stage(in: journal, id: id, annotation: annotation, visibleSource: "edited source")
    let replay = try batch.stage(in: journal, id: id, annotation: annotation, visibleSource: "edited source")
    check(receipt.id == replay.id && batch.ready)
    try FileManager.default.removeItem(at: folder)
    let reopened = SystemCaptureJournal(root: root.appendingPathComponent("journal"))
    let pending = try reopened.pending(account: account)
    check(pending.count == 1 && pending[0].id == id && pending[0].text == annotation + "\n\nedited source")
    check(pending[0].suppliedText == "source" && pending[0].channel == "share" && pending[0].voice == nil)
    let contents = try pending[0].files.map { try reopened.bytes($0, receipt: pending[0]) }
    check(contents == originals)
    print("X-06 X-10 three originals survive provider cleanup in order, with one receipt and both text layers")
  }
  static func main() throws {
    var handoff = SystemShareCompletion.editing
    check(handoff.begin())
    check(!handoff.cancel() && !handoff.begin())
    check(handoff.finish())
    check(!handoff.cancel() && !handoff.finish())
    var interrupted = SystemShareCompletion.editing
    check(interrupted.begin())
    interrupted.failed()
    check(interrupted.cancel())
    check(!interrupted.finish() && !interrupted.begin() && !interrupted.cancel())
    try orderedShareAfterCloudRetry()
    try sharedTextPreservesOriginalOccurrences()
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let journal = SystemCaptureJournal(root: root)
    let a = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    let b = try SystemCaptureAccount(origin: "https://example.com", userID: UUID())
    let context = try journal.activate(a)
    let privateContext = root.appendingPathComponent("active.json")
    let inaccessible = root.appendingPathComponent("locked-account.json")
    try FileManager.default.moveItem(at: privateContext, to: inaccessible)
    check(journal.generationIsActive(context))
    do { _ = try journal.currentContext(); fatalError("Missing protected account file was readable") } catch SystemCaptureError.signIn {}
    try FileManager.default.moveItem(at: inaccessible, to: privateContext)
    var navigation = SystemCaptureRouteBuffer()
    let cold = SystemCaptureRoute(mode: .write, context: context)
    try navigation.enqueue(cold)
    // No receiver is ready during restoration; only the verified context drains it.
    check(navigation.count == 1)
    check(navigation.next(context: context)?.id == cold.id)
    try navigation.enqueue(cold)
    let foreign = SystemCaptureContext(account: b, generation: context.generation, expiresAt: context.expiresAt)
    check(navigation.next(context: foreign) == nil)
    let tapTime = Date()
    check(SystemCaptureMode(quickActionType: "com.tormie.capture.voice") == .voice)
    check(SystemCaptureMode(quickActionType: "other.capture.voice") == nil)
    let coldTap = PendingCaptureQuickAction(mode: .voice, context: nil, createdAt: tapTime)
    guard let activeTap = coldTap.route(in: context, at: tapTime.addingTimeInterval(1)) else {
      fatalError("The shortcut was lost while the session restored")
    }
    check(activeTap.context == context && activeTap.mode == .voice && activeTap.recordingID == nil)
    check(coldTap.route(in: context, at: tapTime.addingTimeInterval(SystemCaptureRouteBuffer.lifetime)) == nil)
    let warmTap = PendingCaptureQuickAction(mode: .voice, context: context, createdAt: tapTime)
    check(warmTap.route(in: foreign, at: tapTime) == nil)
    let replaced = SystemCaptureContext(account: a, generation: UUID(), expiresAt: context.expiresAt)
    check(warmTap.route(in: replaced, at: tapTime) == nil)
    let id = UUID()
    let saved = try journal.stage(id: id, context: context, text: "  Original\nwords  ")
    precondition(saved.text == "  Original\nwords  ")
    check(try journal.pending(account: a).count == 1)
    _ = try journal.stage(id: id, context: context, text: "  Original\nwords  ")
    check(try journal.pending(account: a).count == 1)
    do { _ = try journal.stage(id: id, context: context, text: "changed"); fatalError("Retry overwrote an original") } catch SystemCaptureError.conflict {}
    do { _ = try journal.stage(context: context, text: " \n"); fatalError("Blank capture acknowledged") } catch SystemCaptureError.empty {}
    try journal.deactivate()
    check(!journal.generationIsActive(context))
    do { _ = try journal.stage(context: context, text: "late"); fatalError("Logout did not revoke capture") } catch SystemCaptureError.signIn {}
    _ = try journal.activate(b)
    do { _ = try journal.stage(context: context, text: "wrong account"); fatalError("Stale owner accepted") } catch SystemCaptureError.signIn {}
    check(try journal.pending(account: b).isEmpty)
    let restored = try journal.activate(a)
    precondition(restored.generation != context.generation)
    check(try journal.pending(account: a).first?.id == id)
    var frozen = saved; frozen.frozenBody = try saved.recordBody()
    try journal.checkpoint(frozen, context: restored)
    check(try SystemCaptureJournal(root: root).pending(account: a).first?.frozenBody == frozen.frozenBody)
    let file = root.appendingPathComponent("input.txt")
    try Data([0, 1, 2, 255]).write(to: file)
    let shareFolder = root.appendingPathComponent("share-copy")
    try FileManager.default.createDirectory(at: shareFolder, withIntermediateDirectories: true)
    guard case .file(let sharedFile) = try SystemSharedContent.decode(file as NSURL, mime: "text/plain", into: shareFolder) else {
      fatalError("A file-backed plain-text provider lost its original bytes")
    }
    check(try Data(contentsOf: sharedFile.url) == Data([0, 1, 2, 255]))
    check(sharedFile.filename == "input.txt" && sharedFile.url != file)
    guard case .text(let selection) = try SystemSharedContent.decode("file:///literal-selection" as NSString, mime: "text/plain", into: shareFolder) else {
      fatalError("A selected string was treated as a file")
    }
    check(selection == "file:///literal-selection")
    let media = try journal.stage(context: restored, text: "", files: [.init(url: file, filename: "original.txt", mime: "application/octet-stream")])
    check(try journal.bytes(media.files[0], receipt: media) == Data([0, 1, 2, 255]))
    do { _ = try journal.stage(context: restored, text: String(repeating: "x", count: 256_001)); fatalError("Oversize text accepted") } catch SystemCaptureError.tooLarge {}
    do { _ = try journal.stage(context: restored, text: "", files: Array(repeating: .init(url: file, filename: "x", mime: "text/plain"), count: 21)); fatalError("Too many files accepted") } catch SystemCaptureError.tooLarge {}
    let oversized = root.appendingPathComponent("large.bin")
    FileManager.default.createFile(atPath: oversized.path, contents: nil)
    let handle = try FileHandle(forWritingTo: oversized)
    try handle.truncate(atOffset: 26 * 1024 * 1024); try handle.close()
    do { _ = try journal.stage(context: restored, text: "", files: [.init(url: oversized, filename: "large.bin", mime: "application/octet-stream")]); fatalError("Oversize file accepted") } catch SystemCaptureError.tooLarge {}
    let supplied = try SystemShareText.assemble([.init(attributedText: "Original selection", providerTexts: ["Original selection"])])
    let shared = try journal.stage(context: restored, text: "Human edit", suppliedText: supplied, sourceURLs: ["https://example.com/path"], channel: "share")
    check(shared.suppliedText == "Original selection" && shared.text == "Human edit")
    let body = try JSONSerialization.jsonObject(with: shared.recordBody()) as! [String: Any]
    check(body["text"] as? String == "Human edit" && body["id"] as? String == shared.id.uuidString.lowercased())
    let meta = body["meta"] as! [String: Any], provenance = meta["system_capture"] as! [String: Any]
    check(provenance["supplied_text"] as? String == "Original selection")
    check(provenance["source_urls"] as? [String] == ["https://example.com/path"])
    check(meta["text_layer"] as? String == "original_text")
    let audio = SystemCaptureFileInput(url: file, filename: "synthetic.m4a", mime: "audio/mp4")
    let voice = SystemVoiceCapture(duration: 8, onDeviceText: nil, transcribe: true)
    let captured = try journal.stage(context: restored, text: "", channel: "voice", files: [audio], voice: voice)
    let restoredVoice = try SystemCaptureJournal(root: root).pending(account: a).first { $0.id == captured.id }
    check(restoredVoice?.voice == voice && restoredVoice?.files == captured.files)
    let recovered = try journal.stage(id: captured.id, context: restored, text: "", channel: "voice", files: [audio],
      voice: voice.withoutAutomaticTranscription, recoveringVoice: true)
    check(recovered.voice == voice && recovered.files == captured.files)
    let recoveredWithoutAdmission = try journal.stage(context: restored, text: "", channel: "voice", files: [audio],
      voice: voice.withoutAutomaticTranscription, recoveringVoice: true)
    check(recoveredWithoutAdmission.voice?.transcribe == false)
    check(try journal.pending(account: a).first { $0.id == shared.id }?.voice == nil)
    var spoken = try journal.stage(context: restored, text: "Synthetic words", channel: "voice", files: [audio],
      voice: .init(duration: 2, onDeviceText: "Synthetic words", transcribe: false))
    let uploadedID = UUID().uuidString.lowercased()
    spoken.uploadedAssets[spoken.files[0].id] = try JSONSerialization.data(withJSONObject: [
      "id": uploadedID, "sha256": spoken.files[0].sha256, "size_bytes": spoken.files[0].size,
    ])
    let spokenBody = try JSONSerialization.jsonObject(with: spoken.recordBody()) as! [String: Any]
    let proof = spoken.files[0]
    check(spoken.matchesDelivery(id: spoken.id.uuidString, text: spoken.text,
      assets: [(uploadedID, proof.sha256, proof.size, a.userID.uuidString)]))
    check(!spoken.matchesDelivery(id: spoken.id.uuidString, text: spoken.text,
      assets: [(uploadedID, String(repeating: "0", count: 64), proof.size, a.userID.uuidString)]))
    check(!spoken.matchesDelivery(id: spoken.id.uuidString, text: spoken.text,
      assets: [(uploadedID, proof.sha256, proof.size + 1, a.userID.uuidString)]))
    check(!spoken.matchesDelivery(id: spoken.id.uuidString, text: spoken.text,
      assets: [(uploadedID, proof.sha256, proof.size, b.userID.uuidString)]))
    let spokenMeta = spokenBody["meta"] as! [String: Any]
    check(spokenMeta["text_layer"] as? String == "derived_transcript")
    check((spokenMeta["transcript"] as? [String: Any])?["original_asset_id"] as? String == uploadedID)
    check((spokenMeta["transcript"] as? [String: Any])?["provider"] as? String == "apple-on-device")
    var watch = try journal.stage(context: restored, text: "Full take", channel: "watch", files: [audio],
      voice: .init(duration: 8, onDeviceText: "Full take", transcribe: false, streamFinal: true))
    watch.uploadedAssets[watch.files[0].id] = spoken.uploadedAssets[spoken.files[0].id]
    let watchBody = try JSONSerialization.jsonObject(with: watch.recordBody()) as! [String: Any]
    let watchMeta = watchBody["meta"] as! [String: Any]
    check(watchMeta["source"] as? String == "watchos" && watchMeta["text_layer"] as? String == "derived_transcript")
    check((watchMeta["transcript"] as? [String: Any])?["provider"] as? String == "doubao")
    check(watch.voice?.withoutAutomaticTranscription.streamFinal == true && watch.voice?.transcribe == false)
    spoken.voice?.reviewed = true
    let reviewedBody = try JSONSerialization.jsonObject(with: spoken.recordBody()) as! [String: Any]
    let reviewedMeta = reviewedBody["meta"] as! [String: Any]
    check((reviewedMeta["transcript"] as? [String: Any])?["provider"] as? String == "user-edited")
    check(spoken.voice?.withoutAutomaticTranscription.reviewed == true)
    // Accepted UTF-8 budgets must survive JSON escaping and the frozen retry body.
    let escaped = String(repeating: "\\", count: 256_000)
    var largest = try journal.stage(context: restored, text: escaped, suppliedText: escaped, channel: "share")
    largest.frozenBody = try largest.recordBody()
    try journal.checkpoint(largest, context: restored)
    let replay = try SystemCaptureJournal(root: root).pending(account: a).first { $0.id == largest.id }
    check(replay?.text == escaped && replay?.frozenBody == largest.frozenBody)
    let unsupportedMetadata = String(repeating: "\u{0}", count: 256_000)
    do { _ = try journal.stage(context: restored, text: "Synthetic control characters", suppliedText: unsupportedMetadata, channel: "share"); fatalError("An unsyncable metadata payload was acknowledged") }
    catch SystemCaptureError.tooLarge {}
    var oversizedCheckpoint = try journal.stage(context: restored, text: "Synthetic checkpoint budget")
    oversizedCheckpoint.frozenBody = Data(repeating: 0, count: SystemCaptureJournal.maximumManifestBytes)
    do { try journal.checkpoint(oversizedCheckpoint, context: restored); fatalError("Oversize checkpoint replaced a readable receipt") }
    catch SystemCaptureError.tooLarge {}
    check(try journal.pending(account: a).first { $0.id == oversizedCheckpoint.id }?.frozenBody == nil)
    do { _ = try journal.stage(context: restored, text: "unsafe", sourceURLs: ["javascript:alert(1)"]); fatalError("Unsafe source accepted") } catch SystemCaptureError.unsupported {}
    let symlink = root.appendingPathComponent("alias.txt")
    try FileManager.default.createSymbolicLink(at: symlink, withDestinationURL: file)
    do { _ = try journal.stage(context: restored, text: "", files: [.init(url: symlink, filename: "x", mime: "text/plain")]); fatalError("Symlink accepted") } catch SystemCaptureError.unsupported {}
    let broken = try journal.stage(context: restored, text: "Synthetic interrupted write")
    let brokenURL = root.appendingPathComponent(a.key).appendingPathComponent(broken.id.uuidString.lowercased())
      .appendingPathComponent("receipt.json")
    try Data("incomplete".utf8).write(to: brokenURL)
    var invalidUpload = captured
    let original = captured.files[0]
    let intactBytes = try journal.bytes(original, receipt: captured)
    invalidUpload.uploadedAssets[original.id] = Data("{}".utf8)
    try journal.checkpoint(invalidUpload, context: restored)
    var mismatched = try journal.stage(context: restored, text: "Synthetic second record")
    mismatched.frozenBody = frozen.frozenBody
    try journal.checkpoint(mismatched, context: restored)
    var partial = try journal.stage(context: restored, text: "Synthetic two attachments", files: [audio, audio])
    partial.uploadedAssets[partial.files[0].id] = spoken.uploadedAssets[spoken.files[0].id]
    try journal.checkpoint(partial, context: restored)
    let replayable = try journal.inspectPending(account: a)
    check(replayable.receipts.contains { $0.id == partial.id && $0.uploadedAssets.count == 1 })
    for invalidField in [["id": "invalid"], ["sha256": "wrong"], ["user_id": b.userID.uuidString]] {
      var bad = partial
      var object = try JSONSerialization.jsonObject(with: partial.uploadedAssets[partial.files[0].id]!) as! [String: Any]
      invalidField.forEach { object[$0.key] = $0.value }
      bad.uploadedAssets[partial.files[0].id] = try JSONSerialization.data(withJSONObject: object)
      do { try bad.validateCheckpoint(); fatalError("An invalid inner upload was accepted") }
      catch SystemCaptureError.damaged {}
    }
    let healthy = try journal.stage(context: restored, text: "Synthetic surviving receipt")
    let scan = try journal.inspectPending(account: a)
    check(scan.unreadable == 3 && scan.receipts.contains { $0.id == healthy.id })
    check(!scan.receipts.contains { $0.id == captured.id || $0.id == mismatched.id })
    check(try journal.bytes(original, receipt: captured) == intactBytes)
    do { _ = try journal.pending(account: a); fatalError("Strict inventory concealed damaged entries") }
    catch SystemCaptureError.damaged {}
    check(!scan.receipts.contains { $0.id == broken.id })
    check(try Data(contentsOf: brokenURL) == Data("incomplete".utf8))
    check(try journal.inspectPending(account: b).unreadable == 0)
    print("S-04 malformed receipts stay on disk while other captures remain readable.")
    precondition(SystemCaptureMode(url: URL(string: "tormie://capture?mode=write")!) == .write)
    for raw in ["tormie://auth-callback?mode=voice", "tormie://capture?mode=voice&text=private", "tormie://capture?mode=voice&mode=write", "https://capture?mode=write"] {
      precondition(SystemCaptureMode(url: URL(string: raw)!) == nil)
    }
    print("System capture: owner revocation, durable originals, retry/frozen replay, byte retention, limits and safe routes passed.")
  }
}
