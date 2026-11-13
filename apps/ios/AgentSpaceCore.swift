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
 var hour:Int
 var minute:Int
 var weekdays:[Int]
 var enabled:Bool
 var version:Int
 var agentID:String?
 var nextRunAt:String?
 var lastRun:AgentTaskOccurrence?
 enum CodingKeys:String,CodingKey {case id,title,prompt,timezone,hour,minute,weekdays,enabled,version,nextRunAt,lastRun;case agentID="agentId"}
 var draft:AgentTaskDraft {AgentTaskDraft(id:id,title:title,prompt:prompt,agentID:agentID ?? "tormie",timezone:timezone,hour:hour,minute:minute,weekdays:weekdays,enabled:enabled,expectedVersion:version)}
}
struct AgentTasksResponse:Decodable,Sendable {var tasks:[AgentSpaceTask]}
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
 func agentTasks(agentID:String="tormie")async throws->[AgentSpaceTask] {let value:AgentTasksResponse=try await request(agentRoute(agentID,"tasks"));return value.tasks}
 func saveAgentTask(_ value:AgentTaskDraft)async throws->AgentSpaceTask {
  let encoder=JSONEncoder();encoder.keyEncodingStrategy = .convertToSnakeCase;encoder.outputFormatting = [.sortedKeys]
  let body=try encoder.encode(value)
  let response:AgentTaskResponse=try await request(agentRoute(value.agentID,value.expectedVersion==0 ? "tasks" : "tasks/"+value.id),
    method:value.expectedVersion==0 ? "POST":"PUT",body:body,idempotency:AgentSpaceWire.key(body))
  return response.task
 }
 func agentTaskHistory(_ id:String,agentID:String="tormie")async throws->[AgentTaskOccurrence] {let response:AgentTaskHistory=try await request(agentRoute(agentID,"tasks/"+id+"/runs"));return response.history}
 func runAgentTask(_ id:String,key:String,agentID:String="tormie")async throws->ServiceRun {
  let response:RunResponse=try await request(agentRoute(agentID,"tasks/"+id+"/run"),method:"POST",body:Data("{}".utf8),idempotency:key)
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
