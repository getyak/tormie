import Foundation

@main @MainActor struct ComposerCostTests {
  static func main() throws {
    let origin = URL(string: "https://synthetic.example.test")!
    let user = ServiceUser(id: UUID(), email: "synthetic@example.test", providers: ["email"])
    let store = WorkspaceStore()
    store.serverAddress = origin.absoluteString
    store.session = ServiceSession(user: user, accessToken: "synthetic-composer-token", expiresAt: nil)
    store.state = CachedWorkspace(identity: try WorkspaceIdentity(baseURL: origin, userID: user.id))
    store.setChatVoiceActive(true)
    store.messageDraft = String(repeating: "Synthetic draft 中文. ", count: 1_000)
    store.reference = SourceReference(recordID: "synthetic-reference", version: 1,
      quote: String(repeating: "Synthetic original source. ", count: 8_000))
    var samples: [Double] = []
    for _ in 0..<80 {
      let began = ContinuousClock.now
      #if FAST_COMPOSER_ELIGIBILITY
      precondition(store.canUseChatEmoji)
      #else
      precondition(store.chatEmojiContext != nil)
      #endif
      let elapsed = began.duration(to: .now).components
      samples.append(Double(elapsed.seconds) * 1_000 + Double(elapsed.attoseconds) / 1e15)
    }
    samples.sort()
    print(String(format: "Synthetic composer eligibility: p50 %.4f ms, p95 %.4f ms (80 samples)", samples[39], samples[75]))
    #if FAST_COMPOSER_ELIGIBILITY
    func check(_ label: String) {
      precondition(store.canUseChatEmoji == (store.chatEmojiContext != nil), label)
    }
    check("owned ready draft")
    store.savingMessage = true; check("save in progress"); store.savingMessage = false
    store.preparingChatMedia = true; check("media in progress"); store.preparingChatMedia = false
    store.setChatVoiceActive(false); check("inactive composer"); store.setChatVoiceActive(true)
    store.serverAddress = "https://another.example.test"; check("changed origin")
    store.serverAddress = origin.absoluteString
    store.session = nil; check("signed out")
    print("6 fast eligibility/context boundary checks, 0 failures")
    #endif
  }
}
