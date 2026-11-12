import Foundation

@main struct DeviceSessionTests {
  static func main() async throws {
    let owner=UUID(uuidString:"10000000-0000-4000-8000-000000000001")!
    let raw=Data(#"{"user_id":"10000000-0000-4000-8000-000000000001","server_time":"2026-11-12T01:00:00Z","devices":[{"id":"20000000-0000-4000-8000-000000000001","client":"ios","platform":"iOS","browser":null,"sign_in_method":"email","created_at":"2026-11-11T01:00:00Z","last_seen_at":"2026-11-12T01:00:00Z","ended_at":null,"expires_at":"2027-11-11T01:00:00Z","status":"online","current":true}],"recent_sign_ins":[],"online_window_seconds":120,"history_days":30,"history_limit":30}"#.utf8)
    let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
    let result=try decoder.decode(DeviceSessionsResponse.self,from:raw)
    try result.validate(owner:owner)
    precondition(result.devices.first?.name == "Tormie for iPhone")
    precondition(result.devices.first?.statusLabel == "Online")
    precondition(result.devices.first?.current == true)
    do {try result.validate(owner:UUID());preconditionFailure("A different owner was accepted")}catch{}
    let id=result.devices[0].id
    let route=try DeviceSessionWire.route(id:id)
    precondition(route == "auth/devices/"+id)
    for invalid in ["../logout","not-an-id",id+"/extra"] {
      do {_=try DeviceSessionWire.route(id:invalid);preconditionFailure("An invalid device ID was accepted")}catch{}
    }
    var unknown=result.devices[0];unknown.client="unknown";unknown.platform="Unknown";unknown.status="unknown"
    precondition(unknown.name == "Unidentified device" && unknown.statusLabel == "Activity unknown")
    print("Device decoding, labels, owner verification and route boundaries passed")
    if CommandLine.arguments.count > 1 {
      let fixture=try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1]))) as! [String:String]
      let account=UUID(uuidString:fixture["owner"]!)!,base=URL(string:fixture["origin"]!)!
      let client=try ServiceClient(baseURL:base,token:fixture["token"],expectedUserID:account)
      let first=try await client.deviceSessions()
      precondition(first.devices.count == 3 && first.devices.first?.current == true)
      let peer=first.devices.first { $0.client == "macos" }!
      try await client.signOutDevice(peer.id)
      let next=try await client.deviceSessions()
      precondition(next.devices.count == 2 && next.recentSignIns.first { $0.id == peer.id }?.status == "signed_out")
      let revoked=try ServiceClient(baseURL:base,token:fixture["peer_token"],expectedUserID:account)
      do {_=try await revoked.deviceSessions();preconditionFailure("Revoked native session was accepted")}
      catch WorkspaceError.notAuthenticated {}
      try await client.signOutOtherDevices()
      let final=try await client.deviceSessions()
      precondition(final.devices.count == 1 && final.devices[0].current)
      let wrong=try ServiceClient(baseURL:base,token:fixture["token"],expectedUserID:UUID())
      do {_=try await wrong.deviceSessions();preconditionFailure("Wrong account was accepted")}
      catch WorkspaceError.notAuthenticated {}
      print("Native HTTP devices, owner isolation, remote revocation, history and current-session retention passed")
    }
  }
}
