import Foundation
extension ChatMediaStore {
 func block(ready:AsyncStream<Void>.Continuation,release:DispatchSemaphore) {ready.yield();release.wait()}
}
@main @MainActor struct ChatBoundaryTests {
 static func main() async throws {
  let root=URL(fileURLWithPath:CommandLine.arguments[2])
  let url=URL(string:CommandLine.arguments[1])!
  let userA=ServiceUser(id:UUID(uuidString:"12345678-1234-4234-8234-123456789012")!)
  let userB=ServiceUser(id:UUID(uuidString:"22345678-1234-4234-8234-123456789012")!)
  let ownerA=try WorkspaceIdentity(baseURL:url,userID:userA.id)
  let ownerB=try WorkspaceIdentity(baseURL:url,userID:userB.id)
  let disk=WorkspaceDisk(cache:WorkspaceCache(root:root.appendingPathComponent("cache")))
  var stateB=CachedWorkspace(identity:ownerB)
  stateB.pendingMessages=[QueuedMessage(text:"PRIVATE account B queued message",sources:[],requestAI:false,createdAt:"2026-10-31T00:00:00Z")]
  try await disk.save(stateB,revision:0)
  let files=ChatMediaStore(root:root.appendingPathComponent("files"))
  let store=WorkspaceStore(cache:disk,chatFiles:files)
  store.serverAddress=url.absoluteString
  store.session=ServiceSession(user:userA,accessToken:"synthetic-account-A")
  store.state=CachedWorkspace(identity:ownerA)
  store.config=ServiceConfig(auth:.init(mode:"server",providers:[:]),capabilities:.init(ai:false,voice:false,sync:true,vision:false,chatMedia:true))
  let original=root.appendingPathComponent("synthetic.txt");try Data("Synthetic file".utf8).write(to:original)
  guard await store.stageChatMedia(original,mime:"text/plain") else {fatalError("stage failed")}
  store.messageDraft="Account A message"
  store.analyzeChatImages=true
  let sending=Task{await store.sendMessage()}
  while !FileManager.default.fileExists(atPath:root.appendingPathComponent("first-message-ready").path) {try await Task.sleep(for:.milliseconds(10))}
  let ready=AsyncStream<Void>.makeStream(),release=DispatchSemaphore(value:0)
  let blocked=Task.detached{await files.block(ready:ready.continuation,release:release)}
  var iterator=ready.stream.makeAsyncIterator();_=await iterator.next()
  try Data().write(to:root.appendingPathComponent("release-http"))
  while !store.pendingMessages.isEmpty {try await Task.sleep(for:.milliseconds(10))}
  try await Task.sleep(for:.milliseconds(50))
  let activation=Task { @MainActor in try await store.activate(ServiceSession(user:userB,accessToken:"synthetic-account-B")) }
  while store.session?.user.id != userB.id { await Task.yield() }
  guard !store.analyzeChatImages else { fatalError("Photo consent crossed account boundary") }
  release.signal();await blocked.value;try await activation.value;await sending.value
  let sent=try String(contentsOf:root.appendingPathComponent("sent.jsonl"),encoding:.utf8)
  guard !sent.contains("PRIVATE account B"), store.pendingMessages.count==1 else { fatalError("An old client sent a new account’s queue") }
  let svg=root.appendingPathComponent("synthetic.svg")
  try Data("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"20\" height=\"20\"><rect width=\"20\" height=\"20\" fill=\"green\"/></svg>".utf8).write(to:svg)
  guard await store.stageChatMedia(svg,mime:"image/svg+xml"),store.chatMedia.count==1 else { fatalError("Unpreviewable original could not be staged") }
  let userC=ServiceUser(id:UUID())
  let ownerC=try WorkspaceIdentity(baseURL:url,userID:userC.id)
  let draftFiles=ChatMediaStore(root:root.appendingPathComponent("unread-drafts"))
  try await draftFiles.save(ChatDraftSnapshot(owner:ownerC,text:"Saved but not read yet"),revision:0)
  let unopened=WorkspaceStore(cache:disk,chatFiles:draftFiles)
  unopened.serverAddress=url.absoluteString;unopened.session=ServiceSession(user:userC,accessToken:"synthetic-C")
  unopened.state=CachedWorkspace(identity:ownerC)
  try await unopened.activate(ServiceSession(user:userC,accessToken:"synthetic-C-again"))
  guard unopened.messageDraft=="Saved but not read yet" else {fatalError("Account activation did not restore an unread draft")}
  unopened.messageDraft="Typed before the composer mounted"
  await unopened.prepareChatDraft()
  guard try await draftFiles.load(owner:ownerC)?.text=="Typed before the composer mounted" else {fatalError("An initial nonempty draft was not saved")}
  print("5 chat account-boundary checks, 0 failures")
 }
}
