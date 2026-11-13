import CryptoKit
import Foundation
import Observation

enum OnboardingStatus: String, Codable, Sendable { case active, completed, skipped }
enum OnboardingStep: String, Codable, Sendable { case welcome, record, connections, finish }
struct OnboardingProgress: Codable, Equatable, Sendable {
 var version:Int
 var status:OnboardingStatus
 var step:OnboardingStep
 var firstRecordID:String?
 var updatedAt:String?
 enum CodingKeys:String,CodingKey {case version,status,step,updatedAt;case firstRecordID="firstRecordId"}
}
struct OnboardingUpdate:Encodable,Sendable {
 var expectedVersion:Int
 var step:OnboardingStep?=nil
 var status:OnboardingStatus?=nil
 var firstRecordID:String?=nil
 var restart:Bool?=nil
 enum CodingKeys:String,CodingKey {case expectedVersion="expected_version",step,status,restart;case firstRecordID="first_record_id"}
}
protocol OnboardingService:Sendable {
 func onboardingProgress()async throws->OnboardingProgress
 func saveOnboarding(_ update:OnboardingUpdate)async throws->OnboardingProgress
}
private struct OnboardingResponse:Decodable,Sendable {var onboarding:OnboardingProgress}
extension ServiceClient:OnboardingService {
 func onboardingProgress()async throws->OnboardingProgress {let result:OnboardingResponse=try await request("onboarding");return result.onboarding}
 func saveOnboarding(_ update:OnboardingUpdate)async throws->OnboardingProgress {
  let encoder=JSONEncoder();encoder.outputFormatting = [.sortedKeys]
  let body=try encoder.encode(update)
  let key="onboarding-"+SHA256.hash(data:body).map{String(format:"%02x",$0)}.joined()
  let result:OnboardingResponse=try await request("onboarding",method:"PUT",body:body,idempotency:key)
  return result.onboarding
 }
}

/// Service progress and live navigation have separate lifetimes. Refreshing progress
/// must never replace an already mounted page or another account's state.
@MainActor @Observable final class ConversationOnboardingModel {
 private(set) var progress:OnboardingProgress?
 private(set) var page:Int?
 private(set) var loading=false
 private(set) var busy=false
 private var pendingFirstRecordID:String?
 var error:String?
 private var owner:WorkspaceIdentity?
 @ObservationIgnored private var service:(any OnboardingService)?
 @ObservationIgnored private var generation=UUID()
 var isActive:Bool {progress?.status == .active}
 func bind(owner:WorkspaceIdentity?,service:(any OnboardingService)?) {
  generation=UUID();self.owner=owner;self.service=service
  progress=nil;page=nil;error=nil;pendingFirstRecordID=nil;busy=false;loading=owner != nil
 }
 func choosePage(_ page:Int) {self.page=page==1 ? 1:0}
 func allowOfflineEntry(){if page==nil{page=0};loading=false}
 func resolveDefaultEntry(){if page==nil,let progress{page=progress.status == .active ? 1:0}}
 func load(available:Bool,resolveEntry:Bool=true)async {
  guard owner != nil,let service else{return}
  guard available else{if resolveEntry{allowOfflineEntry()};loading=false;return}
  let stamp=generation;loading=true
  defer{if generation==stamp{loading=false}}
  do {
   let next=try await service.onboardingProgress()
   guard stamp==generation,!Task.isCancelled else{return}
   if let current=progress,current.version>next.version{return}
   progress=next;error=nil
   if resolveEntry{resolveDefaultEntry()}
  }catch{if stamp==generation{self.error="The guide couldn’t be reached. Try again to continue."}}
 }
 @discardableResult func advance(_ step:OnboardingStep)async->Bool {
  guard let progress,progress.status == .active else{return false}
  return await update(OnboardingUpdate(expectedVersion:progress.version,step:step))
 }
 @discardableResult func recordSaved(_ id:String)async->Bool {
  guard let progress,progress.status == .active,progress.firstRecordID==nil,UUID(uuidString:id) != nil else{return false}
  pendingFirstRecordID=id
  let saved=await update(OnboardingUpdate(expectedVersion:progress.version,step:.connections,firstRecordID:id))
  if saved{pendingFirstRecordID=nil}
  return saved
 }
 func retry()async {
  if let id=pendingFirstRecordID,progress?.firstRecordID==nil{_=await recordSaved(id)}else{await load(available:true)}
 }
 func finish(skipped:Bool)async->Bool {
  guard let progress,progress.status == .active,skipped || progress.firstRecordID != nil else{return false}
  return await update(OnboardingUpdate(expectedVersion:progress.version,step:.finish,status:skipped ? .skipped:.completed))
 }
 func restart()async->Bool {
  guard let progress else{return false}
  if await update(OnboardingUpdate(expectedVersion:progress.version,restart:true)){choosePage(1);return true}
  return false
 }
 private func update(_ value:OnboardingUpdate)async->Bool {
  guard !busy,owner != nil,let service else{return false}
  let stamp=generation;busy=true;error=nil
  defer{if generation==stamp{busy=false}}
  do {
   let next=try await service.saveOnboarding(value)
   guard stamp==generation,!Task.isCancelled else{return false}
   guard progress.map({$0.version<=next.version}) ?? true else{return false}
   progress=next;return true
  }catch {
   guard stamp==generation else{return false}
   self.error="The guide wasn’t updated. Your saved originals are safe. Try again."
   // A conflict is recoverable without moving the live page.
   if let latest=try? await service.onboardingProgress(),stamp==generation,(progress.map({$0.version<=latest.version}) ?? true){progress=latest}
   return false
  }
 }
}

struct ConversationEntryIntent:Equatable,Sendable {
 let conversationID:String
 let messageID:String?
 init?(url:URL) {
  guard url.scheme=="tormie",url.host=="conversation",url.path.isEmpty || url.path=="/",url.user==nil,url.password==nil,url.port==nil,url.fragment==nil,
   let parts=URLComponents(url:url,resolvingAgainstBaseURL:false) else{return nil}
  let items=parts.queryItems ?? []
  guard items.allSatisfy({["conversation_id","message_id"].contains($0.name)}),Set(items.map(\.name)).count==items.count,
   let raw=items.first(where:{$0.name=="conversation_id"})?.value,let id=UUID(uuidString:raw) else{return nil}
  conversationID=id.uuidString.lowercased()
  if let raw=items.first(where:{$0.name=="message_id"})?.value {guard let id=UUID(uuidString:raw) else{return nil};messageID=id.uuidString.lowercased()}else{messageID=nil}
 }
}
