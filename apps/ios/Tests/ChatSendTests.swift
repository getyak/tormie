import CoreGraphics
import Foundation
import ImageIO

extension WorkspaceDisk {
 func blockChatSave(ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) {
  ready.yield(); release.wait()
 }
}
// The deployed queue model before message-only support. Its synthesized
// Codable implementation discards fields added to a newer queued message.
private struct LegacyQueuedMessage: Codable {
 var id: UUID
 var text: String
 var sources: [SourceReference]
 var requestAI: Bool
 var createdAt: String
 var attachments: [ChatMediaDraft]?
 var wireBody: Data?
 var analyzeImages: Bool?
 var notBefore: Date?
 var agentID: String?
 var conversationID: String?
 var feedbackReplyID: String?
 var noteResearch: Bool?
 var referenceDay: ChatReferenceDay?
}

private func rewriteLegacyQueues(_ file: URL, client: ServiceClient, checkpointEmptySend: Bool) throws {
 var snapshot = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [String: Any]
 for lane in ["pendingMessages", "messageDrafts"] {
  guard let rows = snapshot[lane] else { continue }
  var old = try JSONDecoder().decode([LegacyQueuedMessage].self, from: JSONSerialization.data(withJSONObject: rows))
  if checkpointEmptySend && lane == "pendingMessages" {
   for index in old.indices {
    let message = old[index]
    old[index].requestAI = false
    old[index].wireBody = try client.messageBody(text: message.text, sources: message.sources, requestAI: false,
      id: message.id, agentID: message.agentID, conversationID: message.conversationID)
    old[index].agentID = nil
    old[index].conversationID = nil
   }
  }
  snapshot[lane] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(old))
 }
 try JSONSerialization.data(withJSONObject: snapshot).write(to: file, options: .atomic)
}

@main @MainActor struct ChatSendTests {
 static func main() async throws {
  var checks=0
  func check(_ b:Bool,_ s:String){checks+=1;if !b{print("FAIL \(s)");exit(1)}}
  let root=FileManager.default.temporaryDirectory.appendingPathComponent("chat-send-"+UUID().uuidString)
  defer{try? FileManager.default.removeItem(at:root)}
  try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
  let context=CGContext(data:nil,width:20,height:20,bitsPerComponent:8,bytesPerRow:80,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
  context.setFillColor(CGColor(red:0.1,green:0.6,blue:0.2,alpha:1));context.fill(CGRect(x:0,y:0,width:20,height:20))
  let bytes=NSMutableData();let destination=CGImageDestinationCreateWithData(bytes,"public.png" as CFString,1,nil)!
  CGImageDestinationAddImage(destination,context.makeImage()!,nil);check(CGImageDestinationFinalize(destination),"Synthetic photo generated")
  let file=root.appendingPathComponent("Synthetic photo.png");try (bytes as Data).write(to:file)
  let url=URL(string:CommandLine.arguments[1])!
  let user=ServiceUser(id:UUID(uuidString:"12345678-1234-4234-8234-123456789012")!,email:"synthetic@example.test")
  let owner=try WorkspaceIdentity(baseURL:url,userID:user.id)
  let files=ChatMediaStore(root:root.appendingPathComponent("files"))
  let cache=WorkspaceCache(root:root.appendingPathComponent("cache"))
  let disk=WorkspaceDisk(cache:cache)
  let store=WorkspaceStore(cache:disk,chatFiles:files);store.serverAddress=url.absoluteString
  store.session=ServiceSession(user:user,accessToken:"synthetic-session");store.state=CachedWorkspace(identity:owner)
  store.config=ServiceConfig(auth:.init(mode:"server",providers:[:]),capabilities:.init(ai:false,voice:false,sync:true,vision:true,chatMedia:true))
  check(await store.stageChatMedia(file,mime:"image/png"),"Photo is staged locally")
  let media=store.chatMedia[0]
  check(!store.analyzeChatImages && media.viewingMime != nil,"Photo understanding requires an explicit choice; viewing copy is derived")
  let ready=AsyncStream<Void>.makeStream();let release=DispatchSemaphore(value:0)
  let blocker=Task.detached{await disk.blockChatSave(ready:ready.continuation,release:release)}
  var iterator=ready.stream.makeAsyncIterator();_=await iterator.next()
  store.messageDraft="Original caption 中文 🌿";store.syncing=true
  let send=Task{@MainActor in await store.sendMessage()}
  while store.pendingMessages.isEmpty {await Task.yield()}
  store.messageDraft="New words typed while saving"
  release.signal();await blocker.value;await send.value
  check(store.chatMedia.first?.id==media.id && store.messageDraft.hasPrefix("New words"),"Typing during saving preserves the newer draft and its original")
  store.syncing=false
  await store.flush()
  check(store.pendingMessages.count==1 && store.pendingMessages[0].attachments?.first?.recordBody != nil,"Lost original acknowledgement retains frozen record request")
  await store.flush()
  check(store.pendingMessages.count==1 && store.pendingMessages[0].wireBody != nil,"Lost message acknowledgement retains frozen final request")
  await store.flush()
  check(store.pendingMessages.isEmpty && store.messages.count==1,"Retry acknowledges the same message without duplicating it")
  check(store.messages[0].sources?.first?.purpose=="attachment" && store.messages[0].sources?.first?.viewingAsset != nil,"Sent message retains immutable original and viewing copy")
  check(try await files.bytes(media,owner:owner)==bytes as Data,"Send acknowledgement cannot delete media retained by a newer draft")
  check(store.records.count==1,"Retries created one preserved original")
  let response=try await URLSession.shared.data(from:url.appendingPathComponent("qa-counts")).0
  let counts=try JSONSerialization.jsonObject(with:response) as! [String:Int]
  check(counts["uploads"]==2 && counts["records"]==1 && counts["messages"]==1 && counts["feedback"]==0,"Original plus derived copy upload once; retries never trigger capture feedback")
  let conversationID = "12345678-1234-4234-8234-123456789013"
  store.state?.primaryConversationID = conversationID
  store.state?.sharedConversationID = conversationID
  let epoch = store.connectionOwnerEpoch!
  let question = "What did I write about travel?"
  store.syncing = true
  do {
   try await store.queueNoteSearchQuestion(question, epoch: epoch)
   check(false, "A service without note research cannot admit a question")
  } catch { check(store.pendingMessages.isEmpty, "An unsupported service leaves the queue unchanged") }
  store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]),
    capabilities: .init(ai: true, voice: false, sync: true, sharedAgentConversation: true, noteResearch: true))
  do {
   try await store.queueNoteSearchQuestion(question, epoch: epoch)
   check(false, "AI processing consent is required")
  } catch { check(store.pendingMessages.isEmpty, "Missing consent leaves the queue unchanged") }
  store.processingPrivacy = ProcessingPrivacy(userId: user.id, aiProcessing: true, voiceTranscription: false,
    disclosure: .init(version: "synthetic-permission-v1",
      ai: .init(provider: "Synthetic fixture", model: "synthetic", description: "Synthetic text only."),
      voice: .init(provider: "Synthetic fixture", model: "synthetic", description: "Synthetic audio only."),
      terms: "Synthetic local fixture.", policyUrl: "https://tormie.com/app-privacy/"))
  do {
   try await store.queueNoteSearchQuestion(question, epoch: UUID())
   check(false, "A retired search cannot send into another account")
  } catch { check(store.pendingMessages.isEmpty, "A retired search leaves the queue unchanged") }
  try await store.queueNoteSearchQuestion(question, epoch: epoch)
  let queued = store.pendingMessages.first!
  check(store.pendingMessages.count == 1 && queued.text == question && queued.agentID == "tormie"
    && queued.conversationID == conversationID && queued.sources.isEmpty && queued.noteResearch == true
    && queued.requestAI, "One explicit question targets Tormie with library research enabled")
  check(store.messageDraft == "New words typed while saving" && store.chatMedia.first?.id == media.id,
    "Search sends leave the ordinary chat draft and attachments in place")
  check(try await disk.load(identity: owner)?.pendingMessages == [queued], "The queued question survives reopening")
  store.syncing = false
  await store.flush()
  let wire = try JSONSerialization.jsonObject(with: store.pendingMessages.first!.wireBody!) as! [String: Any]
  check(wire["note_research"] as? Bool == true && wire["id"] as? String == queued.id.uuidString.lowercased(),
    "Lost acknowledgement retains the exact research request")
  await store.flush()
  check(store.pendingMessages.isEmpty && store.messages.filter { $0.text == question }.count == 1,
    "Question retry acknowledges one message without duplication")

  store.config?.capabilities.messageOnlyChat = true
  store.config?.capabilities.continuousChat = true
  let privateWords = "Synthetic standalone message 中文"
  check(!store.canSendMessageOnly, "The one-message action is unavailable while an original is attached")
  await store.sendMessage(messageOnly: true)
  check(store.pendingMessages.isEmpty && store.chatMedia.first?.id == media.id && store.messageDraft == "New words typed while saving",
    "An incompatible one-message action retains the entire draft")
  store.removeChatMedia(media.id)
  store.messageDraft = ChatReplyText.quoting(id: queued.id.uuidString, text: "Synthetic quoted note", draft: privateWords)
  check(!store.canSendMessageOnly, "The one-message action cannot send the body of a quoted reply")
  store.messageDraft = privateWords
  store.config?.capabilities.messageOnlyChat = nil
  check(!store.canSendMessageOnly, "A service without the capability does not offer one-message sending")
  store.config?.capabilities.messageOnlyChat = true
  check(store.canSendMessageOnly, "The shared hosted Tormie composer offers one-message sending for text")
  store.syncing = true
  await store.sendMessage(messageOnly: true)
  let privateItem = store.pendingMessages.first!
  check(privateItem.text.isEmpty && privateItem.wireBody == nil && privateItem.displayText == privateWords,
    "The older queue schema sees only an empty message while the new bubble retains the exact words")
  let legacyCacheFile = cache.root.appendingPathComponent(owner.storageKey + ".json")
  let legacyClient = try ServiceClient(baseURL: url, token: "synthetic-session")
  check(!(try String(contentsOf: legacyCacheFile, encoding: .utf8)).contains(privateWords), "The legacy-readable workspace contains no isolated draft words")
  try rewriteLegacyQueues(legacyCacheFile, client: legacyClient, checkpointEmptySend: true)
  let reopened = try await WorkspaceDisk(cache: cache).load(identity: owner)
  check(reopened?.pendingMessages == [privateItem], "The exact protected turn survives an older Swift queue rewrite and empty wire checkpoint")
  store.state = reopened
  let ordinary = "Synthetic ordinary follow-up"
  store.messageDraft = ordinary
  await store.sendMessage()
  check(store.pendingMessages.last?.text == ordinary && store.pendingMessages.last?.messageOnlyText == nil,
    "The next ordinary Send does not inherit the one-message choice")
  store.syncing = false
  await store.flush()
  check(store.unsentMessageDrafts == [privateItem] && store.pendingMessages.first?.text == ordinary
    && store.pendingMessages.first?.wireBody != nil,
    "A first definitive rejection retains the isolated recovery draft and advances the next queued send")
  await store.flush()
  check(store.pendingMessages.isEmpty && store.messages.filter { $0.text == ordinary }.count == 1,
    "Ordinary delivery completes without mixing the rejected isolated words")
  try rewriteLegacyQueues(legacyCacheFile, client: legacyClient, checkpointEmptySend: false)
  let recovered = try await WorkspaceDisk(cache: cache).load(identity: owner)
  check(recovered?.messageDrafts == [privateItem], "The isolated recovery draft survives the older schema's rewrite")
  store.state = recovered
  store.syncing = true
  check(await store.resendMessage(privateItem, text: privateWords), "Explicit recovery retains the original dedicated request")
  // Drive retries on a fresh store. The old store's automatic flush remains
  // held, so receipt fixtures do not depend on a Swift task scheduling race.
  let retryDisk = WorkspaceDisk(cache: cache)
  let retryStore = WorkspaceStore(cache: retryDisk, chatFiles: files)
  retryStore.serverAddress = url.absoluteString; retryStore.session = store.session
  retryStore.config = store.config; retryStore.processingPrivacy = store.processingPrivacy
  retryStore.state = try await retryDisk.load(identity: owner)
  await retryStore.flush()
  check(retryStore.pendingMessages.first?.messageOnlyDeliveryAttempted == true && retryStore.pendingMessages.first?.wireBody == nil,
    "A lost receipt freezes the dedicated attempt without writing the words to a legacy wire body")
  await retryStore.flush()
  check(retryStore.pendingMessages.first?.id == privateItem.id && retryStore.unsentMessageDrafts.isEmpty,
    "A 404 after an ambiguous send waits for the canonical receipt")
  await retryStore.flush()
  check(retryStore.pendingMessages.first?.id == privateItem.id && !retryStore.messages.contains(where: { $0.text == privateWords }),
    "A reply without the isolated-run discriminator cannot acknowledge the protected outbox item")
  await retryStore.flush()
  check(retryStore.pendingMessages.isEmpty && retryStore.messages.filter { $0.text == privateWords }.count == 1,
    "The dedicated retry reconciles the same admitted message")
  let finalCountsData = try await URLSession.shared.data(from: url.appendingPathComponent("qa-counts")).0
  let finalCounts = try JSONSerialization.jsonObject(with: finalCountsData) as! [String: Int]
  check(finalCounts["message_only_attempts"] == 5 && finalCounts["message_only_messages"] == 1
    && finalCounts["message_attempts"] == 6, "No dedicated attempt reaches the ordinary chat route")
  let sidecar = cache.root.appendingPathComponent("chat-drafts").appendingPathComponent(owner.storageKey).appendingPathComponent("message-only.json")
  check(!FileManager.default.fileExists(atPath: sidecar.path), "Acknowledging the protected queue entry removes its companion copy")
  print("\(checks) chat send checks, 0 failures")
 }
}
