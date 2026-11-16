import Foundation

struct SetupSuggestion:Decodable,Equatable,Sendable {
 struct Preset:Decodable,Identifiable,Equatable,Sendable{var id:String;var reason:String}
 var summary:String
 var setup:CapabilitySetup
 var presets:[Preset]
}
struct SetupAssistantContext:Equatable,Sendable {
 let owner:String
 let epoch:UUID
 let agentID:String
}
struct SetupProposal:Identifiable,Sendable {
 let id=UUID()
 let context:SetupAssistantContext
 let suggestion:SetupSuggestion
 let catalog:CapabilityLibrary
 let presets:[MCPConnectionPreset]
}
/// AI can add exact, available choices. Existing grants and immutable pins are
/// preserved, including the effective workspace setup when moving to Custom.
enum SetupSuggestionMerge {
 static func validate(_ suggestion:SetupSuggestion,catalog:CapabilityLibrary,presets:[MCPConnectionPreset])throws {
  guard !suggestion.summary.isEmpty,suggestion.summary.count<=1200,suggestion.setup.links.isEmpty,suggestion.setup.connections.count<=24,suggestion.setup.skills.count<=24,suggestion.presets.count<=8,
   Set(suggestion.setup.connections.map(\.id)).count==suggestion.setup.connections.count,
   Set(suggestion.setup.skills.map(\.id)).count==suggestion.setup.skills.count,
   Set(suggestion.presets.map(\.id)).count==suggestion.presets.count else{throw invalid()}
  for selected in suggestion.setup.connections {
   guard let connection=catalog.connections.first(where:{$0.id==selected.id}),connection.canExecute,!connection.isHostLocal,connection.location != "host",!selected.tools.isEmpty,
    selected.allowHostLocal != true,selected.catalogHash==nil,selected.hostCatalogHash==nil,selected.hostCatalogRevision==nil,
    selected.autoApprovedTools.isEmpty,selected.allowCollectionSave != true,
    Set(selected.tools).count==selected.tools.count,Set(selected.schemaHashes?.keys.map{$0} ?? [])==Set(selected.tools),
    selected.id != "tormie-cards" || selected.scope=="selected",
    selected.id=="tormie-cards" || selected.scope==nil else{throw invalid()}
   for name in selected.tools {
    guard name != "tormie_collection_save",let tool=connection.tools.first(where:{$0.name==name}),tool.inputSchema != nil,selected.schemaHashes?[name]==tool.schemaHash else{throw invalid()}
   }
  }
  for skill in suggestion.setup.skills{guard catalog.skills.contains(where:{$0.id==skill.id && $0.version==skill.version})else{throw invalid()}}
  for preset in suggestion.presets{guard preset.reason.count<=500,presets.contains(where:{$0.id==preset.id && $0.available})else{throw invalid()}}
 }
 static func additive(existing:CapabilitySetup,suggestion:SetupSuggestion,catalog:CapabilityLibrary,presets:[MCPConnectionPreset])throws->CapabilitySetup {
  try validate(suggestion,catalog:catalog,presets:presets)
  var result=existing
  for selected in suggestion.setup.connections {
   if let index=result.connections.firstIndex(where:{$0.id==selected.id}) {
    for name in selected.tools where !result.connections[index].tools.contains(name) {
     result.connections[index].tools.append(name)
     if result.connections[index].schemaHashes==nil{result.connections[index].schemaHashes=[:]}
     result.connections[index].schemaHashes?[name]=selected.schemaHashes?[name]
    }
   }else{result.connections.append(selected)}
  }
  for selected in suggestion.setup.skills {
   if let pinned=result.skills.first(where:{$0.id==selected.id}) {
    guard pinned.version==selected.version else{throw WorkspaceError.server("This Skill already has a different pinned version. Adjust its version explicitly in Agent access.")}
   }else{result.skills.append(selected)}
  }
  return result
 }
 static func invalid()->WorkspaceError{.server("Suggested tools or Skills changed or could not be verified. Ask for a fresh setup or choose them manually.")}
}
private struct SetupSuggestionResponse:Decodable,Sendable{var suggestion:SetupSuggestion}
extension ServiceClient {
 func setupSuggestion(goal:String,agentID:String)async throws->SetupSuggestion {
  struct Body:Encodable{var goal:String;var agentID:String;enum CodingKeys:String,CodingKey{case goal,agentID="agent_id"}}
  let response:SetupSuggestionResponse=try await request("setup-suggestions",method:"POST",body:JSONEncoder().encode(Body(goal:goal,agentID:agentID)),timeout:55)
  return response.suggestion
 }
}
