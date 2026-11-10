import Foundation

// Only the disposable fixture supplies authority, through stdin. Never a live
// service harness: reject every origin except an exact loopback HTTP origin.
@main struct CrossClientParityTests {
  struct Fixture: Decodable {
    var origin: String; var token: String; var userID: UUID; var recordID: String
    var original: String; var macEdit: String; var originalBytes: String
  }
  struct Proof: Encodable { var userID: String; var recordID: String; var messageID: String; var checks: Int }
  enum Failure: Error { case check(Int), origin }
  static func main() async {
    do { try await run() }
    catch Failure.check(let number) { FileHandle.standardError.write(Data("Synthetic native parity check \(number) failed.\n".utf8)); exit(1) }
    catch { FileHandle.standardError.write(Data("Synthetic native cross-client verification failed (\(type(of: error))).\n".utf8)); exit(1) }
  }
  static func run() async throws {
    let input = try JSONDecoder().decode(Fixture.self, from: FileHandle.standardInput.readDataToEndOfFile())
    guard let parts = URLComponents(string: input.origin), parts.scheme == "http", parts.host == "127.0.0.1",
      let port = parts.port, port > 0, port <= 65535, parts.path.isEmpty,
      parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
      let origin = parts.url, origin.absoluteString == input.origin else { throw Failure.origin }
    var checks = 0
    func check(_ condition: Bool) throws { if !condition { throw Failure.check(checks + 1) }; checks += 1 }
    func exact(_ value: String, _ expected: String) -> Bool { Data(value.utf8) == Data(expected.utf8) }
    let client = try ServiceClient(baseURL: origin, token: input.token, expectedUserID: input.userID)
    let session = try await client.session()
    try check(session.user?.id == input.userID)
    let response = try await client.record(input.recordID)
    try check(response.record.version == 2 && exact(response.record.text, input.macEdit))
    try check(response.versions?.count == 2)
    guard let first = response.versions?.first(where: { $0.version == 1 }), let asset = response.record.assets?.first,
      let expectedBytes = Data(base64Encoded: input.originalBytes) else { throw Failure.check(0) }
    try check(exact(first.text, input.original))
    try check(first.assets?.first?.id == asset.id && !response.record.bodyIsDerivedTranscript)
    let originalBytes = try await client.bytes(asset: asset)
    try check(originalBytes == expectedBytes)
    let nativeOriginal = "  Synthetic iOS café e\u{0301} 🪷 中文\n\n\tKeep exact original.  \n"
    let nativeEdit = "  Explicit iOS edit — e\u{0301} 中文 🪷\n\n  "
    let created = try await client.create(QueuedCapture(text: nativeOriginal, createdAt: "2026-11-10T00:00:00Z", askFeedback: false))
    try check(exact(created.record.text, nativeOriginal) && created.record.version == 1)
    try check(created.record.meta?.source == "ios" && !created.record.bodyIsDerivedTranscript)
    let edited = try await client.edit(created.record, text: nativeEdit)
    try check(edited.record.version == 2 && exact(edited.record.text, nativeEdit))
    let versions = try await client.record(created.record.id)
    try check(versions.versions?.count == 2 && versions.versions?.contains(where: { $0.version == 1 && exact($0.text, nativeOriginal) }) == true)
    let quote = SourceReference(recordID: input.recordID, version: 1, quote: input.original, purpose: "reference")
    let messageText = "  Synthetic iOS no-AI message 🪷\n\n  "
    let sent = try await client.send(text: messageText, sources: [quote], requestAI: false, id: UUID())
    try check(sent.run?.id == nil && sent.run?.status == "not_requested")
    try check(exact(sent.message.text, messageText))
    try check(sent.message.sources?.first?.version == 1 && sent.message.sources?.first?.recordID == input.recordID)
    try check(sent.message.sources?.first.map { exact($0.quote, input.original) } == true)
    let reacted = try await client.react(messageID: sent.message.id, emoji: "👍", id: UUID())
    try check(reacted.reactions?.contains(where: { $0.actor == "user" && $0.emoji == "👍" }) == true)
    try check(exact(reacted.text, messageText))
    let proof = Proof(userID: input.userID.uuidString.lowercased(), recordID: created.record.id, messageID: sent.message.id, checks: checks)
    FileHandle.standardOutput.write(try JSONEncoder().encode(proof))
  }
}
