import Foundation
import Security

func perform() throws -> [String: Any] {
    let bytes = FileHandle.standardInput.readDataToEndOfFile()
    guard bytes.count <= 131072, let input = try JSONSerialization.jsonObject(with: bytes) as? [String: Any],
          let action = input["action"] as? String, let service = input["service"] as? String,
          service.hasPrefix("com.cubxxw.tormie.pi-prototype.session."), service.count < 2048 else { return ["ok": false] }
    let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: "current"]
    if action == "read" {
        var request = query; request[kSecReturnData] = true; request[kSecMatchLimit] = kSecMatchLimitOne
        var result: CFTypeRef?; let status = SecItemCopyMatching(request as CFDictionary, &result)
        if status == errSecItemNotFound { return ["ok": true] }
        guard status == errSecSuccess, let data = result as? Data else { return ["ok": false] }
        return ["ok": true, "value": try JSONSerialization.jsonObject(with: data)]
    }
    if action == "clear" { let status = SecItemDelete(query as CFDictionary); return ["ok": status == errSecSuccess || status == errSecItemNotFound] }
    if action == "save", let value = input["value"] as? [String: Any] {
        let data = try JSONSerialization.data(withJSONObject: value)
        let values: [CFString: Any] = [kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let status = SecItemUpdate(query as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            var creation = query; for (key, value) in values { creation[key] = value }
            return ["ok": SecItemAdd(creation as CFDictionary, nil) == errSecSuccess]
        }
        return ["ok": status == errSecSuccess]
    }
    return ["ok": false]
}
let result = (try? perform()) ?? ["ok": false]
if let data = try? JSONSerialization.data(withJSONObject: result) { FileHandle.standardOutput.write(data) }
