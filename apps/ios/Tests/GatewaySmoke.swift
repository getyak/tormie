import CryptoKit
import Foundation

// Optional integration smoke. Creates its own synthetic account; never opens
// the default data workspace or a real person's imported history.
@main struct GatewaySmoke {
  static func main() async throws {
    guard let address = ProcessInfo.processInfo.environment["TORMIE_API_SMOKE_URL"],
      let url = URL(string: address)
    else {
      print("SKIP native gateway smoke: TORMIE_API_SMOKE_URL is not set")
      return
    }
    var checks = 0
    func check(_ condition: Bool, _ name: String) throws {
      guard condition else { throw WorkspaceError.server("Native smoke failed: " + name) }
      checks += 1
      print("PASS \(name)")
    }
    let signedOut = try ServiceClient(baseURL: url)
    let config = try await signedOut.config()
    try check(config.capabilities.sync, "Gateway declares actual sync capability")
    let seed = UUID().uuidString.lowercased()
    let email = "native-smoke-" + seed + "@example.test"
    let password = UUID().uuidString + UUID().uuidString
    let account = try await signedOut.signIn(email: email, password: password, register: true)
    guard let token = account.accessToken, let user = account.user else {
      throw WorkspaceError.invalidResponse
    }
    let client = try ServiceClient(baseURL: url, token: token)
    let proof = try await client.session()
    try check(proof.user?.id == user.id, "Native bearer proves the canonical account UUID")
    let again = try await signedOut.signIn(email: email, password: password)
    try check(again.user?.id == user.id, "A new email login retains the same UUID")
    let capture = QueuedCapture(
      text: "  Synthetic iOS gateway smoke.\n", createdAt: WorkspaceTimestamp.now())
    let created = try await client.create(capture)
    let replay = try await client.create(capture)
    try check(
      created.record.id == replay.record.id && created.record.text == capture.text,
      "Retry is idempotent and exact original whitespace survives")
    let reference = created.record.reference
    let edited = try await client.edit(created.record, text: "Synthetic explicit second version.")
    try check(
      edited.record.version == created.record.version + 1,
      "Explicit editing creates a new original version")
    let history = try await client.record(created.record.id)
    try check(
      history.versions?.contains(where: { $0.text == capture.text }) == true,
      "Previous original stays in revision history")
    let sent = try await client.send(
      text: "Synthetic question about the earlier version.", sources: [reference], requestAI: false,
      id: UUID())
    try check(
      sent.message.role == "user" && sent.message.sources?.first?.quote == capture.text,
      "Sent message retains its selected earlier-version snapshot")
    let messages = try await client.messages()
    try check(
      messages.messages.contains(where: { $0.id == sent.message.id }),
      "Acknowledged message is readable through the shared API")
    let data = Data("Synthetic native attachment.\n".utf8)
    let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    let asset = try await client.upload(
      data: data, filename: "synthetic-native.txt", contentType: "text/plain", sha256: hash,
      id: UUID())
    let original = try await client.bytes(asset: asset)
    try check(original == data, "Authenticated original attachment is preserved byte for byte")
    let records = try await client.records()
    try check(
      records.records.contains(where: { $0.id == created.record.id }) && records.total == 1,
      "Record list remains inside the synthetic account")
    let sync = try await client.sync(cursor: "0")
    try check(
      !sync.changes.isEmpty && sync.cursor != "0", "Native client decodes real gateway sync events")
    try await client.logout()
    print("\(checks) real gateway checks passed; synthetic account only")
  }
}
private enum WorkspaceTimestamp {
  static func now() -> String { ISO8601DateFormatter().string(from: Date()) }
}
