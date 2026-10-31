import CoreGraphics
import Foundation
import ImageIO

extension WorkspaceDisk {
 func blockChatSave(ready: AsyncStream<Void>.Continuation, release: DispatchSemaphore) {
  ready.yield(); release.wait()
 }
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
  let disk=WorkspaceDisk(cache:WorkspaceCache(root:root.appendingPathComponent("cache")))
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
  print("\(checks) chat send checks, 0 failures")
 }
}
