import Foundation

@main struct CapabilitySetupTests {
 @MainActor static func main() async throws {
  var checks=0
  func check(_ value:Bool,_ text:String){checks+=1;if !value{print("FAIL \(text)");exit(1)}}
  let base=URL(string:CommandLine.arguments[1])!,authClient=try ServiceClient(baseURL:base)
  let auth=try await authClient.signIn(email:"capabilities-\(UUID().uuidString)@synthetic.invalid",password:"synthetic-only-pass",register:true)
  let client=try ServiceClient(baseURL:base,token:auth.accessToken,expectedUserID:auth.user!.id),owner=try WorkspaceIdentity(baseURL:base,userID:auth.user!.id)
  let model=CapabilitySetupModel();await model.activate(owner:owner,client:client,agentID:nil)
  check(model.library.connections.contains{$0.id=="tormie-cards"},"The account library exposes source-aware notes through actual HTTP")
  check(model.draft.connections.isEmpty && model.revision==0,"A fresh workspace has no silently enabled note grants")
  model.setTool(connectionID:"tormie-cards",name:"tormie_notes_stats",enabled:true)
  model.setNoteScope("library")
  let review=try model.prepareReview()
  check(review.setup.connections.first?.scope=="library","Review freezes the exact broader note scope")
  model.setTool(connectionID:"tormie-cards",name:"tormie_notes_read",enabled:true)
  check(!review.setup.connections[0].tools.contains("tormie_notes_read"),"Editing a later draft cannot mutate an open review")
  check(await model.save(review),"The reviewed workspace setup can be saved over actual HTTP")
  let workspace=try await client.workspaceCapabilitySetup()
  check(workspace.setup.connections.first?.tools==["tormie_notes_stats"],"Only exactly reviewed tools were persisted")
  let agent=CapabilitySetupModel();await agent.activate(owner:owner,client:client,agentID:"tormie");agent.mode = .workspace
  check(await agent.save(try agent.prepareReview()),"An Agent explicitly opts into workspace defaults")
  check(agent.manifest?.connections.first?.scope=="library","Effective access reflects the granted scope")
  model.setTool(connectionID:"tormie-cards",name:"tormie_notes_read",enabled:true)
  let staleReview=try model.prepareReview()
  _=try await client.saveWorkspaceCapabilitySetup(revision:workspace.revision,setup:CapabilitySetup())
  check(!(await model.save(staleReview)) && model.stale,"Concurrent changes reject an old review instead of overwriting")
  check(model.draft.connections.first?.tools.contains("tormie_notes_read")==true,"A stale edit keeps its unsaved draft")
  await model.reload(discardDraft:true)
  check(!model.stale && model.draft.connections.isEmpty,"Reload current explicitly replaces a stale draft")
  let link=try CapabilityReferenceLink.validated(label:"Synthetic reference",url:"https://example.invalid/reference")
  check(link.url=="https://example.invalid/reference","A reference link remains a link, without a network fetch")
  do{_=try CapabilityReferenceLink.validated(label:"Bad",url:"https://secret@example.invalid");check(false,"Credentials in reference links are blocked")}catch{check(true,"Credentials in reference links are blocked")}
  let skill=try await client.importCapabilitySkill(name:"Synthetic native method",description:"Synthetic only",instructions:"Read references/guide.txt.",resources:[CapabilityTextResource(path:"references/guide.txt",text:"Synthetic resource only")])
  var incomplete=skill;incomplete.instructions="Read references/missing.txt.";incomplete.requires=[.object(["connectionId":.string("missing-service"),"tool":.string("search")])]
  check(incomplete.unavailableReasons(setup:CapabilitySetup(),connections:[]).count==2,"Missing resources and tool requirements remain visible without granting them")
  await model.reload();model.setSkill(skill,enabled:true)
  check(await model.save(try model.prepareReview()),"A selected Skill pins its exact immutable version")
  agent.mode = .workspace;await agent.reload(discardDraft:true)
  check(agent.manifest?.skills.first?.version==skill.version,"An inheriting Agent receives the selected portable version")
  // Conversational setup starts from effective workspace grants, not the
  // dormant per-Agent draft. New scopes are safe; old choices remain exact.
  let proposalEpoch=UUID(),assistant=CapabilitySetupModel()
  await assistant.activate(owner:owner,client:client,agentID:"tormie",ownerEpoch:proposalEpoch)
  let addedTool=assistant.library.connections.first{$0.id=="tormie-cards"}!.tools.first{$0.name=="tormie_notes_read"}!
  let setupSuggestion=SetupSuggestion(summary:"Read explicitly selected sources.",setup:CapabilitySetup(connections:[CapabilitySelection(id:"tormie-cards",tools:[addedTool.name],schemaHashes:[addedTool.name:addedTool.schemaHash],scope:"selected",allowCollectionSave:false)]),presets:[])
  let assistantContext=SetupAssistantContext(owner:owner.storageKey,epoch:proposalEpoch,agentID:"tormie")
  let proposal=SetupProposal(context:assistantContext,suggestion:setupSuggestion,catalog:assistant.library,presets:[])
  let previousEffective=assistant.effectiveDraft
  try assistant.applySuggestion(proposal)
  check(assistant.mode == .custom && previousEffective.skills.allSatisfy{assistant.draft.skills.contains($0)},"A suggestion preserves effective workspace Skill grants when moving to Custom")
  check(assistant.draft.connections.first{$0.id=="tormie-cards"}?.scope==(previousEffective.connections.first{$0.id=="tormie-cards"}?.scope ?? "selected"),"An additive suggestion preserves the existing effective note scope")
  var changedCatalog=proposal.catalog;changedCatalog.connections[0].tools[0].schemaHash="changed-synthetic-hash"
  let staleProposal=SetupProposal(context:assistantContext,suggestion:setupSuggestion,catalog:changedCatalog,presets:[])
  do{try assistant.applySuggestion(staleProposal);check(false,"A changed catalog must reject proposal application")}catch{check(true,"A changed catalog must reject proposal application")}
  await assistant.activate(owner:owner,client:client,agentID:"tormie",ownerEpoch:UUID())
  do{try assistant.applySuggestion(proposal);check(false,"Reauthentication to the same account retires the prior setup")}catch{check(true,"Reauthentication to the same account retires the prior setup")}
  var contextAlive=true
  await assistant.activate(owner:owner,client:client,agentID:"tormie",ownerEpoch:proposalEpoch,ownerIsCurrent:{contextAlive})
  try assistant.applySuggestion(proposal)
  let retiredReview=try assistant.prepareReview();contextAlive=false
  check(!(await assistant.save(retiredReview)),"An account or Agent change fences a previously prepared review before saving")
  let info:CapabilitySkillReadResponse=try await client.readCapabilitySkill(agentID:"tormie",skill:skill,path:"references/guide.txt")
  check(info.result.text=="Synthetic resource only","Scoped resource reads use real version/hash-bound HTTP")
  struct FixtureInfo:Decodable,Sendable{var remoteUrl:String}
  let fixture:FixtureInfo=try await client.request("__fixture_info")
  let connected=try await client.createLibraryConnection(body:client.json(["name":"Synthetic account research","url":fixture.remoteUrl,"auth":["type":"none"]]),key:UUID().uuidString)
  let connectionModel=AgentConnectionsModel();await connectionModel.activate(owner:owner,client:client,agentID:"tormie",accountLibrary:true)
  check(connectionModel.connections.contains{$0.id==connected.connection.id},"The native manager reads account-library connections through the account route")
  check(!(try await client.agentCapabilitySetup("tormie")).setup.connections.contains{$0.id==connected.connection.id},"Adding an account service never grants it to the current Agent")
  await model.reload(discardDraft:true)
  model.setTool(connectionID:connected.connection.id,name:"echo",enabled:true)
  model.setAutomatic(connectionID:connected.connection.id,name:"echo",enabled:true)
  check(await model.save(try model.prepareReview()),"A deliberately reviewed external schema and automatic choice are persisted")
  let pinned=try await client.workspaceCapabilitySetup()
  let previousHash=pinned.setup.connections.first{$0.id==connected.connection.id}?.schemaHashes?["echo"]
  check(previousHash != nil,"The actual workspace response preserves frozen schema hashes")
  let _:EmptyResponse=try await client.request("__fixture_change_schema",method:"POST",body:Data("{}".utf8))
  _=try await client.retryLibraryConnection(id:connected.connection.id)
  await model.reload(discardDraft:true)
  model.draft.links.append(try CapabilityReferenceLink.validated(label:"Unrelated edit",url:"https://example.invalid/unrelated"))
  check(!model.selectedSchemaIsCurrent(connectionID:connected.connection.id,name:"echo"),"A changed remote schema is stale against the saved version")
  do{_=try model.prepareReview();check(false,"Unrelated edits cannot silently regrant a new schema")}catch{check(true,"Unrelated edits cannot silently regrant a new schema")}
  do{_=try await client.saveWorkspaceCapabilitySetup(revision:pinned.revision,setup:model.draft);check(false,"The native wire submits old exact hashes instead of stamping new ones")}catch{check((error as? ServiceRequestError)?.status==409,"The native wire submits old exact hashes instead of stamping new ones")}
  model.approveCurrentSchema(connectionID:connected.connection.id,name:"echo")
  check(model.selectedSchemaIsCurrent(connectionID:connected.connection.id,name:"echo") && model.draft.connections.first{$0.id==connected.connection.id}?.autoApprovedTools.isEmpty==true,"Explicit schema reapproval clears automatic execution")
  check(await model.save(try model.prepareReview()),"Only an explicit current-schema review can grant its replacement")
  model.setTool(connectionID:connected.connection.id,name:"echo",enabled:false)
  check(await model.save(try model.prepareReview()),"Synthetic external grant can be revoked independently")
  await connectionModel.disconnect(connected.connection)
  check(connectionModel.connections.first{$0.id==connected.connection.id}?.status=="disconnected","Account disconnect uses the library route and clears its tools")
  let hashWire=Data("{\"id\":\"synthetic\",\"tools\":[\"search\"],\"autoApprovedTools\":[\"search\"],\"schemaHashes\":{\"search\":\"saved-schema-hash\"}}".utf8)
  let selected=try JSONDecoder().decode(CapabilitySelection.self,from:hashWire)
  let roundtrip=try JSONSerialization.jsonObject(with:JSONEncoder().encode(selected)) as! [String:Any]
  check((roundtrip["schemaHashes"] as? [String:String])?["search"]=="saved-schema-hash","Native decode and roundtrip preserve saved exact schema hashes")
  let metadata=try JSONDecoder().decode(CapabilityConnection.self,from:Data("{\"id\":\"host-local:synthetic\",\"name\":\"Synthetic local tools\",\"location\":\"mac\",\"status\":\"connected\",\"metadataOnly\":true,\"tools\":[{\"name\":\"search\",\"schemaHash\":\"saved\",\"requiresConfirmation\":true}]}".utf8))
  check(metadata.metadataOnly==true && metadata.tools.first?.inputSchema==nil,"Host metadata tools decode without inventing executable schemas")
  check(!metadata.canExecute && metadata.availabilityLabel.contains("Mac"),"Metadata-only tools show Mac/adapter unavailability")
  let custom=CapabilitySetupModel();await custom.activate(owner:owner,client:client,agentID:"tormie");custom.mode = .custom
  check(await custom.save(try custom.prepareReview()),"Prepare a custom Agent before the workspace consent race")
  custom.mode = .workspace
  let consent=try custom.prepareReview()
  let shared=try await client.workspaceCapabilitySetup()
  _=try await client.saveWorkspaceCapabilitySetup(revision:shared.revision,setup:shared.setup)
  do{_=try await client.saveAgentCapabilitySetup("tormie",revision:consent.revision,mode:.workspace,setup:consent.setup,workspaceRevision:consent.workspaceRevision);check(false,"A reviewed workspace revision is required atomically")}catch{check((error as? ServiceRequestError)?.status==409,"A reviewed workspace revision is required atomically")}
  let localWire=Data("{\"id\":\"host-local:synthetic\",\"tools\":[\"search\"],\"autoApprovedTools\":[],\"schemaHashes\":{\"search\":\"saved-local-hash\"},\"allowHostLocal\":true,\"catalogHash\":\"connection-catalog\",\"hostCatalogHash\":\"host-catalog\",\"hostCatalogRevision\":7}".utf8)
  let localSelection=try JSONDecoder().decode(CapabilitySelection.self,from:localWire)
  let localRoundtrip=try JSONSerialization.jsonObject(with:JSONEncoder().encode(localSelection)) as! [String:Any]
  check(localRoundtrip["allowHostLocal"] as? Bool==true && localRoundtrip["catalogHash"] as? String=="connection-catalog" && localRoundtrip["hostCatalogHash"] as? String=="host-catalog" && localRoundtrip["hostCatalogRevision"] as? Int==7,"Local choices preserve explicit opt-in and exact connection/host catalog pins")
  let _:EmptyResponse=try await client.request("__fixture_register_host",method:"POST",body:Data("{}".utf8))
  await model.reload(discardDraft:true)
  guard let local=model.library.connections.first(where:{$0.kind=="host-local"})else{check(false,"Synthetic host metadata must be discoverable");return}
  model.setHostLocal(connectionID:local.id,enabled:true)
  check(model.draft.connections.first{$0.id==local.id}?.tools.isEmpty==true,"Opting into the Mac never selects a tool implicitly")
  model.setTool(connectionID:local.id,name:"search",enabled:true)
  check(await model.save(try model.prepareReview()),"An explicit local opt-in plus exact tool/catalog pins can be reviewed")
  let cloud=CapabilitySetupModel();await cloud.activate(owner:owner,client:client,agentID:"tormie");cloud.mode = .workspace
  check(await cloud.save(try cloud.prepareReview()) && cloud.manifest?.connections.first{$0.id==local.id}?.availabilityLabel.contains("Requires")==true,"A cloud Agent keeps a truthful Requires Mac state after choosing local capabilities")
  guard let macID=model.library.agents.first(where:{$0.location=="mac"})?.id else{check(false,"Synthetic canonical Mac contact is required");return}
  let mac=CapabilitySetupModel();await mac.activate(owner:owner,client:client,agentID:macID);mac.mode = .workspace
  check(await mac.save(try mac.prepareReview()) && mac.manifest?.connections.first{$0.id==local.id}?.availabilityLabel=="Ready on its Mac" && mac.manifest?.connections.first{$0.id==local.id}?.tools.first?.inputSchema==nil,"A matching canonical Mac may be ready using verified metadata without fabricated schema bodies")
  let savedLocal=model.draft.connections.first{$0.id==local.id}!
  let _:EmptyResponse=try await client.request("__fixture_advance_host_catalog",method:"POST",body:Data("{}".utf8))
  await model.reload(discardDraft:true)
  check(!model.hostCatalogIsCurrent(connectionID:local.id),"A changed host catalog is stale even when a selected tool hash did not change")
  model.draft.links.append(try CapabilityReferenceLink.validated(label:"Unrelated local edit",url:"https://example.invalid/local-edit"))
  check(model.draft.connections.first{$0.id==local.id}?.catalogHash==savedLocal.catalogHash,"Unrelated edits never repin a local catalog")
  do{_=try model.prepareReview();check(false,"A stale local catalog needs explicit review")}catch{check(true,"A stale local catalog needs explicit review")}
  let retainedLocalDraft=model.draft
  model.setHostLocal(connectionID:local.id,enabled:false)
  check(!model.draft.connections.contains{$0.id==local.id} && (try? model.prepareReview()) != nil,"Turning local access off removes the binding even when its catalog is stale")
  model.draft=retainedLocalDraft
  model.approveHostCatalog(connectionID:local.id)
  check(model.hostCatalogIsCurrent(connectionID:local.id) && model.draft.connections.first{$0.id==local.id}?.tools==["search"],"Explicit catalog review retains only previously selected tools")
  check(await model.save(try model.prepareReview()),"Explicitly reviewed local pins can be saved without fabricating schemas")
  let peer=try await authClient.signIn(email:"cap-peer-\(UUID().uuidString)@synthetic.invalid",password:"synthetic-only-pass",register:true)
  await model.activate(owner:try WorkspaceIdentity(baseURL:base,userID:peer.user!.id),client:try ServiceClient(baseURL:base,token:peer.accessToken),agentID:nil)
  check(model.library.skills.isEmpty && model.draft.skills.isEmpty,"Account switching clears the old library and draft")
  model.deactivate();check(model.library.connections.isEmpty && model.client==nil,"Sign-out clears all in-memory account capability state")
  print("\(checks) native capability HTTP/model checks, 0 failures")
 }
}
