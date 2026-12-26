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
 var availabilityLabel:String { localizedAvailabilityLabel(language: .english) }
 func localizedAvailabilityLabel(language:InterfaceLanguage)->String {
  if isHostLocal {
   if executionReady==true{return language.text(.iosCapabilityReadyOnMac)}
   switch unavailableReason {
   case "requires_mac":return language.text(.iosCapabilityRequiresMatchingMac)
   case "host_local_not_allowed":return language.text(.iosCapabilityRequiresMacLocalOff)
   case "host_offline":return language.text(.iosCapabilityRequiresMacOffline)
   case "host_catalog_changed":return language.text(.iosCapabilityRequiresMacCatalogChanged)
   case "host_binding_changed":return language.text(.iosCapabilityRequiresMacBindingChanged)
   default:return language.text(.iosCapabilityRequiresMacAdapter)
   }
  }
  if status=="connected" { return language.text(.iosCapabilityAccountConnection) }
  switch status {
  case "disconnected": return language.text(.iosCapabilityStatusDisconnected)
  case "authorization_required": return language.text(.iosCapabilityStatusAuthorizationRequired)
  case "connecting": return language.text(.iosCapabilityStatusConnecting)
  case "error": return language.text(.iosCapabilityStatusError)
  default: return status.replacingOccurrences(of:"_",with:" ")
  }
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
 func unavailableReasons(setup:CapabilitySetup,connections:[CapabilityConnection],language:InterfaceLanguage = .english)->[String] {
  var reasons:[String]=[]
  for requirement in requires ?? [] {
   var connectionID="",tool=""
   switch requirement {
   case .string(let value):let parts=value.split(separator:":",maxSplits:1).map(String.init);connectionID=parts.first ?? "";tool=parts.count>1 ? parts[1]:""
   case .object(let fields):if case .string(let value)=fields["connectionId"] ?? fields["connection_id"]{connectionID=value};if case .string(let value)=fields["tool"] ?? fields["name"]{tool=value}
   default:break
   }
   let selected=setup.connections.first{$0.id==connectionID}
   if !connections.contains(where:{$0.id==connectionID && $0.status=="connected"}) || selected==nil || (!tool.isEmpty && selected?.tools.contains(tool) != true){let target=tool.isEmpty ? connectionID:connectionID+" · "+tool;reasons.append(language.text(.iosCapabilityRequires).replacingOccurrences(of:"{target}",with:target))}
  }
  if let instructions,let expression=try? NSRegularExpression(pattern:"(?:resources|references|scripts|assets)/[A-Za-z0-9_./-]+") {
   for match in expression.matches(in:instructions,range:NSRange(instructions.startIndex...,in:instructions)) {
    guard let range=Range(match.range,in:instructions)else{continue};let path=String(instructions[range]).trimmingCharacters(in:CharacterSet(charactersIn:".,;"))
    if !resources.contains(where:{$0.path==path}){reasons.append(language.text(.iosCapabilityMissingResource).replacingOccurrences(of:"{path}",with:path))}
    if path.hasPrefix("scripts/"){reasons.append(language.text(.iosCapabilityScriptRunner))}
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
struct CapabilityAgent:Codable,Identifiable,Equatable,Sendable{var id:String;var name:String;var location:String?;var mode:CapabilityMode?=nil}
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
 var summary:String { localizedSummary(language: .english) }
 func localizedSummary(language:InterfaceLanguage)->String {
  let note=connections.first{$0.id=="tormie-cards"}
  let notes=note?.tools.isEmpty==false ? (note?.scope=="library" ? language.text(.iosCapabilityNotesLibrary):language.text(.iosCapabilityNotesSelected)):language.text(.iosCapabilityNotesOff)
  let tools=String(connections.filter{$0.id != "tormie-cards"}.reduce(0){$0+$1.tools.count})
  return language.text(.iosCapabilitySummary).replacingOccurrences(of:"{notes}",with:notes).replacingOccurrences(of:"{tools}",with:tools).replacingOccurrences(of:"{skills}",with:String(skills.count))
 }
}
enum CapabilityMode:String,Codable,CaseIterable,Sendable {
 case workspace,custom,none
 var label:String{localizedLabel(language:.english)}
 func localizedLabel(language:InterfaceLanguage)->String{switch self{case .workspace:language.text(.iosCapabilityModeWorkspace);case .custom:language.text(.iosCapabilityModeCustom);case .none:language.text(.iosCapabilityModeNone)}}
}
struct CapabilityManifest:Decodable,Sendable {
 struct Unavailable:Decodable,Identifiable,Sendable{var id:String;var tool:String?;var reason:String;var display:String{localizedDisplay(language:.english)};func localizedDisplay(language:InterfaceLanguage)->String{switch reason{case "skill_dependencies_missing":language.text(.iosCapabilityReasonSkillDeps);case "connection_missing":language.text(.iosCapabilityReasonConnectionMissing);case "tool_schema_changed":language.text(.iosCapabilityReasonToolChanged);default:reason.replacingOccurrences(of:"_",with:" ")}}}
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
 var target:String{localizedTarget(language:.english)}
 func localizedTarget(language:InterfaceLanguage)->String{agentID==nil ? language.text(.iosCapabilityWorkspaceSetup):catalog.agents.first{$0.id==agentID}?.name ?? language.text(.iosCapabilityAgentFallback)}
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
extension InterfaceLanguage {
 func capabilitySetupErrorText(_ message:String)->String {
  switch message {
  case "Setup changed elsewhere. Your draft is kept. Reload current setup before reviewing.": return text(.iosCapabilityErrorStaleReview)
  case "Connections and Skills couldn’t be refreshed. Your draft is kept.": return text(.iosCapabilityErrorRefresh)
  case "The Skill wasn’t added. Check its text and relative resource paths.": return text(.iosCapabilitySkillNotAdded)
  case "Setup or available tools changed. Your draft is kept. Reload current setup before reviewing again.": return text(.iosCapabilityErrorSaveUnconfirmed)
  case "Saving wasn’t confirmed. Your draft is kept; refresh before trying again.": return text(.iosCapabilityErrorSaveFailed)
  case "Reload the current setup before reviewing this draft.": return text(.iosCapabilityErrorReloadFirst)
  case "The Mac capability catalog changed. Review its current catalog before applying unrelated edits.": return text(.iosCapabilityErrorMacCatalog)
  case "A selected tool schema changed or has no reviewed version. Review its current definition before applying unrelated edits.": return text(.iosCapabilityErrorToolSchema)
  case "This setup belongs to an earlier account session or Agent. Ask for a fresh suggestion.": return text(.iosCapabilityProposalStale)
  default: return message
  }
 }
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
