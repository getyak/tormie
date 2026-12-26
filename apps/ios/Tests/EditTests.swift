import Foundation
@main @MainActor struct EditTests {
 static func main() async throws {
  var checks=0
  func check(_ b:Bool,_ s:String){checks+=1;if !b{print("FAIL \(s)");exit(1)}}
  let url=URL(string:CommandLine.arguments[1])!
  let user=ServiceUser(id:UUID(),email:"synthetic@example.test",providers:["email"])
  let root=FileManager.default.temporaryDirectory.appendingPathComponent("edit-test-"+UUID().uuidString)
  defer{try? FileManager.default.removeItem(at:root)}
  let store=WorkspaceStore(cache:WorkspaceDisk(cache:WorkspaceCache(root:root)))
  func waitForDelivery() async throws -> Bool {
    for _ in 0..<250 {
      if store.pending.isEmpty && !store.syncing { return true }
      try await Task.sleep(for: .milliseconds(20))
    }
    return false
  }
  store.serverAddress=url.absoluteString;store.session=ServiceSession(user:user,accessToken:"synthetic-session")
  let identity=try WorkspaceIdentity(baseURL:url,userID:user.id)
  let original=ServiceRecord(id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",text:"  Original words\n",kind:"text",capturedAt:"2026-10-30T01:02:03Z",version:2)
  store.state=CachedWorkspace(identity:identity,records:[original]);store.referenceRecord(original)
  let text="  完整 edit 🌿\nwith whitespace\n"
  check(await store.edit(record:original,text:text),"Version save succeeds")
  check(try await waitForDelivery(),"The saved text revision reaches the server")
  check(store.records.first?.text==text && store.records.first?.version==3,"Complete Unicode text and whitespace survive version save")
  check(store.selectedRecord==nil,"Saving from the dedicated editor cannot open the detail sheet")
  check(store.reference?.quote==original.text && store.reference?.version==2,"An old unsent reference remains its selected exact version")
  var stale=original;stale.version=1
  check(!(await store.edit(record:stale,text:"Synthetic stale edit")),"Stale expected version is rejected")
  check(store.records.first?.text==text && store.error != nil,"A conflict retains the latest original and exposes recovery")
  check(!(await store.edit(record:original,text:"   \n")),"Empty edit cannot create a revision")
  check(!(await store.edit(record:original,text:"Synthetic retired edit",sessionID:UUID())),"An editor from a retired session cannot send a save")
  let photo = ServiceAsset(id:"aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaaa",mimeType:"image/png")
  var photoRecord = original
  photoRecord.id = "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa"; photoRecord.assets = [photo]
  check(await store.edit(record:photoRecord,text:"",sessionID:store.writingSessionID),"An attachment-backed record can save a cleared caption")
  check(try await waitForDelivery(),"The cleared caption is acknowledged")
  let savedPhoto = store.records.first { $0.id == photoRecord.id }
  check(savedPhoto?.text == "" && savedPhoto?.assets == [photo] && savedPhoto?.version == 3,"Caption removal preserves the exact attachment")
  let fixture = root.appendingPathComponent("synthetic-edit-attachment.png")
  try FileManager.default.createDirectory(at: root, withIntermediateDirectories:true)
  try Data([0x89, 0x50, 0x4e, 0x47]).write(to:fixture)
  store.config=ServiceConfig(auth:.init(mode:"email",providers:[:]), capabilities:.init(ai:false,voice:false,sync:true,noteAttachmentEdits:true))
  let attached = try await store.stageEditAttachment(fixture, mime:"image/png", owner:identity, sessionID:store.writingSessionID)
  let key=UUID(uuidString:"33333333-3333-4333-8333-333333333333")!
  guard let base=savedPhoto else { throw WorkspaceError.invalidResponse }
  check(await store.edit(record:base,text:"  Revised caption\n",addingMedia:[attached],requestID:key,sessionID:store.writingSessionID),
    "An added original and caption save together")
  check(try await waitForDelivery(),"The caption and new original reach the same version")
  let revised=store.records.first { $0.id == photoRecord.id }
  check(revised?.text == "  Revised caption\n" && revised?.version == 4 && revised?.assets?.count == 2 && revised?.assets?.first == photo,
    "The revision retains the previous photo and appends the uploaded original")
  check(revised?.assets?.last?.sha256 == attached.sha256, "The original bytes keep their checksum")
  await store.releaseEditAttachments([attached],owner:identity)
  print("\(checks) editor checks, 0 failures")
 }
}
