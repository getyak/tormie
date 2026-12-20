import CoreGraphics
import CryptoKit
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
  func check(_ b: Bool, _ s: String) {
    checks += 1
    if !b { print("FAIL " + s); exit(1) }
    if s.hasPrefix("CHAT-") { print("PASS " + s) }
  }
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
  check(store.chatMedia.first?.id==media.id && store.messageDraft.hasPrefix("New words"),"CHAT-01 Typing during saving preserves the newer draft and its original")
  store.syncing=false
  await store.flush()
  check(store.pendingMessages.count==1 && store.pendingMessages[0].attachments?.first?.recordBody != nil,"Lost original acknowledgement retains frozen record request")
  await store.flush()
  check(store.pendingMessages.count==1 && store.pendingMessages[0].wireBody != nil,"Lost message acknowledgement retains frozen final request")
  await store.flush()
  check(store.pendingMessages.isEmpty && store.messages.count==1,"CHAT-02 Retry acknowledges the same message without duplicating it")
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
  check(wire["context_timezone"] as? String == TimeZone.current.identifier,
    "The frozen request carries the sender's calendar timezone")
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
  check(reopened?.pendingMessages == [privateItem], "CHAT-03 The exact protected turn survives an older Swift queue rewrite and empty wire checkpoint")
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
    && finalCounts["message_attempts"] == 6, "CHAT-04 No dedicated attempt reaches the ordinary chat route")
  let sidecar = cache.root.appendingPathComponent("chat-drafts").appendingPathComponent(owner.storageKey).appendingPathComponent("message-only.json")
  check(!FileManager.default.fileExists(atPath: sidecar.path), "Acknowledging the protected queue entry removes its companion copy")
  try await testScopedDraftHandoff(root: root.appendingPathComponent("scoped-handoff"), url: url,
    user: user, owner: owner, privacy: store.processingPrivacy, check: check)
  try await testNoteEdit(root: root.appendingPathComponent("note-edit"), url: url, user: user, owner: owner,
    conversationID: conversationID, privacy: store.processingPrivacy, check: check)
  print("\(checks) chat send checks, 0 failures")
 }

 private static func testNoteEdit(root: URL, url: URL, user: ServiceUser, owner: WorkspaceIdentity,
   conversationID: String, privacy: ProcessingPrivacy?, check: (Bool, String) -> Void) async throws {
  let disk = WorkspaceDisk(cache: WorkspaceCache(root: root))
  let files = ChatMediaStore(root: disk.chatDraftRoot)
  let editStore = WorkspaceStore(cache: disk, chatFiles: files)
  editStore.serverAddress = url.absoluteString
  editStore.session = ServiceSession(user: user, accessToken: "synthetic-session")
  editStore.processingPrivacy = privacy
  editStore.config = ServiceConfig(auth: .init(mode: "server", providers: [:]), capabilities: .init(
    ai: true, voice: false, sync: true, sharedAgentConversation: true, continuousChat: true,
    noteResearch: true, noteCreateReview: true, noteEditProposals: true))
  editStore.state = CachedWorkspace(identity: owner, primaryConversationID: conversationID, sharedConversationID: conversationID)
  let editID = "55555555-5555-4555-8555-555555555555"
  let editSource = SourceReference(recordID: editID, version: 2, quote: "Synthetic original\n",
    purpose: "reference", coordinate: "original_text")
  let editEpoch = editStore.connectionOwnerEpoch!
  do {
   try editStore.draftNoteEdit(from: editSource, epoch: UUID())
   check(false, "A retired source must never seed an update")
  } catch WorkspaceError.notAuthenticated {
   check(editStore.noteEditTarget == nil, "A retired source leaves the composer untouched")
  }
  editStore.messageDraft = "Unrelated unsent words"
  do {
   try editStore.draftNoteEdit(from: editSource, epoch: editEpoch)
   check(false, "An update cannot replace an occupied draft")
  } catch {
   check(editStore.messageDraft == "Unrelated unsent words" && editStore.noteEditTarget == nil,
     "The existing draft stays in the composer")
  }
  editStore.messageDraft = ""
  try editStore.draftNoteEdit(from: editSource, epoch: editEpoch)
  editStore.messageDraft = "  Add the confirmed detail.\n"
  await editStore.prepareChatDraft()
  let restored = try await files.load(owner: owner, agentID: "conversation:" + conversationID)
  check(restored?.noteEditTarget?.recordID == editID && restored?.reference == editSource,
    "The explicit update target and original survive reopening")
  editStore.syncing = true
  await editStore.sendMessage()
  let edit = editStore.pendingMessages.first
  check(edit?.text == "  Add the confirmed detail.\n" && edit?.noteEditTarget?.version == 2
    && edit?.noteResearch == true && edit?.requestAI == true && edit?.sources == [editSource]
    && edit?.conversationID == conversationID && edit?.agentID == "tormie",
    "The update admission freezes exact typed words, source, version and Main routing")
  check(editStore.noteEditTarget == nil, "Later chat turns do not inherit update mode")
  editStore.syncing = false
  await editStore.flush()
  let stale = editStore.unsentMessageDrafts.first { $0.id == edit?.id }!
  check(editStore.pendingMessages.isEmpty && stale.noteEditTargetChanged == true
    && stale.sources == [editSource] && stale.text == edit?.text,
    "A stale admission releases the lane and preserves the request and original in recovery")
  check(editStore.messageRecoveryDisabledReason(stale, text: stale.text) != nil,
    "A stale update cannot be resent without reviewing the current version")
  let current = try await editStore.reviewNoteEditRecovery(stale, epoch: editEpoch)
  check(current.version == 3 && current.quote == "Synthetic current wording\n",
    "Recovery reads the full current original through the authenticated service")
  try await editStore.useNoteEditRecoverySource(current, for: stale, epoch: editEpoch)
  let recoveredEdit = editStore.unsentMessageDrafts.first { $0.id == stale.id }!
  check(recoveredEdit.noteEditTarget?.version == 3 && recoveredEdit.sources == [current]
    && recoveredEdit.text == stale.text && recoveredEdit.noteEditTargetChanged != true,
    "Confirming the reviewed source updates only the target and exact reference")
  editStore.syncing = true
  check(await editStore.resendMessage(recoveredEdit, text: recoveredEdit.text), "The refreshed update can be sent explicitly")
  editStore.syncing = false
  await editStore.flush()
  check(editStore.pendingMessages.isEmpty && editStore.messages.contains { $0.id == stale.id.uuidString.lowercased() },
    "Only the current exact source reaches the successful send route")

 }

 private static func testScopedDraftHandoff(root: URL, url: URL, user: ServiceUser, owner: WorkspaceIdentity,
   privacy: ProcessingPrivacy?, check: (Bool, String) -> Void) async throws {
  func waitFor(_ condition: () -> Bool) async -> Bool {
   for _ in 0..<300 {
    if condition() { return true }
    try? await Task.sleep(for: .milliseconds(10))
   }
   return false
  }
  let conversationID = UUID().uuidString.lowercased()
  let draftID = "conversation:" + conversationID
  let cache = WorkspaceCache(root: root)
  let disk = WorkspaceDisk(cache: cache)
  let files = ChatMediaStore(root: disk.chatDraftRoot)
  let store = WorkspaceStore(cache: disk, chatFiles: files)
  store.serverAddress = url.absoluteString
  store.session = ServiceSession(user: user, accessToken: "synthetic-session")
  store.processingPrivacy = privacy
  store.config = ServiceConfig(auth: .init(mode: "server", providers: [:]),
    capabilities: .init(ai: true, voice: false, sync: true, sharedAgentConversation: true, continuousChat: true, messageOnlyChat: true))
  let initial = CachedWorkspace(identity: owner, primaryConversationID: conversationID, sharedConversationID: conversationID)
  try cache.save(initial)
  let interruptedWords = "Synthetic scoped words before queue promotion"
  let oldDraft = ChatDraftSnapshot(owner: owner, text: interruptedWords, agentID: draftID)
  try await files.save(oldDraft, revision: 0)
  try await files.save(ChatDraftSnapshot(owner: owner, text: interruptedWords, agentID: "tormie"), revision: 0)
  var staged = initial
  staged.messageDrafts = [QueuedMessage(text: "", sources: [], requestAI: true, createdAt: "2026-12-03T00:00:00Z",
    agentID: "tormie", conversationID: conversationID, messageOnlyText: interruptedWords,
    messageOnlyComposerDigest: Data(SHA256.hash(data: Data(interruptedWords.utf8))), messageOnlyPreparingAdmission: true)]
  let workspaceURL = root.appendingPathComponent(owner.storageKey + ".json")
  let beforeInterruption = root.appendingPathComponent("workspace-before-interruption.json")
  try FileManager.default.moveItem(at: workspaceURL, to: beforeInterruption)
  try FileManager.default.createDirectory(at: workspaceURL, withIntermediateDirectories: false)
  do {
    try cache.save(staged)
    check(false, "The simulated crash prevents the workspace placeholder write")
  } catch { /* The protected companion remains after the workspace write fails. */ }
  try FileManager.default.removeItem(at: workspaceURL)
  try FileManager.default.moveItem(at: beforeInterruption, to: workspaceURL)
  store.state = try await disk.load(identity: owner)
  check(store.pendingMessages.isEmpty && store.unsentMessageDrafts.first?.displayText == interruptedWords,
    "Interruption before a blank queue marker yields recovery with zero automatic sends")
  await store.restoreChatDraft(replacingPlaceholder: true)
  let scrubbed = try await files.load(owner: owner, agentID: draftID)
  let fallback = try await files.load(owner: owner, agentID: "tormie")
  check(store.messageDraft.isEmpty && scrubbed?.text.isEmpty == true && fallback?.text.isEmpty == true,
    "Recovery suppresses exact protected text and retires Main plus its legacy Tormie fallback")

  let selected = "Synthetic scoped send cafe\u{301}"
  let newer = "Synthetic scoped send café"
  store.messageDraft = selected
  store.syncing = true
  let ready = AsyncStream<Void>.makeStream(), release = DispatchSemaphore(value: 0)
  let hold = Task.detached { await disk.blockChatSave(ready: ready.continuation, release: release) }
  var iterator = ready.stream.makeAsyncIterator(); _ = await iterator.next()
  let sending = Task { await store.sendMessage(undoWindow: 120, messageOnly: true) }
  check(await waitFor { store.unsentMessageDrafts.contains { $0.displayText.utf8.elementsEqual(selected.utf8) } },
    "The protected draft reaches the blocked persistence checkpoint")
  check(store.pendingMessages.isEmpty, "The scoped request is still editable-only while preparing durable admission")
  store.messageDraft = newer
  store.scheduleChatDraftSave()
  release.signal(); await hold.value; await sending.value
  let newerSaved = try await files.load(owner: owner, agentID: draftID)?.text
  let sent = store.pendingMessages.first!
  check(newerSaved?.utf8.elementsEqual(newer.utf8) == true && store.messageDraft.utf8.elementsEqual(newer.utf8),
    "Byte-distinct edits survive the writer fence and are saved before restricted admission")
  let undo = await store.undoMessage(sent.id)
  check(undo?.displayText.utf8.elementsEqual(selected.utf8) == true && store.pendingMessages.isEmpty,
    "Undo retains the selected original in Recovery rather than the ordinary composer")

  let outgoing = "Synthetic protected account switch"
  store.messageDraft = outgoing
  let oldGeneration = store.writingSessionID
  let nextUser = ServiceUser(id: UUID(), email: "second-synthetic@example.test")
  let nextOwner = try WorkspaceIdentity(baseURL: url, userID: nextUser.id)
  try await files.save(ChatDraftSnapshot(owner: nextOwner, text: "Synthetic other owner's untouched draft", agentID: "tormie"), revision: 0)
  let stageReady = AsyncStream<Void>.makeStream(), stageRelease = DispatchSemaphore(value: 0)
  let stageHold = Task.detached { await disk.blockChatSave(ready: stageReady.continuation, release: stageRelease) }
  var stageIterator = stageReady.stream.makeAsyncIterator(); _ = await stageIterator.next()
  let outgoingSend = Task { await store.sendMessage(messageOnly: true) }
  check(await waitFor { store.unsentMessageDrafts.contains { $0.displayText == outgoing } },
    "The outgoing account has a protected draft to checkpoint")
  let activation = Task { try await store.activate(ServiceSession(user: nextUser, accessToken: "second-synthetic")) }
  check(await waitFor { store.writingSessionID != oldGeneration }, "Account switching retires the old activation before disk resumes")
  stageRelease.signal(); await stageHold.value; await outgoingSend.value; try await activation.value
  let oldState = try await disk.load(identity: owner)
  check(oldState?.pendingMessages.isEmpty == true && oldState?.messageDrafts?.contains { $0.displayText == outgoing } == true
    && store.identity == nextOwner && store.messageDraft == "Synthetic other owner's untouched draft",
    "CHAT-05 A retired account cannot promote an interrupted send or change the incoming account's composer")
  store.pause()
 }
}
