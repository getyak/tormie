import Foundation

struct CapabilityTool:Codable,Identifiable,Equatable,Sendable {
 var name:String
 var description:String?
 var inputSchema:MCPJSON? = nil
 var schemaHash:String
 var requiresConfirmation:Bool?
 var id:String{name}
}
struct CapabilityConnection:Codable,Identifiable,Equatable,Sendable {
 var id:String
 var name:String
 var kind:String?
 var location:String?
 var status:String
 var tools:[CapabilityTool]
 var scope:String?
 var autoApprovedTools:[String]?
 var allowCollectionSave:Bool?
 var metadataOnly:Bool? = nil
 var unavailableReason:String? = nil
 var hostStatus:String? = nil
 var generation:Int? = nil
 var hostCatalogRevision:Int? = nil
 var catalogHash:String? = nil
 var hostCatalogHash:String? = nil
 var installationId:String? = nil
 var executionReady:Bool? = nil
 var isHostLocal:Bool{kind=="host-local" || id.hasPrefix("host-local:")}
 var canExecute:Bool{status=="connected" && (metadataOnly != true || executionReady==true)}
 var availabilityLabel:String {
  if isHostLocal {
   if executionReady==true{return "Ready on its Mac"}
   switch unavailableReason {
   case "requires_mac":return "Requires matching Mac"
   case "host_local_not_allowed":return "Requires Mac · local access off"
   case "host_offline":return "Requires Mac · offline"
   case "host_catalog_changed":return "Requires Mac · catalog changed"
   case "host_binding_changed":return "Requires Mac · binding changed"
   default:return "Requires Mac · adapter unavailable"
   }
  }
  return status=="connected" ? "Account connection":status.replacingOccurrences(of:"_",with:" ")
 }
}
struct CapabilitySkill:Codable,Identifiable,Equatable,Sendable {
 struct Resource:Codable,Equatable,Sendable{var path:String;var hash:String?}
 var id:String
 var version:Int
 var name:String
 var description:String?
 var instructions:String?
 var hash:String
 var resources:[Resource]
 var requires:[MCPJSON]?
 var ready:Bool?
 var missing:[MCPJSON]?
 func unavailableReasons(setup:CapabilitySetup,connections:[CapabilityConnection])->[String] {
  var reasons:[String]=[]
  for requirement in requires ?? [] {
   var connectionID="",tool=""
   switch requirement {
   case .string(let value):let parts=value.split(separator:":",maxSplits:1).map(String.init);connectionID=parts.first ?? "";tool=parts.count>1 ? parts[1]:""
   case .object(let fields):if case .string(let value)=fields["connectionId"] ?? fields["connection_id"]{connectionID=value};if case .string(let value)=fields["tool"] ?? fields["name"]{tool=value}
   default:break
   }
   let selected=setup.connections.first{$0.id==connectionID}
   if !connections.contains(where:{$0.id==connectionID && $0.status=="connected"}) || selected==nil || (!tool.isEmpty && selected?.tools.contains(tool) != true){reasons.append("Requires "+(tool.isEmpty ? connectionID:connectionID+" · "+tool))}
  }
  if let instructions,let expression=try? NSRegularExpression(pattern:"(?:resources|references|scripts|assets)/[A-Za-z0-9_./-]+") {
   for match in expression.matches(in:instructions,range:NSRange(instructions.startIndex...,in:instructions)) {
    guard let range=Range(match.range,in:instructions)else{continue};let path=String(instructions[range]).trimmingCharacters(in:CharacterSet(charactersIn:".,;"))
    if !resources.contains(where:{$0.path==path}){reasons.append("Missing resource: "+path)}
    if path.hasPrefix("scripts/"){reasons.append("A supported local script runner is required")}
   }
  }
  return Array(Set(reasons)).sorted()
 }
 var versionKey:String{id+":"+String(version)}
}
struct CapabilityReferenceLink:Codable,Identifiable,Equatable,Sendable {
 var id:String
 var label:String
 var url:String
 static func validated(label:String,url:String)throws->Self {
  let name=label.trimmingCharacters(in:.whitespacesAndNewlines)
  guard !name.isEmpty,name.count<=160,url.count<=2048,let target=URLComponents(string:url),target.scheme=="https",target.host != nil,target.user==nil,target.password==nil else{throw WorkspaceError.server("Use a name and an HTTPS reference without credentials.")}
  return Self(id:UUID().uuidString.lowercased(),label:name,url:url)
 }
}
struct CapabilityAgent:Codable,Identifiable,Equatable,Sendable{var id:String;var name:String;var location:String?}
struct CapabilityLibrary:Decodable,Equatable,Sendable {
 var connections:[CapabilityConnection]=[]
 var skills:[CapabilitySkill]=[]
 var links:[CapabilityReferenceLink]=[]
 var agents:[CapabilityAgent]=[]
}
struct CapabilitySelection:Codable,Equatable,Sendable {
 var id:String
 var tools:[String]=[]
 var autoApprovedTools:[String]=[]
 var schemaHashes:[String:String]? = nil
 var allowHostLocal:Bool? = nil
 var catalogHash:String? = nil
 var hostCatalogHash:String? = nil
 var hostCatalogRevision:Int? = nil
 var scope:String?
 var allowCollectionSave:Bool?
}
struct CapabilitySkillSelection:Codable,Equatable,Sendable{var id:String;var version:Int}
struct CapabilitySetup:Codable,Equatable,Sendable {
 var connections:[CapabilitySelection]=[]
 var skills:[CapabilitySkillSelection]=[]
 var links:[CapabilityReferenceLink]=[]
 var summary:String {
  let note=connections.first{$0.id=="tormie-cards"}
  let notes=note?.tools.isEmpty==false ? (note?.scope=="library" ? "Notes: library":"Notes: selected"):"Notes: off"
  return notes+" · \(connections.filter{$0.id != "tormie-cards"}.reduce(0){$0+$1.tools.count}) service tools · \(skills.count) Skills"
 }
}
enum CapabilityMode:String,Codable,CaseIterable,Sendable {
 case workspace,custom,none
 var label:String{switch self{case .workspace:"Use workspace setup";case .custom:"Custom";case .none:"Conversation only"}}
}
struct CapabilityManifest:Decodable,Sendable {
 struct Unavailable:Decodable,Identifiable,Sendable{var id:String;var tool:String?;var reason:String;var display:String{switch reason{case "skill_dependencies_missing":"Skill dependencies are missing";case "connection_missing":"Connection is unavailable";case "tool_schema_changed":"Tool changed; review access again";default:reason.replacingOccurrences(of:"_",with:" ")}}}
 var connections:[CapabilityConnection]
 var skills:[CapabilitySkill]
 var unavailable:[Unavailable]
}
struct WorkspaceCapabilityState:Decodable,Sendable{var revision:Int;var setup:CapabilitySetup}
struct AgentCapabilityState:Decodable,Sendable{var revision:Int;var mode:CapabilityMode;var setup:CapabilitySetup;var manifest:CapabilityManifest}
struct CapabilityTextResource:Encodable,Sendable{var path:String;var text:String}
struct CapabilitySkillReadResponse:Decodable,Sendable {
 struct Result:Decodable,Sendable{var id:String;var version:Int;var hash:String;var path:String?;var text:String;var offset:Int;var nextOffset:Int?;var totalCodepoints:Int}
 var result:Result
}
struct CapabilityReview:Identifiable,Sendable {
 var id=UUID()
 var owner:String
 var agentID:String?
 var revision:Int
 var workspaceRevision:Int
 var mode:CapabilityMode
 var setup:CapabilitySetup
 var catalog:CapabilityLibrary
 var affected:[String]
 var target:String{agentID==nil ? "Workspace setup":catalog.agents.first{$0.id==agentID}?.name ?? "Agent"}
}
private struct CapabilityLibraryResponse:Decodable,Sendable{var library:CapabilityLibrary}
private struct CapabilitySkillResponse:Decodable,Sendable{var skill:CapabilitySkill}
private struct CapabilitySave:Encodable,Sendable {
 var expectedRevision:Int
 var expectedWorkspaceRevision:Int? = nil
 var mode:CapabilityMode?
 var setup:CapabilitySetup
 enum CodingKeys:String,CodingKey{case expectedRevision="expected_revision",expectedWorkspaceRevision="expected_workspace_revision",mode,setup}
}
extension ServiceClient {
 func capabilityLibrary()async throws->CapabilityLibrary{let response:CapabilityLibraryResponse=try await request("capability-library");return response.library}
 func workspaceCapabilitySetup()async throws->WorkspaceCapabilityState{try await request("workspace-setup")}
 func agentCapabilitySetup(_ id:String)async throws->AgentCapabilityState{try await request(capabilityAgentPath(id,"capabilities"))}
 func saveWorkspaceCapabilitySetup(revision:Int,setup:CapabilitySetup,key:String=UUID().uuidString)async throws->WorkspaceCapabilityState{try await request("workspace-setup",method:"PATCH",body:JSONEncoder().encode(CapabilitySave(expectedRevision:revision,setup:setup)),idempotency:key)}
 func saveAgentCapabilitySetup(_ id:String,revision:Int,mode:CapabilityMode,setup:CapabilitySetup,workspaceRevision:Int?=nil,key:String=UUID().uuidString)async throws->AgentCapabilityState{try await request(capabilityAgentPath(id,"capabilities"),method:"PATCH",body:JSONEncoder().encode(CapabilitySave(expectedRevision:revision,expectedWorkspaceRevision:mode == .workspace ? workspaceRevision:nil,mode:mode,setup:setup)),idempotency:key)}
 func importCapabilitySkill(name:String,description:String,instructions:String,resources:[CapabilityTextResource]=[],key:String=UUID().uuidString)async throws->CapabilitySkill {
  struct Package:Encodable{var name:String;var description:String;var instructions:String;var resources:[CapabilityTextResource]}
  let response:CapabilitySkillResponse=try await request("skills",method:"POST",body:JSONEncoder().encode(Package(name:name,description:description,instructions:instructions,resources:resources)),idempotency:key)
  return response.skill
 }
 func readCapabilitySkill(agentID:String,skill:CapabilitySkill,path:String?=nil,offset:Int=0)async throws->CapabilitySkillReadResponse {
  struct Read:Encodable{var id:String;var version:Int;var hash:String;var path:String?;var offset:Int;var limit=4000}
  return try await request(capabilityAgentPath(agentID,"skills/read"),method:"POST",body:JSONEncoder().encode(Read(id:skill.id,version:skill.version,hash:skill.hash,path:path,offset:offset)))
 }
 private func capabilityAgentPath(_ id:String,_ suffix:String)throws->String {
  let allowed=CharacterSet(charactersIn:"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")
  guard !id.isEmpty,id.unicodeScalars.allSatisfy({allowed.contains($0)}) else{throw WorkspaceError.invalidResponse}
  return "agents/"+id+"/"+suffix
 }
}
