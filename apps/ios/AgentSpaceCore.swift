import CryptoKit
import Foundation

struct AgentSpaceProfile: Codable, Equatable, Sendable {
 var name="Tormie"
 var tagline="A little space for what stays with you."
 var role=""
 var pose="idle"
}
struct AgentSpaceMemory: Codable, Equatable, Identifiable, Sendable {
 var id=UUID().uuidString.lowercased()
 var title=""
 var text=""
 var enabled=true
 var sources:[SourceReference]=[]
 var sourceAvailable:Bool?=nil
}
struct AgentSpaceSkill: Codable, Equatable, Identifiable, Sendable {
 var id=UUID().uuidString.lowercased()
 var name=""
 var instructions=""
 var enabled=false
}
struct AgentSpaceLink: Codable, Equatable, Identifiable, Sendable {
 var id=UUID().uuidString.lowercased()
 var label=""
 var url=""
 static func allowed(_ value:String)->Bool {
  guard let parts=URLComponents(string:value),parts.scheme?.lowercased()=="https",parts.host?.isEmpty==false,
    parts.user==nil,parts.password==nil,value.count<=2000 else{return false}
  let forbidden:Set<String>=["token","access_token","api_key","secret","password","authorization"]
  let fragmentItems=URLComponents(string:"https://fragment.invalid/?"+(parts.fragment ?? "").replacingOccurrences(of:"?",with:"&"))?.queryItems ?? []
  return !((parts.queryItems ?? [])+fragmentItems).contains{forbidden.contains($0.name.lowercased())}
 }
}
struct AgentSpaceDocument: Codable, Equatable, Sendable {
 var schemaVersion=1
 var version=0
 var updatedAt:String?=nil
 var profile=AgentSpaceProfile()
 var soul=""
 var prompt=""
 var memory:[AgentSpaceMemory]=[]
 var skills:[AgentSpaceSkill]=[]
 var links:[AgentSpaceLink]=[]
 static let empty=AgentSpaceDocument()
}
struct AgentSpaceRuntime: Decodable, Sendable {
 var configured:Bool
 var provider:String
 var model:String?
 var behaviorVersion:String
 var skillsMode:String
 var externalTools:Bool
 var scheduledTasks:Bool?
 var scheduleRules:Bool?=nil
 var agentTaskTriggers:Bool?=nil
 var location:String?=nil
 var editableFields:[String]?=nil
 var lastSeenAt:String?=nil
}
struct AgentSpacePendingUpdate: Decodable, Equatable, Sendable {
 var id:String
 var status:String
 var expectedVersion:Int
 var createdAt:String
 var updatedAt:String
 var error:String?=nil
 var awaitingAcknowledgement:Bool {status == "queued" || status == "applying"}
}
struct AgentSpaceResponse: Decodable, Sendable {
 var space:AgentSpaceDocument
 var runtime:AgentSpaceRuntime?
 var pendingUpdate:AgentSpacePendingUpdate?=nil
}
struct AgentSpaceCached: Codable, Sendable {
 var owner:WorkspaceIdentity
 var agentID:String?=nil
 var draft:AgentSpaceDocument
 var baseline:AgentSpaceDocument
}
protocol AgentSpacePersistence:Actor {
 func begin(owner:WorkspaceIdentity,agentID:String)async->UUID
 func load(owner:WorkspaceIdentity,agentID:String)async throws->AgentSpaceCached?
 func save(owner:WorkspaceIdentity,draft:AgentSpaceDocument,baseline:AgentSpaceDocument,revision:Int,agentID:String,session:UUID?)async throws
}
actor AgentSpaceDisk:AgentSpacePersistence {
 static let shared = AgentSpaceDisk()
 private var erased = Set<String>()
 func erase(owner: WorkspaceIdentity) throws {
  erased.insert(owner.storageKey)
  guard FileManager.default.fileExists(atPath: root.path) else { return }
  let prefix = owner.storageKey + "-"
  for file in try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
    where file.lastPathComponent.hasPrefix(prefix) && file.pathExtension == "json" {
   try FileManager.default.removeItem(at: file)
  }
 }
 private let root:URL
 private var revisions:[String:Int]=[:]
 private var sessions:[String:UUID]=[:]
 init(root:URL=FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("Tormie-Agent-Spaces")){self.root=root}
 private func cacheKey(_ owner:WorkspaceIdentity,_ agentID:String)->String {owner.storageKey+"-"+SHA256.hash(data:Data(agentID.utf8)).map{String(format:"%02x",$0)}.joined()}
 func begin(owner:WorkspaceIdentity,agentID:String="tormie")->UUID {let id=UUID();let key=cacheKey(owner,agentID);sessions[key]=id;revisions[key]=0;return id}
 func load(owner:WorkspaceIdentity,agentID:String="tormie")throws->AgentSpaceCached? {
  let path=root.appendingPathComponent(cacheKey(owner,agentID)).appendingPathExtension("json")
  guard FileManager.default.fileExists(atPath:path.path)else{return nil}
  let value=try JSONDecoder().decode(AgentSpaceCached.self,from:Data(contentsOf:path))
  guard value.owner==owner && (value.agentID ?? "tormie")==agentID else{throw WorkspaceError.invalidResponse}
  return value
 }
 func save(owner:WorkspaceIdentity,draft:AgentSpaceDocument,baseline:AgentSpaceDocument,revision:Int,agentID:String="tormie",session:UUID?=nil)throws {
  guard !erased.contains(owner.storageKey) else {throw WorkspaceError.storage}
  let key=cacheKey(owner,agentID)
  if let current=sessions[key],current != session {return}
  guard revision >= (revisions[key] ?? -1)else{return}
  try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
  let path=root.appendingPathComponent(key).appendingPathExtension("json")
  try JSONEncoder().encode(AgentSpaceCached(owner:owner,agentID:agentID,draft:draft,baseline:baseline)).write(to:path,options:.atomic)
  #if os(iOS)
  try FileManager.default.setAttributes([.protectionKey:FileProtectionType.completeUntilFirstUserAuthentication],ofItemAtPath:path.path)
  #endif
  revisions[key]=revision
 }
}
enum AgentSpaceWire {
 static func body(_ value:AgentSpaceDocument)throws->Data {
  let encoder=JSONEncoder();encoder.keyEncodingStrategy = .convertToSnakeCase;encoder.outputFormatting = [.sortedKeys]
  var object=try JSONSerialization.jsonObject(with:encoder.encode(value)) as! [String:Any]
  object["expected_version"]=value.version
  return try JSONSerialization.data(withJSONObject:object,options:[.sortedKeys])
 }
 static func key(_ body:Data)->String {"space:"+SHA256.hash(data:body).map{String(format:"%02x",$0)}.joined()}
}

struct AgentTaskDraft: Codable, Equatable, Identifiable, Sendable {
 var id=UUID().uuidString.lowercased()
 var title=""
 var prompt=""
 var agentID="tormie"
 var timezone=TimeZone.current.identifier
 var hour=9
 var minute=0
 var weekdays=[1,2,3,4,5,6,7]
 var enabled=false
 var expectedVersion=0
 var rrule:String?=nil
 var trigger:String?=nil
}
struct AgentTaskOccurrence: Decodable, Identifiable, Sendable {
 var slot:String
 var createdAt:String
 var run:ServiceRun
 var id:String {run.id ?? slot}
}
struct AgentSpaceTask: Decodable, Identifiable, Sendable {
 var id:String
 var title:String
 var prompt:String
 var timezone:String
 var hour:Int?
 var minute:Int?
 var weekdays:[Int]?
 var rrule:String?=nil
 var ended:Bool?=nil
 var pendingReview:Bool?=nil
 var scheduledAt:String?=nil
 var trigger:String?=nil
 var enabled:Bool
 var version:Int
 var agentID:String?
 var nextRunAt:String?
 var lastRun:AgentTaskOccurrence?
 enum CodingKeys:String,CodingKey {case id,title,prompt,timezone,hour,minute,weekdays,enabled,version,nextRunAt,lastRun,rrule,ended,pendingReview,scheduledAt,trigger;case agentID="agentId"}
 var draft:AgentTaskDraft {AgentTaskDraft(id:id,title:title,prompt:prompt,agentID:agentID ?? "tormie",timezone:timezone,hour:hour ?? 9,minute:minute ?? 0,weekdays:weekdays ?? [],enabled:enabled,expectedVersion:version,rrule:rrule,trigger:trigger)}
}
struct AgentTasksResponse:Decodable,Sendable {
 var tasks:[AgentSpaceTask]
 var schedules:[AgentSpaceTask]?=nil
 var paused:Bool?=nil
 var all:[AgentSpaceTask] {tasks + (schedules ?? [])}
}
struct AgentTaskResponse:Decodable,Sendable {var task:AgentSpaceTask}
struct AgentTaskHistory:Decodable,Sendable {var history:[AgentTaskOccurrence]}

extension ServiceClient {
 private func agentRoute(_ agentID:String,_ suffix:String)->String {"agents/"+agentID+"/"+suffix}
 func agents()async throws->[AgentIdentity] {
  let response:AgentListResponse=try await request("agents")
  return response.agents
 }
 func createAgent(name:String,id:String)async throws->AgentIdentity {
  let body=try JSONSerialization.data(withJSONObject:["name":name,"id":id],options:[.sortedKeys])
  let result:AgentIdentityResponse=try await request("agents",method:"POST",body:body,idempotency:AgentSpaceWire.key(body));return result.agent
 }
 func agentSpace(agentID:String="tormie")async throws->AgentSpaceResponse {try await request(agentRoute(agentID,"space"))}
 func agentSpaceVersion(_ version:Int,agentID:String="tormie")async throws->AgentSpaceResponse {try await request(agentRoute(agentID,"space/versions/"+String(version)))}
 func saveAgentSpace(_ value:AgentSpaceDocument,agentID:String="tormie")async throws->AgentSpaceResponse {
  let body=try AgentSpaceWire.body(value)
  return try await request(agentRoute(agentID,"space"),method:"PUT",body:body,idempotency:AgentSpaceWire.key(body))
 }
 func agentTaskList(agentID:String="tormie")async throws->AgentTasksResponse {try await request(agentRoute(agentID,"tasks"))}
 func agentTasks(agentID:String="tormie")async throws->[AgentSpaceTask] {try await agentTaskList(agentID:agentID).all}
 func removeAgentTask(_ id:String,agentID:String)async throws {
  struct Receipt:Decodable {let ok:Bool}
  let _:Receipt=try await request(agentRoute(agentID,"tasks/"+id),method:"DELETE",idempotency:"delete-task-"+id)
 }
 func saveAgentTask(_ value:AgentTaskDraft)async throws->AgentSpaceTask {
  let encoder=JSONEncoder();encoder.keyEncodingStrategy = .convertToSnakeCase;encoder.outputFormatting = [.sortedKeys]
  let body=try encoder.encode(value)
  let response:AgentTaskResponse=try await request(agentRoute(value.agentID,value.expectedVersion==0 ? "tasks" : "tasks/"+value.id),
    method:value.expectedVersion==0 ? "POST":"PUT",body:body,idempotency:AgentSpaceWire.key(body))
  return response.task
 }
 func agentTaskHistory(_ id:String,agentID:String="tormie")async throws->[AgentTaskOccurrence] {let response:AgentTaskHistory=try await request(agentRoute(agentID,"tasks/"+id+"/runs"));return response.history}
 func runAgentTask(_ id:String,key:String,agentID:String="tormie",expectedVersion:Int?=nil)async throws->ServiceRun {
  let data=try JSONEncoder().encode(expectedVersion.map{["expected_version":$0]} ?? [:])
  let response:RunResponse=try await request(agentRoute(agentID,"tasks/"+id+"/run"),method:"POST",body:data,idempotency:key)
  return response.run
 }
 func cancelAgentTaskRun(_ id:String)async throws {let _:RunResponse=try await request("runs/"+id+"/cancel",method:"POST",body:Data("{}".utf8))}
}

struct AgentNoteScope:Codable,Equatable,Sendable {
 struct Reference:Codable,Equatable,Sendable {
  var recordID:String
  var version:Int
  enum CodingKeys:String,CodingKey{case recordID="recordId",version}
 }
 var kind:String
 var refs:[Reference]?
}
struct AgentNoteGrant:Codable,Equatable,Sendable {
 var enabled:Bool
 var tools:[String]
 var scope:AgentNoteScope
 var allowCollectionSave:Bool
 var generation:Int
}
struct AgentNoteTool:Decodable,Identifiable,Sendable {
 var name:String
 var description:String
 var id:String{name}
 var title:String {
  switch name {
  case "tormie_notes_list":"List notes"
  case "tormie_notes_search":"Search notes"
  case "tormie_notes_read":"Read exact versions"
  case "tormie_notes_on_date":"Read by date"
  case "tormie_notes_terms":"Find literal terms"
  case "tormie_notes_related":"Find related notes"
  case "tormie_groups_preview":"Preview groups"
  case "tormie_context_build":"Prepare sources"
  case "tormie_collection_save":"Save reviewed collections"
  case "tormie_eval":"Calculate with notes"
  default:"Note tool"
  }
 }
}
extension AgentNoteTool {
 func localizedTitle(_ language:InterfaceLanguage)->String {
  switch name {
  case "tormie_notes_list":return language.text(.iosNoteToolList)
  case "tormie_notes_search":return language.text(.iosNoteToolSearch)
  case "tormie_notes_read":return language.text(.iosNoteToolRead)
  case "tormie_notes_on_date":return language.text(.iosNoteToolOnDate)
  case "tormie_notes_terms":return language.text(.iosNoteToolTerms)
  case "tormie_notes_related":return language.text(.iosNoteToolRelated)
  case "tormie_groups_preview":return language.text(.iosNoteToolGroupsPreview)
  case "tormie_context_build":return language.text(.iosNoteToolContextBuild)
  case "tormie_collection_save":return language.text(.iosNoteToolCollectionSave)
  case "tormie_eval":return language.text(.iosNoteToolEval)
  default:return language.text(.iosNoteToolDefault)
  }
 }
}
struct AgentNoteAccess:Decodable,Sendable {var grant:AgentNoteGrant;var tools:[AgentNoteTool]?}
extension ServiceClient {
 func agentNoteAccess(agentID:String)async throws->AgentNoteAccess {
  guard agentID == "tormie" || UUID(uuidString:agentID) != nil else{throw WorkspaceError.invalidResponse}
  return try await request("agents/"+agentID+"/card-tools")
 }
 func saveAgentNoteAccess(_ grant:AgentNoteGrant,agentID:String,key:String)async throws->AgentNoteGrant {
  guard agentID == "tormie" || UUID(uuidString:agentID) != nil else{throw WorkspaceError.invalidResponse}
  let encoder=JSONEncoder();encoder.keyEncodingStrategy = .convertToSnakeCase
  var object=try JSONSerialization.jsonObject(with:encoder.encode(grant)) as! [String:Any]
  object["expected_generation"]=object.removeValue(forKey:"generation")
  let body=try JSONSerialization.data(withJSONObject:object,options:[.sortedKeys])
  let result:AgentNoteAccess=try await request("agents/"+agentID+"/card-tools",method:"PATCH",body:body,idempotency:key+":"+AgentSpaceWire.key(body))
  return result.grant
 }
}

// Keep an unfamiliar recurrence intact when editing the prompt or start date.
enum TaskRule {
 static let once="RRULE:FREQ=DAILY;COUNT=1"
 static let choices=[once,"RRULE:FREQ=HOURLY","RRULE:FREQ=DAILY","RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR","RRULE:FREQ=WEEKLY","RRULE:FREQ=MONTHLY"]
 static func suffix(_ rule:String)->String {String(rule.split(whereSeparator:\.isNewline).dropFirst().first ?? "")}
 static func cadence(_ rule:String)->String {
  let raw=rule.hasPrefix("RRULE:") ? rule:suffix(rule)
  if let index=choices.firstIndex(of:raw){return ["Once","Hourly","Daily","Weekdays","Weekly","Monthly"][index]}
  let fields=raw.dropFirst(6).split(separator:";").map{$0.split(separator:"=")}
  if fields.contains(where:{$0==["COUNT","1"]}){return "Once"}
  if fields.count==2,let freq=fields.first(where:{$0.first=="FREQ"})?.last,
    let unit=["MINUTELY":"minutes","HOURLY":"hours","DAILY":"days","WEEKLY":"weeks","MONTHLY":"months"][String(freq)],
    let count=fields.first(where:{$0.first=="INTERVAL"})?.last {return "Every \(count) \(unit)"}
  return "Custom schedule"
 }
 static func formatter(_ zone:String)->DateFormatter {
  let f=DateFormatter()
  f.locale=Locale(identifier:"en_US_POSIX")
  f.calendar=Calendar(identifier:.gregorian)
  f.timeZone=TimeZone(identifier:zone) ?? .current
  f.dateFormat="yyyyMMdd'T'HHmmss"
  return f
 }
 static func start(_ rule:String,zone:String)->Date? {
  guard let wall=rule.split(whereSeparator:\.isNewline).first?.split(separator:":").last else{return nil}
  return formatter(zone).date(from:String(wall.prefix(15)))
 }
 static func make(_ date:Date,zone:String,repeatRule:String=once)->String {
  let wall=formatter(zone).string(from:date)
  let start=zone=="UTC" || zone=="GMT" ? "DTSTART:"+wall+"Z":"DTSTART;TZID="+zone+":"+wall
  return start+"\n"+repeatRule
 }
}
extension AgentSpaceTask {
 var statusLabel:String {ended==true ? "Ended":pendingReview==true ? "Needs review":enabled ? "Enabled":"Paused"}
 var card:ChatScheduleCard? {
  guard let rrule else{return nil}
  return ChatScheduleCard(id:id,title:title,timezone:timezone,rrule:rrule,version:version,
    state:ended==true ? "ended":enabled ? "active":pendingReview==true ? "draft":"paused",scheduledAt:nextRunAt ?? scheduledAt)
 }
}
