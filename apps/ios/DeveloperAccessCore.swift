import Foundation

// Wire contracts and validation for account-owned developer credentials and
// CLI device sign-in. Views and tests share these rules so an unexpected
// response can never be shown as an issued credential.
struct DeveloperGrant: Decodable, Identifiable, Equatable, Sendable {
  var id: String
  var name: String
  var scopes: [String]
  var expiresAt: String?
  var neverExpires: Bool? = nil
  var createdAt: String? = nil
  var lastUsedAt: String? = nil
  var revokedAt: String? = nil

  var expiry: Date? { expiresAt.flatMap(RecordTimestamp.date) }

  var hasEnded: Bool {
    if revokedAt != nil { return true }
    if neverExpires == true { return false }
    return expiry.map { $0 <= Date() } ?? true
  }
}

struct DeveloperGrantsResponse: Decodable, Sendable {
  var tokens: [DeveloperGrant]
  var revoked: [DeveloperGrant]? = nil
}

struct DeveloperCredentialCreation: Decodable, Equatable, Sendable {
  var token: String
  var id: String
  var scopes: [String]
  var expiresAt: String
  var createdAt: String? = nil
}

struct CLIDeviceReview: Decodable, Equatable, Sendable {
  var access: String
  var scopes: [String]
  var expiresAt: String
}

struct CLIDeviceApproval: Decodable, Sendable {
  var approved: Bool? = nil
}

enum DeveloperCapability: String, CaseIterable, Identifiable, Sendable {
  case knowledge
  case connector
  var id: String { rawValue }
  var scopes: [String] { self == .knowledge ? ["knowledge:read"] : ["agentroom:connector"] }
}

enum DeveloperCredentialRules {
  static let dayChoices = [7, 30, 90]
  static let connectorMaxDays = 30
  static let defaultDays = 30
  static let maxLabelLength = 60

  static func tokenID(_ value: String) -> Bool {
    value.range(of: "^[a-f0-9]{24}$", options: .regularExpression) != nil
  }

  static func secret(_ value: String) -> Bool {
    value.range(of: "^tmk_[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil
  }

  static func timestamp(_ value: String) -> Bool {
    RecordTimestamp.date(value) != nil
  }

  static func scopes(_ values: [String]) -> Bool {
    !values.isEmpty && values.allSatisfy {
      $0.range(of: "^[a-z_][a-z_-]*:[a-z_]+$", options: .regularExpression) != nil
    }
  }

  static func matches(_ actual: [String], _ expected: [String]) -> Bool {
    actual.count == expected.count && expected.allSatisfy { actual.contains($0) }
  }

  static func days(_ requested: Int, capability: DeveloperCapability) -> Int {
    guard dayChoices.contains(requested) else { return defaultDays }
    return capability == .connector ? min(requested, connectorMaxDays) : requested
  }

  static func validLabel(_ label: String) -> Bool {
    let trimmed = label.trimmingCharacters(in: .whitespacesAndNewlines)
    return !trimmed.isEmpty && trimmed.count <= maxLabelLength
  }

  // A per-creation suffix keeps two terminals with the same display name
  // distinguishable when one of them is revoked or reconciled.
  static func requestName(label: String) -> String {
    label.trimmingCharacters(in: .whitespacesAndNewlines) + " · " + UUID().uuidString.lowercased()
  }

  static func displayName(_ grant: DeveloperGrant) -> String {
    let stripped = grant.name
      .replacingOccurrences(of: "^(Tormie CLI(?: Chat)?) [a-f0-9-]{36}$", with: "$1",
        options: [.regularExpression, .caseInsensitive])
      .replacingOccurrences(of: " · [a-f0-9-]{36}$", with: "",
        options: [.regularExpression, .caseInsensitive])
    return stripped.isEmpty ? grant.id : stripped
  }

  static func normalizedCode(_ value: String) -> String? {
    let compact = value.filter { !$0.isWhitespace && $0 != "-" }.uppercased()
    guard compact.range(of: "^[A-Z0-9]{8}$", options: .regularExpression) != nil else { return nil }
    let index = compact.index(compact.startIndex, offsetBy: 4)
    return compact[..<index] + "-" + compact[index...]
  }

  static func grants(_ response: DeveloperGrantsResponse) throws -> [DeveloperGrant] {
    func check(_ grant: DeveloperGrant, revoked: Bool) throws {
      let validExpiry = grant.neverExpires == true
        ? grant.expiresAt == nil && grant.scopes == DeveloperCapability.knowledge.scopes
        : grant.expiry != nil
      guard tokenID(grant.id), scopes(grant.scopes), validExpiry,
        grant.createdAt == nil || timestamp(grant.createdAt!),
        grant.lastUsedAt == nil || timestamp(grant.lastUsedAt!),
        revoked ? (grant.revokedAt != nil && timestamp(grant.revokedAt!)) : grant.revokedAt == nil
      else { throw WorkspaceError.invalidResponse }
    }
    try response.tokens.forEach { try check($0, revoked: false) }
    let revoked = response.revoked ?? []
    try revoked.forEach { try check($0, revoked: true) }
    return response.tokens + revoked
  }

  static func created(
    _ credential: DeveloperCredentialCreation, expected: [String]
  ) throws -> DeveloperCredentialCreation {
    guard tokenID(credential.id), matches(credential.scopes, expected),
      timestamp(credential.expiresAt), credential.createdAt == nil || timestamp(credential.createdAt!),
      secret(credential.token)
    else { throw WorkspaceError.invalidResponse }
    return credential
  }

  static func review(_ value: CLIDeviceReview) throws -> CLIDeviceReview {
    let expected: [String]
    switch value.access {
    case "read": expected = ["records:read"]
    case "write": expected = ["records:read", "records:write"]
    default: expected = []
    }
    guard !expected.isEmpty, matches(value.scopes, expected), timestamp(value.expiresAt) else {
      throw WorkspaceError.invalidResponse
    }
    return CLIDeviceReview(access: value.access, scopes: expected, expiresAt: value.expiresAt)
  }
}

enum DeveloperWire {
  static func tokenRoute(_ id: String) throws -> String {
    guard DeveloperCredentialRules.tokenID(id) else { throw WorkspaceError.invalidResponse }
    return "tokens/" + id
  }
}

extension ServiceConfig.Capabilities {
  var knowledgeCredentialAvailable: Bool { cliKnowledgeRead == true }
  var connectorCredentialAvailable: Bool { externalNoteActions == true }
  /// Older services accept the connector credential only as `purpose:"agentroom"`.
  var connectorCredentialPurpose: String { connectorCredentialsV1 == true ? "connector" : "agentroom" }
  var cliDeviceLoginAvailable: Bool { cliDeviceLogin == true }
  var developerAccessAvailable: Bool {
    knowledgeCredentialAvailable || connectorCredentialAvailable || cliDeviceLoginAvailable
  }
}

extension ServiceClient {
  func developerGrants() async throws -> [DeveloperGrant] {
    let response: DeveloperGrantsResponse = try await request(
      "tokens", query: [URLQueryItem(name: "history", value: "1")], timeout: 15)
    return try DeveloperCredentialRules.grants(response)
  }

  func createDeveloperCredential(
    name: String, capability: DeveloperCapability, days: Int, connectorPurpose: String = "connector"
  ) async throws -> DeveloperCredentialCreation {
    let purpose = connectorPurpose == "agentroom" ? "agentroom" : "connector"
    var body: [String: Any] = [
      "name": name,
      "expires_in_days": DeveloperCredentialRules.days(days, capability: capability),
    ]
    if capability == .connector { body["purpose"] = purpose } else { body["scopes"] = capability.scopes }
    let payload = try json(body)
    let created: DeveloperCredentialCreation = try await request(
      "tokens", method: "POST", body: payload, timeout: 15)
    return try DeveloperCredentialRules.created(created, expected: capability.scopes)
  }

  func revokeDeveloperCredential(id: String) async throws {
    let route = try DeveloperWire.tokenRoute(id)
    let _: EmptyResponse = try await request(route, method: "DELETE", timeout: 15)
  }

  func inspectCLIDeviceCode(_ code: String) async throws -> CLIDeviceReview {
    let payload = try json(["user_code": code])
    let review: CLIDeviceReview = try await request(
      "auth/cli/device/inspect", method: "POST", body: payload, timeout: 15)
    return try DeveloperCredentialRules.review(review)
  }

  func approveCLIDeviceCode(_ code: String) async throws {
    let payload = try json(["user_code": code])
    let approval: CLIDeviceApproval = try await request(
      "auth/cli/device/approve", method: "POST", body: payload, timeout: 15)
    guard approval.approved == true else { throw WorkspaceError.invalidResponse }
  }
}
