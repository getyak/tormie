import Foundation

// Run in the iOS simulator with the same embedded simulator entitlements as
// the app. Uses a unique synthetic origin and removes only its own test item.
@main @MainActor struct KeychainTests {
  static func main() async {
    let vault = SessionVault(
      origin: "https://synthetic-keychain-" + UUID().uuidString.lowercased() + ".example.test")
    let user = ServiceUser(id: UUID(), email: "synthetic@example.test", providers: ["email"])
    let session = ServiceSession(
      user: user, accessToken: "synthetic-keychain-test-session", expiresAt: nil)
    do {
      try vault.save(session)
      guard try vault.read()?.user.id == user.id else {
        print("FAIL Keychain did not restore its own canonical UUID")
        exit(1)
      }
      try vault.clear()
      guard try vault.read() == nil else {
        print("FAIL Keychain did not remove its own synthetic session")
        exit(1)
      }
      print("PASS iOS Keychain save, read and scoped deletion using simulator entitlements")
      let offlineOrigin = "http://127.0.0.1:1"
      let offlineVault = SessionVault(origin: offlineOrigin)
      let root = FileManager.default.temporaryDirectory.appendingPathComponent(
        "tormie-offline-audio-" + UUID().uuidString)
      defer {
        try? offlineVault.clear()
        try? FileManager.default.removeItem(at: root)
      }
      let identity = try WorkspaceIdentity(baseURL: URL(string: offlineOrigin)!, userID: user.id)
      let cache = WorkspaceCache(root: root.appendingPathComponent("cache"))
      try cache.save(CachedWorkspace(identity: identity))
      let audioStore = AudioDraftStore(root: root.appendingPathComponent("audio"))
      let draft = try audioStore.begin(identity: identity)
      try Data(repeating: 0x61, count: 256).write(
        to: audioStore.audioURL(identity: identity, draft: draft))
      try audioStore.finish(identity: identity, id: draft.id)
      try offlineVault.save(session)
      let workspace = WorkspaceStore(cache: WorkspaceDisk(cache: cache))
      workspace.serverAddress = offlineOrigin
      await workspace.configure()
      guard workspace.session?.user.id == user.id, workspace.state?.identity == identity,
        try audioStore.recoverable(identity: workspace.state!.identity).first?.id == draft.id,
        workspace.config == nil, workspace.error != nil
      else {
        print(
          "FAIL Offline startup did not restore the authenticated owner needed to recover audio")
        exit(1)
      }
      workspace.pause()
      print(
        "PASS Offline native startup restores the Keychain owner and recoverable recording before network configuration"
      )

    } catch {
      print("FAIL " + error.localizedDescription)
      exit(1)
    }
  }
}
