import CryptoKit
import Foundation
import Observation

enum OnboardingStatus: String, Codable, Sendable { case active, completed, skipped }
enum OnboardingStep: String, Codable, Sendable { case welcome, record, connections, finish }
struct ProactivePreference: Codable, Equatable, Sendable {
 var enabled:Bool
 var start:String
 var end:String
 var timezone:String
 var cards:Bool
 var configured:Bool
}
struct OnboardingProgress: Codable, Equatable, Sendable {
 var version:Int
 var status:OnboardingStatus
 var step:OnboardingStep
 var firstRecordID:String?
 var updatedAt:String?
 var proactive:ProactivePreference?=nil
 enum CodingKeys:String,CodingKey {case version,status,step,updatedAt,proactive;case firstRecordID="firstRecordId"}
}
struct OnboardingUpdate:Encodable,Sendable {
 var expectedVersion:Int
 var step:OnboardingStep?=nil
 var status:OnboardingStatus?=nil
 var firstRecordID:String?=nil
 var restart:Bool?=nil
 var proactive:ProactivePreference?=nil
 enum CodingKeys:String,CodingKey {case expectedVersion="expected_version",step,status,restart,proactive;case firstRecordID="first_record_id"}
}

struct FirstRecordSuggestion: Equatable {
 enum Action: Equatable {
  case questions, decision, keyPoint

  var title: String {
   switch self {
   case .questions: "Draft questions"
   case .decision: "Outline the decision"
   case .keyPoint: "Find the main point"
   }
  }

  var offer: String {
   switch self {
   case .questions: "Want three questions to bring to this conversation?"
   case .decision: "Want to pull out what you’re deciding and what would help you choose?"
   case .keyPoint: "Want me to pull the main point out of what you just wrote?"
   }
  }

  var request: String {
   switch self {
   case .questions: "Draft three short questions I can bring to the conversation mentioned in my note."
   case .decision: "Outline the decision in my note and give me one question that would help me choose."
   case .keyPoint: "Pull the main point out of my note in one sentence."
   }
  }
 }

 let source: SourceReference
 let action: Action
 let requestID: UUID
 var actionTitle: String { action.title }
 var request: String { action.request + " Use only the attached original, cite it, and leave uncertain details open." }

 init?(record: ServiceRecord, firstRecordID: String) {
  guard record.id == firstRecordID, record.version == 1, !record.bodyIsDerivedTranscript,
    record.text.utf8.count <= 16_000 else { return nil }
  let text = record.text.trimmingCharacters(in: .whitespacesAndNewlines)
  guard text.count >= 12, text.contains(where: \.isLetter) else { return nil }
  source = record.reference
  let describesPastWork = text.range(of: #"\b(already|yesterday|last week|cancelled|canceled|finished|decided)\b"#,
    options: [.regularExpression, .caseInsensitive]) != nil
  if describesPastWork {
   action = .keyPoint
  } else if text.range(of: #"\b(decide|decision|choosing|choose between|not sure whether)\b"#, options: [.regularExpression, .caseInsensitive]) != nil {
   action = .decision
  } else if text.range(of: #"\b(meet|meeting|talk with|talk to|design review|call with)\b"#, options: [.regularExpression, .caseInsensitive]) != nil {
   action = .questions
  } else {
   action = .keyPoint
  }
  // Make a second tap, including after relaunch, the same message admission.
  var bytes = Array(SHA256.hash(data: Data("first-record-suggestion:\(record.id)".utf8)).prefix(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x80
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  requestID = UUID(uuid: (bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
    bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]))
 }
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
 private(set) var reopened=false
 private(set) var hasProactiveUpdate=false
 private var pendingFirstRecordID:String?
 var error:String?
 private var owner:WorkspaceIdentity?
 @ObservationIgnored private var service:(any OnboardingService)?
 @ObservationIgnored private var generation=UUID()
 var isActive:Bool {progress?.status == .active}
 var awaitingFirstOriginal:Bool {isActive && progress?.firstRecordID == nil}
 func bind(owner:WorkspaceIdentity?,service:(any OnboardingService)?) {
  generation=UUID();self.owner=owner;self.service=service
  latestUpdate=nil;hasProactiveUpdate=false;progress=nil;page=nil;error=nil;pendingFirstRecordID=nil;busy=false;reopened=false;loading=owner != nil
 }
 func choosePage(_ page:Int) {
  self.page=page==1 ? 1:0
  if page==1 {hasProactiveUpdate=false}
 }
 private var latestUpdate:String?
 func receivedUpdate(_ timestamp:String) {
  guard let mode=progress?.proactive,mode.enabled,!timestamp.isEmpty else{return}
  if let latestUpdate, timestamp <= latestUpdate {return}
  latestUpdate=timestamp
  if page==0 {hasProactiveUpdate=true}
 }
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
 func setProactive(_ value:ProactivePreference) async {
  guard let progress,progress.proactive != nil else{return}
  var mode=value
  if !mode.configured {mode.timezone=TimeZone.current.identifier}
  if await update(OnboardingUpdate(expectedVersion:progress.version,proactive:mode)),!mode.enabled {hasProactiveUpdate=false}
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
  if await update(OnboardingUpdate(expectedVersion:progress.version,restart:true)){reopened=true;choosePage(1);return true}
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
