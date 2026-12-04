import CryptoKit
import Foundation

@main struct ProductionEndpointTests {
  static func main() throws {
    var checks = 0
    func isolated(_ operation: (UserDefaults) throws -> Void) throws {
      let suite = "com.tormie.synthetic.endpoint." + UUID().uuidString
      guard let defaults = UserDefaults(suiteName: suite) else { preconditionFailure("Synthetic defaults unavailable") }
      defaults.removePersistentDomain(forName: suite)
      defer { defaults.removePersistentDomain(forName: suite) }
      try operation(defaults)
      checks += 1
    }
    let legacy = "https://retired.tormie.example:18443"
    let legacyDigest = Array(SHA256.hash(data: Data(legacy.utf8)))
    let production = ProductionEndpoint.production
    func select(_ defaults: UserDefaults, _ bundle: String? = "com.tormie.app", override: String? = nil) -> ProductionEndpointSelection {
      ProductionEndpoint.select(
        bundleID: bundle, environmentOverride: override, defaults: defaults, legacyDigest: legacyDigest
      )
    }
    try isolated { defaults in
      defaults.set(legacy, forKey: ProductionEndpoint.serverKey)
      let oldCache = Data("Synthetic legacy queue and original bytes".utf8)
      defaults.set(oldCache, forKey: "synthetic.legacy.cache")
      defaults.set("synthetic-legacy-token", forKey: "synthetic.legacy.credential")
      let first = select(defaults)
      precondition(first.address == production && first.switchedFromLegacy && first.showWorkspaceNotice)
      precondition(defaults.string(forKey: ProductionEndpoint.previousKey) == legacy)
      precondition(defaults.bool(forKey: ProductionEndpoint.appliedKey))
      precondition(defaults.data(forKey: "synthetic.legacy.cache") == oldCache)
      precondition(defaults.string(forKey: "synthetic.legacy.credential") == "synthetic-legacy-token")
      precondition(defaults.string(forKey: "synthetic.production.credential") == nil)
    }
    try isolated { defaults in
      defaults.set(legacy, forKey: ProductionEndpoint.serverKey)
      _ = select(defaults)
      defaults.set(legacy, forKey: ProductionEndpoint.serverKey)
      let recovery = select(defaults)
      precondition(recovery.address == legacy && !recovery.switchedFromLegacy && !recovery.showWorkspaceNotice)
    }
    try isolated { defaults in
      let first = select(defaults)
      precondition(first.address == production && !first.switchedFromLegacy && !first.showWorkspaceNotice)
      precondition(defaults.bool(forKey: ProductionEndpoint.appliedKey))
      precondition(defaults.object(forKey: ProductionEndpoint.previousKey) == nil)
      defaults.set(legacy, forKey: ProductionEndpoint.serverKey)
      precondition(select(defaults).address == legacy)
    }
    for custom in [production, legacy + "/", "https://retired.tormie.example:18444", "https://other.tormie.example:18443", "http://127.0.0.1:4173"] {
      try isolated { defaults in
        defaults.set(custom, forKey: ProductionEndpoint.serverKey)
        let selected = select(defaults)
        precondition(selected.address == custom && !selected.switchedFromLegacy && !selected.showWorkspaceNotice)
        precondition(defaults.string(forKey: ProductionEndpoint.serverKey) == custom)
        precondition(defaults.object(forKey: ProductionEndpoint.previousKey) == nil)
      }
    }
    for bundle in [nil, "com.tormie.prototype", "com.tormie.app.agentqa", "com.tormie.other"] as [String?] {
      try isolated { defaults in
        defaults.set(legacy, forKey: ProductionEndpoint.serverKey)
        let selected = select(defaults,bundle)
        precondition(selected.address == legacy && !selected.switchedFromLegacy && !selected.showWorkspaceNotice)
        precondition(!defaults.bool(forKey: ProductionEndpoint.appliedKey))
      }
    }
    for override in ["http://127.0.0.1:4183", legacy, production, ""] {
      try isolated { defaults in
        defaults.set(legacy, forKey: ProductionEndpoint.serverKey)
        let selected = select(defaults,override:override)
        precondition(selected.address == override && !selected.switchedFromLegacy && !selected.showWorkspaceNotice)
        precondition(!defaults.bool(forKey: ProductionEndpoint.appliedKey))
        precondition(defaults.string(forKey: ProductionEndpoint.serverKey) == legacy)
        precondition(select(defaults).address == production)
      }
    }
    try isolated { defaults in
      defaults.set(legacy, forKey: ProductionEndpoint.serverKey)
      _ = select(defaults)
      let pending = select(defaults)
      precondition(pending.showWorkspaceNotice && !pending.switchedFromLegacy)
      ProductionEndpoint.acknowledgeNotice(defaults:defaults)
      precondition(!select(defaults).showWorkspaceNotice)
      defaults.set(legacy, forKey: ProductionEndpoint.serverKey)
      precondition(select(defaults).address == legacy)
    }
    try isolated { defaults in
      defaults.set(production, forKey: ProductionEndpoint.serverKey)
      let first = select(defaults)
      precondition(first.address == production && !first.showWorkspaceNotice)
      defaults.set(legacy, forKey: ProductionEndpoint.serverKey)
      precondition(select(defaults).address == legacy)
    }
    print("Passed \(checks) isolated endpoint-selection cases; no global defaults, vault, cache or network access")
  }
}
