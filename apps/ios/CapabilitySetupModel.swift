import Foundation
import Observation

/// Owned account configuration is kept in memory and reset at each identity change.
@MainActor @Observable final class CapabilitySetupModel {
 private(set) var library=CapabilityLibrary()
 private(set) var workspace=CapabilitySetup()
 private(set) var manifest:CapabilityManifest?
 private(set) var inheritingAgents:[String]=[]
 private(set) var revision=0
 private(set) var workspaceRevision=0
 var mode:CapabilityMode = .custom
 var draft=CapabilitySetup()
 private(set) var stale=false
 private(set) var loading=false
 private(set) var busy=false
 var error:String?
 private(set) var client:ServiceClient?
 private(set) var agentID:String?
 @ObservationIgnored private var owner:WorkspaceIdentity?
 @ObservationIgnored private var ownerIsCurrent:(@MainActor ()->Bool)?
 @ObservationIgnored private var ownerEpoch:UUID?
 @ObservationIgnored private var generation=UUID()
 @ObservationIgnored private var refreshID=UUID()
 @ObservationIgnored private var baseline=CapabilitySetup()
 @ObservationIgnored private var baselineMode:CapabilityMode = .custom
 func isBound(owner:WorkspaceIdentity?,agentID:String?)->Bool{owner != nil && self.owner==owner && self.agentID==agentID && activeOwner}
 var dirty:Bool{draft != baseline || mode != baselineMode}
 var effectiveDraft:CapabilitySetup{agentID==nil || mode == .custom ? draft:mode == .workspace ? workspace:CapabilitySetup()}
 func activate(owner:WorkspaceIdentity?,client:ServiceClient?,agentID:String?,ownerEpoch:UUID?=nil,ownerIsCurrent:(@MainActor ()->Bool)?=nil)async {
  deactivate();self.owner=owner;self.client=client;self.agentID=agentID;self.ownerEpoch=ownerEpoch;self.ownerIsCurrent=ownerIsCurrent;await reload(discardDraft:true)
 }
 func deactivate(){generation=UUID();owner=nil;ownerEpoch=nil;ownerIsCurrent=nil;client=nil;agentID=nil;library=CapabilityLibrary();workspace=CapabilitySetup();manifest=nil;inheritingAgents=[];draft=CapabilitySetup();baseline=CapabilitySetup();mode = .custom;baselineMode = .custom;revision=0;workspaceRevision=0;stale=false;busy=false;loading=false;error=nil}
 private var activeOwner:Bool{owner != nil && (ownerIsCurrent?() ?? true)}
 private func current(_ stamp:UUID)->Bool{stamp==generation && activeOwner && !Task.isCancelled}
 /// Agent setup modes are independent reads; fan them out and keep catalog order.
 private func inheritingNames(_ agents:[CapabilityAgent],client:ServiceClient)async->[String] {
  await withTaskGroup(of:(Int,String?).self,returning:[String].self){group in
   for (index,agent) in agents.enumerated(){
    let id=agent.id,name=agent.name
    group.addTask{
     let mode=(try? await client.agentCapabilitySetup(id))?.mode
     return (index,mode == .workspace ? name:nil)
    }
   }
   var names=[String?](repeating:nil,count:agents.count)
   for await (index,name) in group{names[index]=name}
   return names.compactMap{$0}
  }
 }
 func reload(discardDraft:Bool=false)async {
  guard let client,activeOwner,!busy else{return};let stamp=generation,requestID=UUID();refreshID=requestID;loading=true
  defer{if current(stamp) && refreshID==requestID{loading=false}}
  do {
   async let catalog=client.capabilityLibrary(),shared=client.workspaceCapabilitySetup()
   let state:AgentCapabilityState?
   if let id=agentID{state=try await client.agentCapabilitySetup(id)}else{state=nil}
   let (next,workspaceState)=try await(catalog,shared)
   var inheriting:[String]=[]
   if agentID==nil{
    if next.agents.allSatisfy({$0.mode != nil}){inheriting=next.agents.filter{$0.mode == .workspace}.map(\.name)}
    else{inheriting=await inheritingNames(next.agents,client:client)}
   }
   guard current(stamp),refreshID==requestID else{return}
   inheritingAgents=inheriting
   let nextRevision=state?.revision ?? workspaceState.revision,nextSetup=state?.setup ?? workspaceState.setup,nextMode=state?.mode ?? .custom
   if !discardDraft && dirty && (nextRevision != revision || next != library){stale=true;error="Setup changed elsewhere. Your draft is kept. Reload current setup before reviewing.";return}
   library=next;workspace=workspaceState.setup;workspaceRevision=workspaceState.revision;manifest=state?.manifest
   if discardDraft || !dirty {revision=nextRevision;draft=nextSetup;baseline=nextSetup;mode=nextMode;baselineMode=nextMode;stale=false}
   error=nil
  }catch{if current(stamp) && refreshID==requestID{self.error="Connections and Skills couldn’t be refreshed. Your draft is kept."}}
 }
 /// Seed an additive proposal only against the exact catalog that produced it.
 func applySuggestion(_ proposal:SetupProposal)throws {
  guard activeOwner,ownerEpoch==proposal.context.epoch,owner?.storageKey==proposal.context.owner,agentID==proposal.context.agentID,!loading,!busy,!stale,library==proposal.catalog else{throw SetupSuggestionMerge.invalid()}
  let merged=try SetupSuggestionMerge.additive(existing:effectiveDraft,suggestion:proposal.suggestion,catalog:library,presets:proposal.presets)
  draft=merged;mode = .custom
 }
 func hostCatalogIsCurrent(connectionID:String)->Bool {
  guard let selected=effectiveDraft.connections.first(where:{$0.id==connectionID}),let connection=library.connections.first(where:{$0.id==connectionID}),connection.isHostLocal else{return false}
  return connection.catalogHash != nil && connection.hostCatalogHash != nil && connection.generation != nil && selected.catalogHash==connection.catalogHash && selected.hostCatalogHash==connection.hostCatalogHash && selected.hostCatalogRevision==(connection.hostCatalogRevision ?? connection.generation)
 }
 func setHostLocal(connectionID:String,enabled:Bool) {
  guard let connection=library.connections.first(where:{$0.id==connectionID}),connection.isHostLocal else{return}
  if !enabled{draft.connections.removeAll{$0.id==connectionID};return}
  if !draft.connections.contains(where:{$0.id==connectionID}){draft.connections.append(CapabilitySelection(id:connectionID,schemaHashes:[:],allowHostLocal:enabled,catalogHash:connection.catalogHash,hostCatalogHash:connection.hostCatalogHash,hostCatalogRevision:connection.hostCatalogRevision ?? connection.generation))}
  guard let i=draft.connections.firstIndex(where:{$0.id==connectionID})else{return}
  draft.connections[i].allowHostLocal=enabled;draft.connections[i].autoApprovedTools=[]
 }
 func approveHostCatalog(connectionID:String) {
  guard let connection=library.connections.first(where:{$0.id==connectionID}),connection.isHostLocal,let i=draft.connections.firstIndex(where:{$0.id==connectionID})else{return}
  draft.connections[i].catalogHash=connection.catalogHash;draft.connections[i].hostCatalogHash=connection.hostCatalogHash;draft.connections[i].hostCatalogRevision=connection.hostCatalogRevision ?? connection.generation;draft.connections[i].autoApprovedTools=[]
 }
 func canSelectTools(connectionID:String)->Bool {
  guard let connection=library.connections.first(where:{$0.id==connectionID})else{return false}
  return connection.isHostLocal ? effectiveDraft.connections.first(where:{$0.id==connectionID})?.allowHostLocal==true && hostCatalogIsCurrent(connectionID:connectionID):connection.canExecute
 }
 func selectedSchemaIsCurrent(connectionID:String,name:String)->Bool {
  guard let selected=effectiveDraft.connections.first(where:{$0.id==connectionID}),let tool=library.connections.first(where:{$0.id==connectionID})?.tools.first(where:{$0.name==name})else{return false}
  return selected.schemaHashes?[name]==tool.schemaHash
 }
 func approveCurrentSchema(connectionID:String,name:String) {
  guard let connection=library.connections.first(where:{$0.id==connectionID}),canSelectTools(connectionID:connectionID),let tool=connection.tools.first(where:{$0.name==name}),(connection.isHostLocal || tool.inputSchema != nil),let i=draft.connections.firstIndex(where:{$0.id==connectionID}),draft.connections[i].tools.contains(name)else{return}
  if draft.connections[i].schemaHashes==nil{draft.connections[i].schemaHashes=[:]};draft.connections[i].schemaHashes?[name]=tool.schemaHash;draft.connections[i].autoApprovedTools.removeAll{$0==name}
 }
 func setTool(connectionID:String,name:String,enabled:Bool) {
  let connection=library.connections.first(where:{$0.id==connectionID}),tool=connection?.tools.first(where:{$0.name==name})
  if enabled && (!canSelectTools(connectionID:connectionID) || tool==nil){return}
  if !draft.connections.contains(where:{$0.id==connectionID}){draft.connections.append(CapabilitySelection(id:connectionID,scope:connectionID=="tormie-cards" ? "selected":nil,allowCollectionSave:connectionID=="tormie-cards" ? false:nil))}
  guard let i=draft.connections.firstIndex(where:{$0.id==connectionID})else{return}
  draft.connections[i].tools.removeAll{$0==name};draft.connections[i].autoApprovedTools.removeAll{$0==name};draft.connections[i].schemaHashes?[name]=nil
  if enabled{if draft.connections[i].schemaHashes==nil{draft.connections[i].schemaHashes=[:]};draft.connections[i].schemaHashes?[name]=tool?.schemaHash;draft.connections[i].tools.append(name);if connectionID=="tormie-cards" && name != "tormie_collection_save"{draft.connections[i].autoApprovedTools.append(name)}}
  if draft.connections[i].tools.isEmpty && connection?.isHostLocal != true{draft.connections.remove(at:i)}
 }
 func setAutomatic(connectionID:String,name:String,enabled:Bool) {
  guard library.connections.first(where:{$0.id==connectionID})?.isHostLocal != true,selectedSchemaIsCurrent(connectionID:connectionID,name:name),library.connections.first(where:{$0.id==connectionID})?.canExecute==true,let i=draft.connections.firstIndex(where:{$0.id==connectionID}),draft.connections[i].tools.contains(name),library.connections.first(where:{$0.id==connectionID})?.tools.first(where:{$0.name==name})?.requiresConfirmation != true else{return}
  draft.connections[i].autoApprovedTools.removeAll{$0==name};if enabled{draft.connections[i].autoApprovedTools.append(name)}
 }
 func setNoteScope(_ scope:String){guard ["selected","library"].contains(scope),let i=draft.connections.firstIndex(where:{$0.id=="tormie-cards"})else{return};draft.connections[i].scope=scope}
 func setCollectionSave(_ enabled:Bool){guard let i=draft.connections.firstIndex(where:{$0.id=="tormie-cards"})else{return};draft.connections[i].allowCollectionSave=enabled}
 func setSkill(_ skill:CapabilitySkill,enabled:Bool){draft.skills.removeAll{$0.id==skill.id};if enabled{draft.skills.append(CapabilitySkillSelection(id:skill.id,version:skill.version))}}
 func addSkill(name:String,description:String,instructions:String,resources:[CapabilityTextResource],key:String=UUID().uuidString)async->Bool {
  guard let client,activeOwner,!busy else{return false};let stamp=generation
  do{_=try await client.importCapabilitySkill(name:name,description:description,instructions:instructions,resources:resources,key:key);guard current(stamp)else{return false};await reload();return true}
  catch{if current(stamp){self.error="The Skill wasn’t added. Check its text and relative resource paths."};return false}
 }
 func prepareReview()throws->CapabilityReview {
  guard activeOwner,let owner,!loading,!busy,!stale else{throw WorkspaceError.server("Reload the current setup before reviewing this draft.")}
  let setup=effectiveDraft
  for selection in setup.connections{if library.connections.first(where:{$0.id==selection.id})?.isHostLocal==true && selection.allowHostLocal==true && !hostCatalogIsCurrent(connectionID:selection.id){throw WorkspaceError.server("The Mac capability catalog changed. Review its current catalog before applying unrelated edits.")};for name in selection.tools{guard let tool=library.connections.first(where:{$0.id==selection.id})?.tools.first(where:{$0.name==name}),selection.schemaHashes?[name]==tool.schemaHash else{throw WorkspaceError.server("A selected tool schema changed or has no reviewed version. Review its current definition before applying unrelated edits.")}}}
  return CapabilityReview(owner:owner.storageKey,agentID:agentID,revision:revision,workspaceRevision:workspaceRevision,mode:mode,setup:setup,catalog:library,affected:agentID==nil ? inheritingAgents:library.agents.filter{$0.id==agentID}.map(\.name))
 }
 func save(_ review:CapabilityReview)async->Bool {
  guard activeOwner,!busy,!stale,let client,let owner,owner.storageKey==review.owner,review.agentID==agentID,review.revision==revision else{return false}
  let stamp=generation;busy=true;error=nil
  defer{if current(stamp){busy=false}}
  do{
   // Review remains immutable. Recheck live revision and exact schemas before
   // sending, then the service performs its own atomic revision comparison.
   async let latestCatalog=client.capabilityLibrary()
   let latestRevision:Int
   let latestWorkspace=try await client.workspaceCapabilitySetup()
   if let id=agentID{latestRevision=try await client.agentCapabilitySetup(id).revision}else{latestRevision=latestWorkspace.revision}
   let catalog=try await latestCatalog
   var affected:[String]=[]
   if agentID==nil{
    if catalog.agents.allSatisfy({$0.mode != nil}){affected=catalog.agents.filter{$0.mode == .workspace}.map(\.name)}
    else{affected=await inheritingNames(catalog.agents,client:client)}
   }
   guard current(stamp)else{return false}
   guard latestRevision==review.revision,catalog==review.catalog,(review.mode != .workspace || latestWorkspace.revision==review.workspaceRevision),(agentID != nil || affected==review.affected) else{stale=true;error="Setup or available tools changed. Your draft is kept. Reload current setup before reviewing again.";return false}
   if let id=agentID {
    let saved=try await client.saveAgentCapabilitySetup(id,revision:review.revision,mode:review.mode,setup:review.setup,workspaceRevision:review.workspaceRevision,key:review.id.uuidString);guard current(stamp)else{return false};revision=saved.revision;mode=saved.mode;manifest=saved.manifest;draft=saved.setup
   }else{let saved=try await client.saveWorkspaceCapabilitySetup(revision:review.revision,setup:review.setup,key:review.id.uuidString);guard current(stamp)else{return false};revision=saved.revision;draft=saved.setup;workspace=saved.setup;workspaceRevision=saved.revision}
   if let refreshed=try? await client.capabilityLibrary(){guard current(stamp)else{return false};library=refreshed}
   baseline=draft;baselineMode=mode;stale=false;return true
  }catch{if current(stamp){if let request=error as? ServiceRequestError,request.status==409{stale=true};self.error=stale ? "Setup changed elsewhere. Your draft is kept. Reload current setup before reviewing.":"Saving wasn’t confirmed. Your draft is kept; refresh before trying again."};return false}
 }
}
