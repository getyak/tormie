import Foundation

@main struct SetupAssistantTests {
 @MainActor static func main()throws {
  var checks=0
  func check(_ value:Bool,_ label:String){checks+=1;if !value{print("FAIL \(label)");exit(1)}}
  let decoder=JSONDecoder();decoder.keyDecodingStrategy = .convertFromSnakeCase
  let library=try decoder.decode(CapabilityLibrary.self,from:Data(#"{"connections":[{"id":"tormie-cards","name":"Tormie notes","status":"connected","tools":[{"name":"read","schemaHash":"note-v1","inputSchema":{}}]},{"id":"remote","name":"Synthetic service","status":"connected","tools":[{"name":"find","schemaHash":"find-v1","inputSchema":{}},{"name":"write","schemaHash":"write-v1","inputSchema":{}}]},{"id":"host-local:mac","name":"Mac","status":"connected","kind":"host-local","tools":[{"name":"local","schemaHash":"local-v1","inputSchema":{}}]}],"skills":[{"id":"method","version":2,"name":"Synthetic method","hash":"method-v2","resources":[]}],"links":[],"agents":[{"id":"tormie","name":"Tormie"}]}"#.utf8))
  let note=CapabilitySelection(id:"tormie-cards",tools:["read"],schemaHashes:["read":"note-v1"],scope:"selected",allowCollectionSave:false)
  let remote=CapabilitySelection(id:"remote",tools:["find"],schemaHashes:["find":"find-v1"])
  let suggestion=SetupSuggestion(summary:"Find a useful starting point.",setup:CapabilitySetup(connections:[note,remote],skills:[CapabilitySkillSelection(id:"method",version:2)]),presets:[])
  try SetupSuggestionMerge.validate(suggestion,catalog:library,presets:[])
  let oldRemote=CapabilitySelection(id:"remote",tools:["write"],autoApprovedTools:["write"],schemaHashes:["write":"write-v1"])
  let oldNotes=CapabilitySelection(id:"tormie-cards",tools:["read"],schemaHashes:["read":"note-v1"],scope:"library",allowCollectionSave:true)
  let link=CapabilityReferenceLink(id:"existing",label:"Existing reference",url:"https://example.invalid")
  let existing=CapabilitySetup(connections:[oldRemote,oldNotes],links:[link])
  let merged=try SetupSuggestionMerge.additive(existing:existing,suggestion:suggestion,catalog:library,presets:[])
  check(merged.connections.first{$0.id=="remote"}?.tools==["write","find"],"Existing tools survive an additive proposal")
  check(merged.connections.first{$0.id=="remote"}?.autoApprovedTools==["write"],"Old automatic grants remain while new external tools require confirmation")
  check(merged.connections.first{$0.id=="tormie-cards"}==oldNotes,"Existing broader note access is never silently downgraded or reinterpreted")
  check(merged.links==[link],"Existing references survive proposal application")
  let fresh=try SetupSuggestionMerge.additive(existing:CapabilitySetup(),suggestion:suggestion,catalog:library,presets:[])
  check(fresh.connections.first==note,"New note grants use selected sources and disable collection saves")
  var malicious=suggestion;malicious.setup.connections[1].schemaHashes=["find":"replacement"]
  check((try? SetupSuggestionMerge.validate(malicious,catalog:library,presets:[]))==nil,"A changed exact tool schema rejects the proposal")
  malicious=suggestion;malicious.setup.connections[1].autoApprovedTools=["find"]
  check((try? SetupSuggestionMerge.validate(malicious,catalog:library,presets:[]))==nil,"AI cannot infer automatic external calls")
  malicious=suggestion;malicious.setup.connections[0].scope="library"
  check((try? SetupSuggestionMerge.validate(malicious,catalog:library,presets:[]))==nil,"AI cannot infer library-wide reading")
  malicious=suggestion;malicious.setup.connections=[CapabilitySelection(id:"host-local:mac",tools:["local"],schemaHashes:["local":"local-v1"])]
  check((try? SetupSuggestionMerge.validate(malicious,catalog:library,presets:[]))==nil,"Host-local suggestions cannot become grants")
  var offline=library;offline.connections[1].status="authorization_required"
  check((try? SetupSuggestionMerge.validate(suggestion,catalog:offline,presets:[]))==nil,"A service needing authorization cannot be proposed as usable")
  let pinned=CapabilitySetup(skills:[CapabilitySkillSelection(id:"method",version:1)])
  check((try? SetupSuggestionMerge.additive(existing:pinned,suggestion:suggestion,catalog:library,presets:[]))==nil,"A proposal cannot replace an existing immutable Skill pin")
  let context=SetupAssistantContext(owner:"synthetic-owner",epoch:UUID(),agentID:"tormie")
  let model=SetupAssistantModel();model.start(context:context);model.goal="Synthetic goal"
  check(model.isCurrent(context),"The setup conversation binds to one activation and Agent")
  check(!model.isCurrent(SetupAssistantContext(owner:context.owner,epoch:UUID(),agentID:context.agentID)),"A later login to the same account is a different setup context")
  check(!model.isCurrent(SetupAssistantContext(owner:context.owner,epoch:context.epoch,agentID:"other")),"Another Agent cannot reuse the setup context")
  model.retire();check(!model.active && model.goal.isEmpty && model.proposal==nil && !model.isCurrent(context),"Retirement clears temporary setup and invalidates earlier responses")
  print("\(checks) setup assistant checks, 0 failures")
 }
}
