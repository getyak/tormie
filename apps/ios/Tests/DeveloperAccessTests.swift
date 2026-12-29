import Foundation

@main struct DeveloperAccessTests {
  static func main() async throws {
    let raw = Data(#"{"tokens":[{"id":"111111111111111111111111","name":"My terminal · 12345678-1234-4321-8765-123456789abc","scopes":["knowledge:read"],"expires_at":"2031-01-01T00:00:00.000Z","created_at":"2026-12-24T00:00:00.000Z","last_used_at":null}],"revoked":[{"id":"222222222222222222222222","name":"Tormie CLI Chat 12345678-1234-4321-8765-123456789abc","scopes":["records:read"],"expires_at":"2026-01-01T00:00:00Z","revoked_at":"2026-12-20T00:00:00Z"}]}"#.utf8)
    let decoder = JSONDecoder()
    decoder.keyDecodingStrategy = .convertFromSnakeCase
    let response = try decoder.decode(DeveloperGrantsResponse.self, from: raw)
    let grants = try DeveloperCredentialRules.grants(response)
    precondition(grants.count == 2)
    precondition(DeveloperCredentialRules.displayName(grants[0]) == "My terminal")
    precondition(DeveloperCredentialRules.displayName(grants[1]) == "Tormie CLI Chat")

    for (scope, permanent, expiry) in [("knowledge:read", false, "null"),
                                       ("records:write", true, "null"),
                                       ("knowledge:read", true, #""2031-01-01T00:00:00Z""#)] {
      let invalid = Data(#"{"tokens":[{"id":"111111111111111111111111","name":"Synthetic","scopes":["\#(scope)"],"expires_at":\#(expiry),"never_expires":\#(permanent)}]}"#.utf8)
      do {
        _ = try DeveloperCredentialRules.grants(decoder.decode(DeveloperGrantsResponse.self, from: invalid))
        preconditionFailure("An inconsistent lifetime was accepted")
      } catch {}
    }

    let badRevoked = Data(#"{"tokens":[],"revoked":[{"id":"222222222222222222222222","name":"Synthetic","scopes":["records:read"],"expires_at":"2026-01-01T00:00:00Z"}]}"#.utf8)
    do { _ = try DeveloperCredentialRules.grants(decoder.decode(DeveloperGrantsResponse.self, from: badRevoked)); preconditionFailure("A revoked entry without revoked_at was accepted") } catch {}
    let badScope = Data(#"{"tokens":[{"id":"111111111111111111111111","name":"Synthetic","scopes":["Not A Scope"],"expires_at":"2031-01-01T00:00:00Z"}]}"#.utf8)
    do { _ = try DeveloperCredentialRules.grants(decoder.decode(DeveloperGrantsResponse.self, from: badScope)); preconditionFailure("An invalid scope was accepted") } catch {}

    precondition(DeveloperCredentialRules.tokenID("111111111111111111111111"))
    precondition(!DeveloperCredentialRules.tokenID("../logout"))
    precondition(!DeveloperCredentialRules.tokenID("11111111111111111111111g"))
    let secret = "tmk_" + String(repeating: "a", count: 43)
    precondition(DeveloperCredentialRules.secret(secret))
    precondition(!DeveloperCredentialRules.secret(String(secret.dropLast())))
    precondition(!DeveloperCredentialRules.secret("tms_" + String(repeating: "a", count: 43)))

    let now = Date()
    let soon = ISO8601DateFormatter().string(from: now.addingTimeInterval(-60))
    let later = ISO8601DateFormatter().string(from: now.addingTimeInterval(86400))
    let created = DeveloperCredentialCreation(token: secret, id: "111111111111111111111111", scopes: ["knowledge:read"], expiresAt: later, createdAt: soon)
    let accepted = try DeveloperCredentialRules.created(created, expected: ["knowledge:read"])
    precondition(accepted.id == created.id)
    for invalid in [
      DeveloperCredentialCreation(token: secret, id: "short", scopes: ["knowledge:read"], expiresAt: later, createdAt: nil),
      DeveloperCredentialCreation(token: secret, id: created.id, scopes: ["agentroom:connector"], expiresAt: later, createdAt: nil),
      DeveloperCredentialCreation(token: secret, id: created.id, scopes: ["knowledge:read"], expiresAt: "not a date", createdAt: nil),
      DeveloperCredentialCreation(token: "tmk_short", id: created.id, scopes: ["knowledge:read"], expiresAt: later, createdAt: nil),
    ] {
      do { _ = try DeveloperCredentialRules.created(invalid, expected: ["knowledge:read"]); preconditionFailure("An invalid creation was accepted") } catch {}
    }

    precondition(DeveloperCredentialRules.days(90, capability: .connector) == 30)
    precondition(DeveloperCredentialRules.days(90, capability: .knowledge) == 90)
    precondition(DeveloperCredentialRules.days(5, capability: .knowledge) == 30)
    precondition(DeveloperCredentialRules.days(7, capability: .connector) == 7)
    precondition(DeveloperCredentialRules.validLabel("Synthetic laptop"))
    precondition(!DeveloperCredentialRules.validLabel("   "))
    precondition(!DeveloperCredentialRules.validLabel(String(repeating: "a", count: 61)))
    let requestName = DeveloperCredentialRules.requestName(label: "  Synthetic laptop  ")
    precondition(requestName.hasPrefix("Synthetic laptop · ") && requestName.count == 55)
    precondition(DeveloperCredentialRules.normalizedCode("abcd-efgh") == "ABCD-EFGH")
    precondition(DeveloperCredentialRules.normalizedCode(" ab cd ef gh ") == "ABCD-EFGH")
    precondition(DeveloperCredentialRules.normalizedCode("abc") == nil)
    let tokenRoute = try DeveloperWire.tokenRoute("111111111111111111111111")
    precondition(tokenRoute == "tokens/111111111111111111111111")
    do { _ = try DeveloperWire.tokenRoute("../tokens"); preconditionFailure("An invalid grant ID was accepted") } catch {}

    let readReview = CLIDeviceReview(access: "read", scopes: ["records:read"], expiresAt: later)
    let acceptedReview = try DeveloperCredentialRules.review(readReview)
    precondition(acceptedReview == readReview)
    let writeReview = CLIDeviceReview(access: "write", scopes: ["records:write", "records:read"], expiresAt: later)
    let acceptedWrite = try DeveloperCredentialRules.review(writeReview)
    precondition(acceptedWrite.scopes == ["records:read", "records:write"])
    for invalid in [
      CLIDeviceReview(access: "read", scopes: ["records:read", "records:write"], expiresAt: later),
      CLIDeviceReview(access: "admin", scopes: ["records:read"], expiresAt: later),
      CLIDeviceReview(access: "read", scopes: ["records:read"], expiresAt: "not a date"),
    ] {
      do { _ = try DeveloperCredentialRules.review(invalid); preconditionFailure("An invalid CLI review was accepted") } catch {}
    }

    let capabilities = try decoder.decode(ServiceConfig.Capabilities.self, from: Data(#"{"ai":false,"voice":false,"sync":false}"#.utf8))
    precondition(!capabilities.developerAccessAvailable)
    let legacy = try decoder.decode(ServiceConfig.Capabilities.self, from: Data(#"{"ai":false,"voice":false,"sync":false,"cli_knowledge_read":false,"cli_device_login":false,"external_note_actions":false}"#.utf8))
    precondition(!legacy.developerAccessAvailable)
    let enabled = try decoder.decode(ServiceConfig.Capabilities.self, from: Data(#"{"ai":false,"voice":false,"sync":false,"cli_knowledge_read":true,"cli_device_login":true,"external_note_actions":true}"#.utf8))
    precondition(enabled.developerAccessAvailable && enabled.knowledgeCredentialAvailable && enabled.connectorCredentialAvailable && enabled.cliDeviceLoginAvailable)
    precondition(enabled.connectorCredentialPurpose == "agentroom")
    let current = try decoder.decode(ServiceConfig.Capabilities.self, from: Data(#"{"ai":false,"voice":false,"sync":false,"external_note_actions":true,"connector_credentials_v1":true}"#.utf8))
    precondition(current.connectorCredentialPurpose == "connector")
    let knowledgeOnly = try decoder.decode(ServiceConfig.Capabilities.self, from: Data(#"{"ai":false,"voice":false,"sync":false,"cli_knowledge_read":true}"#.utf8))
    precondition(knowledgeOnly.developerAccessAvailable && knowledgeOnly.knowledgeCredentialAvailable && !knowledgeOnly.connectorCredentialAvailable && !knowledgeOnly.cliDeviceLoginAvailable)
    print("Developer credential decoding, scope/lifetime validation, CLI review rules and capability gates passed")

    if CommandLine.arguments.count > 1 {
      let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [String: String]
      let owner = UUID(uuidString: fixture["owner"]!)!
      let base = URL(string: fixture["origin"]!)!
      let client = try ServiceClient(baseURL: base, token: fixture["token"], expectedUserID: owner)
      let initial = try await client.developerGrants()
      precondition(initial.isEmpty)

      let knowledgeName = DeveloperCredentialRules.requestName(label: "Synthetic laptop")
      let knowledge = try await client.createDeveloperCredential(name: knowledgeName, capability: .knowledge, days: 90)
      precondition(knowledge.scopes == ["knowledge:read"] && DeveloperCredentialRules.tokenID(knowledge.id))
      let connectorName = DeveloperCredentialRules.requestName(label: "Synthetic assistant")
      let connector = try await client.createDeveloperCredential(name: connectorName, capability: .connector, days: 90)
      precondition(connector.scopes == ["agentroom:connector"])
      let legacyName = DeveloperCredentialRules.requestName(label: "Legacy assistant")
      let legacy = try await client.createDeveloperCredential(name: legacyName, capability: .connector, days: 30, connectorPurpose: "agentroom")
      precondition(legacy.scopes == ["agentroom:connector"])

      let listed = try await client.developerGrants()
      precondition(listed.count == 3)
      let storedKnowledge = listed.first { $0.id == knowledge.id }!
      let storedConnector = listed.first { $0.id == connector.id }!
      precondition(storedKnowledge.scopes == ["knowledge:read"] && storedKnowledge.name == knowledgeName)
      precondition(storedConnector.scopes == ["agentroom:connector"] && storedConnector.name == connectorName)
      let knowledgeExpiry = storedKnowledge.expiry!
      precondition(knowledgeExpiry.timeIntervalSinceNow > 80 * 86400)
      let connectorExpiry = storedConnector.expiry!
      precondition(connectorExpiry.timeIntervalSinceNow <= 31 * 86400)

      // A permanent read-only credential created on Web must not hide other grants on iOS.
      struct IssuedID: Decodable, Sendable { let id: String }
      let permanent: IssuedID = try await client.request("tokens", method: "POST", body: client.json([
        "name": "Synthetic reader", "scopes": ["knowledge:read"],
        "never_expires": true, "acknowledge_never_expires": true
      ]), timeout: 15)
      let mixed = try await client.developerGrants()
      precondition(mixed.count == 4)
      precondition(mixed.contains { $0.id == permanent.id && $0.neverExpires == true && !$0.hasEnded })
      try await client.revokeDeveloperCredential(id: permanent.id)
      let history = try await client.developerGrants()
      precondition(history.contains { $0.id == permanent.id && $0.revokedAt != nil && $0.hasEnded })

      try await client.revokeDeveloperCredential(id: knowledge.id)
      let after = try await client.developerGrants()
      precondition(!after.contains { $0.id == knowledge.id && $0.revokedAt == nil })
      precondition(after.contains { $0.id == knowledge.id && $0.revokedAt != nil })
      precondition(after.contains { $0.id == connector.id && $0.revokedAt == nil })

      let revokedClient = try ServiceClient(baseURL: base, token: knowledge.token, expectedUserID: owner)
      do { _ = try await revokedClient.developerGrants(); preconditionFailure("A revoked credential was accepted") }
      catch WorkspaceError.notAuthenticated {}

      let code = fixture["cliUserCode"]!
      let review = try await client.inspectCLIDeviceCode(code)
      precondition(review.access == "read" && review.scopes == ["records:read"])
      precondition(RecordTimestamp.date(review.expiresAt)! > Date())
      try await client.approveCLIDeviceCode(code)
      do { _ = try await client.inspectCLIDeviceCode(code); preconditionFailure("An approved code was accepted twice") }
      catch let error as ServiceRequestError { precondition(error.status == 404) }

      let wrong = try ServiceClient(baseURL: base, token: fixture["token"], expectedUserID: UUID())
      do { _ = try await wrong.developerGrants(); preconditionFailure("A different account was accepted") }
      catch WorkspaceError.notAuthenticated {}
      do { _ = try await wrong.inspectCLIDeviceCode(code); preconditionFailure("A different account inspected a code") }
      catch WorkspaceError.notAuthenticated {}
      print("Native developer credential creation, listing, revocation, CLI approval and workspace isolation passed")
    }
  }
}
