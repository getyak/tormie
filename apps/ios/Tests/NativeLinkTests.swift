import Foundation

@main struct NativeLinkTests {
  static func main() throws {
    let base=URL(string:"https://synthetic.example:18443")!
    let ticket=String(repeating:"a",count:43)
    let good="https://synthetic.example:18443/api/v1/auth/link/native/start?ticket="+ticket
    let accepted=try NativeIdentityLink.url(good,baseURL:base)
    precondition(accepted.absoluteString == good)
    for wrong in [
      "https://other.example/api/v1/auth/link/native/start?ticket="+ticket,
      good+"&owner=other",good+"&ticket="+ticket,good+"#private",
      "https://user:password@synthetic.example:18443/api/v1/auth/link/native/start?ticket="+ticket,
      "https://synthetic.example:18443/api/v1/auth/google/start?access_token=secret",
      "https://synthetic.example:18443/api/v1/auth/link/native/start?ticket=short"
    ] {
      do { _=try NativeIdentityLink.url(wrong,baseURL:base);preconditionFailure("Rejected an invalid native link URL") }
      catch {}
    }
    let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
    let config=try decoder.decode(ServiceConfig.self,from:Data(#"{"auth":{"mode":"server","providers":{"email":true},"native_identity_linking":true},"capabilities":{"ai":false,"voice":false,"sync":true}}"#.utf8))
    precondition(config.auth.nativeIdentityLinking == true)
    print("Native identity-link origin, ticket and capability checks passed")
  }
}
