import Foundation

// Authority enters only through stdin from the disposable loopback service.
// This exercises the shipping ServiceClient, not a parallel HTTP decoder.
@main struct SharedVoiceParityTests {
  struct Fixture: Decodable {
    var origin: String; var token: String; var userID: UUID
    var recordID: String; var assetID: String; var jobID: String
    var status: String; var version: Int; var caption: String
    var transcript: String?; var correction: String?
  }
  struct Proof: Encodable { var checks: Int; var jobID: String; var status: String; var version: Int }
  enum Failure: Error { case origin, check(Int) }
  static func main() async {
    do { try await run() }
    catch Failure.check(let number) { FileHandle.standardError.write(Data("Synthetic shared-voice parity check \(number) failed.\n".utf8)); exit(1) }
    catch { FileHandle.standardError.write(Data("Synthetic shared-voice parity failed (\(type(of: error))).\n".utf8)); exit(1) }
  }
  static func run() async throws {
    let input = try JSONDecoder().decode(Fixture.self, from: FileHandle.standardInput.readDataToEndOfFile())
    guard let parts = URLComponents(string: input.origin), parts.scheme == "http", parts.host == "127.0.0.1",
      let port = parts.port, port > 0, port <= 65535, parts.path.isEmpty,
      parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
      let origin = parts.url, origin.absoluteString == input.origin else { throw Failure.origin }
    var checks = 0
    func check(_ value: Bool) throws { if !value { throw Failure.check(checks + 1) }; checks += 1 }
    func exact(_ lhs: String?, _ rhs: String?) -> Bool {
      guard let lhs, let rhs else { return lhs == nil && rhs == nil }
      return Data(lhs.utf8) == Data(rhs.utf8)
    }
    let client = try ServiceClient(baseURL: origin, token: input.token, expectedUserID: input.userID)
    let session = try await client.session(); try check(session.user?.id == input.userID)
    let response = try await client.transcription(input.recordID)
    try check(response.job?.id == input.jobID && response.job?.status == input.status)
    try check(response.job?.assetID == input.assetID && response.job?.expectedVersion == 1)
    try check(response.record.voiceProcessing?.id == input.jobID && response.record.voiceProcessing?.status == input.status)
    try check(response.record.version == input.version && exact(response.record.text, input.caption))
    try check(response.record.assets?.first?.id == input.assetID)
    try check(exact(response.record.meta?.transcript?.text, input.transcript))
    var version = response.record.version
    if let correction = input.correction {
      let edited = try await client.editTranscript(response.record, text: correction)
      try check(edited.record.version == version + 1 && exact(edited.record.text, input.caption))
      try check(exact(edited.record.meta?.transcript?.text, correction) && edited.record.meta?.transcript?.edited == true)
      version = edited.record.version
    }
    FileHandle.standardOutput.write(try JSONEncoder().encode(Proof(checks: checks, jobID: input.jobID, status: input.status, version: version)))
  }
}
