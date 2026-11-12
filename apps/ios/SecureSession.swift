import Foundation
import Security

protocol SessionPersistence {
  func read() throws -> ServiceSession?
  func save(_ session: ServiceSession) throws
  func clear() throws
}

// Session credentials never enter UserDefaults, cache files, diagnostics or URLs.
struct SessionVault: SessionPersistence {
  let service: String
  init(origin: String) {
    service = (Bundle.main.bundleIdentifier ?? "com.tormie.prototype") + ".session." + origin
  }
  func read() throws -> ServiceSession? {
    var result: CFTypeRef?
    let status = SecItemCopyMatching(
      [
        kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: "current",
        kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne,
      ] as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = result as? Data else {
      throw WorkspaceError.secureStorage(status)
    }
    return try JSONDecoder().decode(ServiceSession.self, from: data)
  }
  func save(_ session: ServiceSession) throws {
    let data = try JSONEncoder().encode(session)
    let query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: "current",
    ]
    let values: [CFString: Any] = [
      kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
    ]
    let update = SecItemUpdate(query as CFDictionary, values as CFDictionary)
    if update == errSecItemNotFound {
      var create = query
      for (key, value) in values { create[key] = value }
      let added = SecItemAdd(create as CFDictionary, nil)
      guard added == errSecSuccess else { throw WorkspaceError.secureStorage(added) }
    } else if update != errSecSuccess {
      throw WorkspaceError.secureStorage(update)
    }
  }
  func clear() throws {
    let status = SecItemDelete(
      [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: "current"]
        as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw WorkspaceError.secureStorage(status)
    }
  }
}
