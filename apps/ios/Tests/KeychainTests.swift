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
      guard workspace.session == nil, workspace.state == nil else {
        print("FAIL A legacy unverified session reopened cached originals while offline")
        exit(1)
      }
      print("PASS Legacy sessions require online identity verification before offline originals reopen")
      var verifiedJSON = try JSONSerialization.jsonObject(with: JSONEncoder().encode(session)) as! [String: Any]
      verifiedJSON["verifiedEmail"] = "synthetic@example.test"
      let verified = try JSONDecoder().decode(ServiceSession.self, from: JSONSerialization.data(withJSONObject: verifiedJSON))
      try offlineVault.save(verified)
      let verifiedWorkspace = WorkspaceStore(cache: WorkspaceDisk(cache: cache))
      verifiedWorkspace.serverAddress = offlineOrigin
      await verifiedWorkspace.configure()
      guard verifiedWorkspace.session?.user.id == user.id, verifiedWorkspace.state?.identity == identity,
        try audioStore.recoverable(identity: verifiedWorkspace.state!.identity).first?.id == draft.id,
        verifiedWorkspace.config == nil, verifiedWorkspace.error != nil
      else {
        print(
          "FAIL Offline startup did not restore the authenticated owner needed to recover audio")
        exit(1)
      }
      verifiedWorkspace.pause()
      print(
        "PASS Offline native startup restores the Keychain owner and recoverable recording before network configuration"
      )

      if CommandLine.arguments.count > 1 {
        let onlineOrigin = CommandLine.arguments[1]
        let onlineVault = SessionVault(origin: onlineOrigin)
        let requiresSignIn = "tormie.session.requires-sign-in:" + onlineOrigin
        defer { try? onlineVault.clear(); UserDefaults.standard.removeObject(forKey: requiresSignIn) }
        let onlineUser = ServiceUser(id: UUID(uuidString: "12345678-1234-4234-8234-123456789012")!, email: "synthetic@example.test")
        let onlineIdentity = try WorkspaceIdentity(baseURL: URL(string: onlineOrigin)!, userID: onlineUser.id)
        let onlineCache = WorkspaceCache(root: root.appendingPathComponent("online-cache"))
        var original = CachedWorkspace(identity: onlineIdentity)
        original.records = [ServiceRecord(id: "synthetic-private-cache", text: "Synthetic old owner original", kind: "text", capturedAt: "2026-11-01T00:00:00Z", version: 1)]
        try onlineCache.save(original)
        for token in ["synthetic-email-drift", "synthetic-missing-user"] {
          UserDefaults.standard.removeObject(forKey: requiresSignIn)
          try onlineVault.save(ServiceSession(user: onlineUser, accessToken: token))
          let candidate = WorkspaceStore(cache: WorkspaceDisk(cache: onlineCache))
          candidate.serverAddress = onlineOrigin
          await candidate.configure()
          guard candidate.session == nil, candidate.state == nil, try onlineVault.read() == nil,
            try onlineCache.load(identity: onlineIdentity)?.records.count == 1 else {
            print("FAIL Online identity rejection exposed or destroyed old cached originals")
            exit(1)
          }
        }
        UserDefaults.standard.removeObject(forKey: requiresSignIn)
        try onlineVault.save(ServiceSession(user: onlineUser, accessToken: "synthetic-valid"))
        let matched = WorkspaceStore(cache: WorkspaceDisk(cache: onlineCache))
        matched.serverAddress = onlineOrigin
        await matched.configure()
        guard matched.session?.user.id == onlineUser.id,
          let verifiedSaved = try onlineVault.read(), verifiedSaved.canRestoreOffline else {
          print("FAIL Online identity proof did not preserve the verified offline contract")
          exit(1)
        }
        matched.pause()
        print("PASS Online UUID/email proof gates legacy caches, clears rejected credentials and permits verified offline recovery")
        UserDefaults.standard.set(true, forKey: requiresSignIn)
        let signedOut = WorkspaceStore(cache: WorkspaceDisk(cache: onlineCache))
        signedOut.serverAddress = onlineOrigin
        await signedOut.configure()
        guard signedOut.session == nil, signedOut.state == nil,
          UserDefaults.standard.bool(forKey: requiresSignIn) else {
          print("FAIL A valid residual credential bypassed explicit sign-out during online startup")
          exit(1)
        }
        await signedOut.login(email: "synthetic@example.test", password: "synthetic-password", register: false)
        guard signedOut.session?.user.id == onlineUser.id,
          !UserDefaults.standard.bool(forKey: requiresSignIn) else {
          print("FAIL Explicit sign-in did not recover the intended owner after a failed credential deletion")
          exit(1)
        }
        signedOut.pause()
        print("PASS Explicit sign-out survives a residual valid credential; only deliberate sign-in restores access")
      }

    } catch {
      print("FAIL " + error.localizedDescription)
      exit(1)
    }
  }
}
