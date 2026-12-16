import Foundation
import Vision

@main struct PhoneConnectionTests {
  static func main() async throws {
    let sample = "123456"
    for name in ["https://api.example.test/secret","127.0.0.1","localhost","http://mac.local","https://me@notes.test",
                 "a.test?x","a.test#x","https://a.test:65536","app.local:0","..local","127.1","192.168.1.999"] {
      precondition((try? PhoneInvitation(server:name,code:sample)) == nil, "Rejected server was accepted")
    }
    let valid = try PhoneInvitation(server:"Home.local:8379",code:"000123")
    precondition(valid.origin.absoluteString == "https://home.local:8379")
    precondition((try? PhoneInvitation(server:"mac.local",code:"111111\n")) == nil)
    precondition((try? PhoneInvitation.scan("https://example.test")) == nil)
    precondition((try? PhoneInvitation(server:"api.example.test",code:sample,pin:String(repeating:"0",count:64))) == nil)
    let message = #"{"type":"tormie-phone-v1","server":"https://home.local:8379","code":"000123"}"#
    let parsed = try PhoneInvitation.scan(message)
    precondition(parsed.origin == valid.origin && parsed.code == valid.code)
    print("Phone invitation parsing passed")
    guard CommandLine.arguments.count == 2 else { return }
    // Explicit, disposable personal-instance fixture. Read only the identity and
    // invitation from a private test directory. Credentials never enter argv.
    let folder = URL(fileURLWithPath:CommandLine.arguments[1])
    let detector = VNDetectBarcodesRequest()
    detector.symbologies = [.qr]
    try VNImageRequestHandler(url:folder.appendingPathComponent("code.png"),options:[:]).perform([detector])
    guard detector.results?.count == 1, let raw = detector.results?.first?.payloadStringValue else {
      throw PhoneConnectionError.invitation
    }
    let scanned = try PhoneInvitation.scan(raw)
    let manual = try String(contentsOf:folder.appendingPathComponent("manual"),encoding:.utf8).split(separator:"\n")
    let invitation = try PhoneInvitation(server:String(manual[0]),code:String(manual[1]))
    precondition(scanned.origin == invitation.origin && scanned.pin == invitation.pin && scanned.code == invitation.code)
    let target = try String(contentsOf:folder.appendingPathComponent("identity"),encoding:.utf8).split(separator:"\n")
    precondition(invitation.origin.absoluteString == target[0])
    let proof = UUID().uuidString.replacingOccurrences(of:"-",with:"").lowercased()
    let bad = try ServiceClient(baseURL:invitation.origin,pairingPin:String(repeating:"0",count:64))
    do { _ = try await bad.config(); preconditionFailure("Wrong TLS pin accepted") } catch is URLError {}
    let (_,auth) = try await invitation.connect(proof:proof+proof)
    precondition(auth.user?.id == UUID(uuidString:String(target[1])))
    let client = try ServiceClient(baseURL:invitation.origin,token:auth.accessToken,expectedUserID:auth.user?.id,pairingPin:invitation.pin)
    let page = try await client.records()
    if let expected = try? String(contentsOf:folder.appendingPathComponent("expected"),encoding:.utf8) {
      precondition(page.records.filter({ $0.text == expected }).count == 1)
      print("Synthetic original returned from the paired account")
    }
    try await client.logout()
    print("Matching manual and QR credentials, rejected wrong TLS pin, pinned TLS, exact realm, owner, Notes and logout passed")
  }
}
