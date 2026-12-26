import Foundation

@main struct LiveCaptionIntegrationTests {
  static func main() async throws {
    struct Fixture: Decodable { let origin: String; let user: UUID; let token: String }
    let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
    let url = URL(string: fixture.origin)!
    let owner = try WorkspaceIdentity(baseURL: url, userID: fixture.user)
    let client = try ServiceClient(baseURL: url, token: fixture.token, expectedUserID: fixture.user)
    let queue = LivePCMQueue(); queue.append(Data(repeating: 0, count: 6400))
    let session = LiveCaptionSession(socket: try client.liveCaptionSocket(owner: owner), buffer: queue)
    let received = AsyncStream<String>.makeStream()
    let request = Task { try await session.run { received.continuation.yield($0) } }
    let timeout = Task { try await Task.sleep(for: .seconds(4)); session.cancel(); received.continuation.finish() }
    var iterator = received.stream.makeAsyncIterator()
    let words = await iterator.next()
    let final = await session.finishTranscript()
    guard final == "明天 review the final PR。" else { fatalError("Finish must drain the final provider revision") }
    timeout.cancel(); session.cancel(); request.cancel(); _ = try? await request.value
    guard words == "明天 review the pull request。", queue.isClosed else { fatalError("Native WebSocket must authenticate, deliver mixed-language preview and cancel its PCM queue") }
    let other = try WorkspaceIdentity(baseURL: url, userID: UUID())
    do { _ = try client.liveCaptionSocket(owner: other); fatalError("Another owner cannot open this caption connection") }
    catch { }
    print("3 native live caption integration checks, 0 failures")
  }
}
