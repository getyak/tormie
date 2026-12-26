import Foundation
@main struct ChatMediaTests {
 static func main() async throws {
  var checks=0
  func check(_ b:Bool,_ label:String){checks+=1;if !b{print("FAIL \(label)");exit(1)}}
  let root=FileManager.default.temporaryDirectory.appendingPathComponent("chat-media-"+UUID().uuidString)
  defer{try? FileManager.default.removeItem(at:root)}
  try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
  let owner=try WorkspaceIdentity(baseURL:URL(string:"https://synthetic.invalid")!,userID:UUID())
  let other=try WorkspaceIdentity(baseURL:URL(string:"https://synthetic.invalid")!,userID:UUID())
  let original=Data("Synthetic original bytes, unchanged. 中文 🌿".utf8)
  let file=root.appendingPathComponent("original.txt");try original.write(to:file)
  let storage=ChatMediaStore(root:root.appendingPathComponent("drafts"))
  let voiceFile = root.appendingPathComponent("synthetic.m4a")
  try original.write(to: voiceFile)
  let voice = try await storage.stage(voiceFile, owner: owner, mime: "audio/mp4")
  try Data("Synthetic later replacement".utf8).write(to: voiceFile)
  let reopened = ChatMediaStore(root: root.appendingPathComponent("drafts"))
  check(try await reopened.bytes(voice, owner: owner) == original,
    "After reopening, the saved audio copy has its original bytes even if the source is replaced")
  _ = try voiceFile.resourceValues(forKeys: [.fileSizeKey])
  let fragment = Data(original.prefix(8))
  try fragment.write(to: voiceFile)
  do {
    _ = try await reopened.stage(voiceFile, owner: owner, mime: "audio/mp4", recordingBytes: original.count)
    check(false, "A stale open review cannot authorize a truncated copy")
  } catch ChatMediaError.missing {
    check(try Data(contentsOf: voiceFile) == fragment, "Rejecting a changed take leaves the original available")
  }
  let accepted = try await reopened.stage(voiceFile, owner: owner, mime: "audio/mp4", recordingBytes: fragment.count)
  check(try await reopened.bytes(accepted, owner: owner) == fragment,
    "A fresh explicit review at the new length can stage the same URL without using stale metadata")
  let media=try await storage.stage(file,owner:owner,mime:"text/plain")
  check(try await storage.bytes(media,owner:owner)==original,"Staged originals retain exact bytes")
  do{_=try await storage.bytes(media,owner:other);check(false,"Owner boundary")}catch{check(true,"Owner boundary")}
  try await storage.save(ChatDraftSnapshot(owner:owner,text:"Newer draft",media:[media]),revision:2)
  try await storage.save(ChatDraftSnapshot(owner:owner,text:"Stale draft"),revision:1)
  let loaded=try await storage.load(owner:owner)
  check(loaded?.text=="Newer draft" && loaded?.media.first==media,"Stale draft writes cannot replace current text or media")
  check(try await storage.load(owner:other)==nil,"Other accounts cannot restore a draft")
  let storedURL=try await storage.url(media,owner:owner);try Data("Changed bytes".utf8).write(to:storedURL)
  do{_=try await storage.bytes(media,owner:owner);check(false,"Damaged staged originals rejected")}catch{check(true,"Damaged staged originals rejected")}
  var invalid=media
  let json=try JSONSerialization.jsonObject(with:JSONEncoder().encode(invalid)) as! [String:Any]
  var forged=json;forged["fileExtension"]="../../outside"
  invalid=try JSONDecoder().decode(ChatMediaDraft.self,from:JSONSerialization.data(withJSONObject:forged))
  do{_=try await storage.url(invalid,owner:owner);check(false,"Path traversal rejected")}catch{check(true,"Path traversal rejected")}
  let legacy=Data("{\"id\":\"\(UUID().uuidString)\",\"text\":\"Legacy\",\"sources\":[],\"requestAI\":false,\"createdAt\":\"2026-10-31T00:00:00Z\"}".utf8)
  check(try JSONDecoder().decode(QueuedMessage.self,from:legacy).attachments==nil,"Existing text-only queues remain decodable")
  print("\(checks) chat media checks, 0 failures")
 }
}
