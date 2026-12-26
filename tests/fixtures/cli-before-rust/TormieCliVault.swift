import Foundation
import Security

func perform() throws -> [String: Any] {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard data.count <= 131072,
          let input = try JSONSerialization.jsonObject(with: data) as? [String: Any],
          let action = input["action"] as? String,
          let service = input["service"] as? String,
          service.hasPrefix("com.cubxxw.tormie.cli.profile."), service.count < 200,
          service.unicodeScalars.allSatisfy({ CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-").contains($0) }) else { return ["ok": false] }
    if action == "app-settings" {
        let saved = (UserDefaults(suiteName: "com.cubxxw.tormie.pi-prototype")?.dictionary(forKey: "LocalRuntimeOverrides.v1") as? [String: String]) ?? [:]
        let allowed: Set<String> = ["data", "service", "sessionNamespace"]
        return ["ok": true, "value": saved.filter { allowed.contains($0.key) && !$0.value.isEmpty && $0.value.count < 8192 }]
    }
    let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: "current"]
    if action == "read" {
        var request = query; request[kSecReturnData] = true; request[kSecMatchLimit] = kSecMatchLimitOne
        var result: CFTypeRef?; let status = SecItemCopyMatching(request as CFDictionary, &result)
        if status == errSecItemNotFound { return ["ok": true] }
        guard status == errSecSuccess, let bytes = result as? Data else { return ["ok": false] }
        return ["ok": true, "value": try JSONSerialization.jsonObject(with: bytes)]
    }
    if action == "clear" { let status = SecItemDelete(query as CFDictionary); return ["ok": status == errSecSuccess || status == errSecItemNotFound] }
    if action == "save", let value = input["value"] as? [String: Any] {
        let bytes = try JSONSerialization.data(withJSONObject: value)
        let update: [CFString: Any] = [kSecValueData: bytes, kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound { var creation = query; for (key, v) in update { creation[key] = v }; return ["ok": SecItemAdd(creation as CFDictionary, nil) == errSecSuccess] }
        return ["ok": status == errSecSuccess]
    }
    return ["ok": false]
}
let result = (try? perform()) ?? ["ok": false]
if let bytes = try? JSONSerialization.data(withJSONObject: result) { FileHandle.standardOutput.write(bytes) }
