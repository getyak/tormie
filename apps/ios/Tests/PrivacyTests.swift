import Foundation
@main struct PrivacyTests {
 static func main() async throws {
  let owner=UUID(uuidString:"10000000-0000-4000-8000-000000000001")!
  let raw=Data(#"{"user_id":"10000000-0000-4000-8000-000000000001","ai_processing":false,"voice_transcription":false,"disclosure":{"version":"synthetic-v1","ai":{"provider":"DeepSeek","model":"synthetic","description":"Selected text"},"voice":{"provider":"Doubao","model":"synthetic","description":"Selected audio"},"terms":"Provider terms apply","policy_url":"https://tormie.com/app-privacy/"}}"#.utf8)
  let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
  let value=try decoder.decode(ProcessingPrivacy.self,from:raw)
  try value.validate(owner:owner)
  precondition(!value.aiProcessing && !value.voiceTranscription)
  do {try value.validate(owner:UUID());preconditionFailure("Wrong account privacy accepted")}catch{}
  precondition(value.disclosure.ai.provider == "DeepSeek")
  print("Privacy disclosure, default-off permissions and account binding passed")
  let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  defer { try? FileManager.default.removeItem(at:root) }
  let disk=WorkspaceDisk(cache:WorkspaceCache(root:root)),identity=try WorkspaceIdentity(baseURL:URL(string:"https://synthetic.invalid")!,userID:owner)
  let peer=try WorkspaceIdentity(baseURL:URL(string:"https://synthetic.invalid")!,userID:UUID())
  try await disk.save(CachedWorkspace(identity:identity),revision:1);try await disk.save(CachedWorkspace(identity:peer),revision:1)
  try await disk.erase(identity:identity)
  try await disk.save(CachedWorkspace(identity:identity),revision:2)
  let removed=try await disk.load(identity:identity),retained=try await disk.load(identity:peer)
  precondition(removed == nil && retained != nil)
  print("Owned native cache deletion and stale-write refusal passed")
  if CommandLine.arguments.count>1 {
   let fixture=try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1]))) as! [String:String]
   let account=UUID(uuidString:fixture["owner"]!)!,client=try ServiceClient(baseURL:URL(string:fixture["origin"]!)!,token:fixture["token"],expectedUserID:account)
   let initial=try await client.processingPrivacy();try initial.validate(owner:account);precondition(!initial.aiProcessing)
   let granted=try await client.updateProcessingPrivacy(ai:true,voice:false,disclosureVersion:initial.disclosure.version);precondition(granted.aiProcessing && !granted.voiceTranscription)
   let revoked=try await client.updateProcessingPrivacy(ai:false,voice:false,disclosureVersion:initial.disclosure.version);precondition(!revoked.aiProcessing)
   try await client.deleteAccount(confirmation:"DELETE")
   do {_=try await client.processingPrivacy();preconditionFailure("Deleted session accepted")}catch WorkspaceError.notAuthenticated {}
   print("Native HTTP consent, revocation, deletion and session invalidation passed")
  }
 }
}
