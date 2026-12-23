import SwiftUI

struct CapabilitySettingsView:View {
 @Environment(\.interfaceLanguage) private var language
 let store:WorkspaceStore
 var agentID:String?=nil
 var proposal:SetupProposal?=nil
 var appPresets:[String:String]=[:]
 @State private var appliedProposal:UUID?
 @State private var model=CapabilitySetupModel()
 @State private var review:CapabilityReview?
 @State private var addingLink=false
 @State private var addingSkill=false
 @State private var saved=false
 @Environment(\.scenePhase) private var phase
 private var editable:Bool{agentID==nil || model.mode == .custom}
 var body:some View {
  List {
   Section {
    Text(agentID == nil ? language.text(.iosCapabilitySharedDefaults) : language.text(.iosCapabilityAccessForAgent))
     .font(.subheadline.weight(.medium))
    if agentID != nil {
     Picker(language.text(.iosCapabilitySetup),selection:$model.mode){ForEach(CapabilityMode.allCases,id:\.self){Text($0.localizedLabel(language:language)).tag($0)}}
      .accessibilityIdentifier("capability-mode")
     Text(model.effectiveDraft.localizedSummary(language:language)).font(.subheadline).foregroundStyle(.secondary)
     if model.mode == .workspace{NavigationLink(language.text(.iosCapabilityReviewWorkspaceSetup)){CapabilitySettingsView(store:store)}}
     if model.mode == .none{Text(language.text(.iosCapabilityNoneNote)).font(.footnote).foregroundStyle(.secondary)}
    }else{
     Text(language.text(.iosCapabilitySharedNote)).font(.subheadline).foregroundStyle(.secondary)
     if model.revision==0{Text(language.text(.iosCapabilityNoWorkspaceSetup)).font(.footnote).foregroundStyle(.secondary)}
    }
   }
   if model.loading{Section{ProgressView(language.text(.iosCapabilityCheckingSetup))}}
   if let error=model.error {
    Section {Text(language.workspaceMessageText(language.capabilitySetupErrorText(error))).font(.footnote).foregroundStyle(.secondary)
     Button(model.stale ? language.text(.iosCapabilityReloadSetup):language.text(.iosCardRetry)){Task{await model.reload(discardDraft:model.stale)}}
    }
   }
   if model.mode != .none || agentID==nil {
    Section(language.text(.agentConnections)) {
     ForEach(model.library.connections){connection in
      NavigationLink {
       CapabilityConnectionEditor(model:model,connection:connection,editable:editable)
      }label:{
       HStack(spacing:12){
        ConnectAppMark(name:connection.name,presetID:appPresets[connection.id] ?? (connection.id=="tormie-cards" ? "tormie-notes":connection.id=="account-conversations" ? "account-conversations":nil))
        VStack(alignment:.leading,spacing:5){Text(connection.name);Text(connectionDetail(connection)).font(.caption).foregroundStyle(.secondary)}
       }
      }
     }
     ForEach(model.effectiveDraft.connections.filter{selection in !model.library.connections.contains{$0.id==selection.id}},id:\.id){selection in
      VStack(alignment:.leading,spacing:6){Text(language.text(.iosCapabilityUnavailableConnection));Text(language.text(.iosCapabilityUnavailableSelectionNote)).font(.caption).foregroundStyle(.secondary);Button(language.text(.iosCapabilityRemoveSelectedAccess),role:.destructive){model.draft.connections.removeAll{$0.id==selection.id}}.disabled(!editable)}
     }
     NavigationLink(language.text(.iosCapabilityManageRemoteServices)){AccountConnectionsLibraryView(store:store)}.accessibilityIdentifier("capability-manage-connections")
    }
    Section(language.text(.iosSpaceSkills)) {
     ForEach(model.library.skills,id:\.versionKey){skill in
      Toggle(isOn:Binding(get:{model.effectiveDraft.skills.contains{$0.id==skill.id && $0.version==skill.version}},set:{model.setSkill(skill,enabled:$0)})){
       CapabilitySkillLabel(skill:skill,reasons:skill.unavailableReasons(setup:model.effectiveDraft,connections:model.library.connections,language:language))
      }.disabled(!editable)
     }
     ForEach(model.effectiveDraft.skills.filter{selection in !model.library.skills.contains{$0.id==selection.id && $0.version==selection.version}},id:\.id){selection in
      VStack(alignment:.leading,spacing:5){Text(language.text(.iosCapabilityPinnedSkill).replacingOccurrences(of:"{version}",with:String(selection.version)));Text(language.text(.iosCapabilityPinnedSkillNote)).font(.caption).foregroundStyle(.secondary);if editable{Button(language.text(.iosCapabilityRemoveSelectedVersion)){model.draft.skills.removeAll{$0.id==selection.id}}}}
     }
     if model.library.skills.isEmpty{Text(language.text(.iosCapabilitySkillsEmpty)).font(.footnote).foregroundStyle(.secondary)}
     Button(language.text(.iosCapabilityAddSkill),systemImage:"plus"){addingSkill=true}.disabled(model.client==nil).accessibilityIdentifier("capability-add-skill")
    }
    Section {
     ForEach(model.effectiveDraft.links){link in
      VStack(alignment:.leading,spacing:5){Text(link.label);Text(link.url).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)}
       .swipeActions{if editable{Button(language.text(.captureRemove),role:.destructive){model.draft.links.removeAll{$0.id==link.id}}}}
     }
     Button(language.text(.iosCapabilityAddReferenceLink),systemImage:"plus"){addingLink=true}.disabled(!editable)
    }header:{Text(language.text(.iosCapabilityReferenceLinks))}footer:{Text(language.text(.iosCapabilityReferenceLinksNote))}
   }
   if let unavailable=model.manifest?.unavailable,!unavailable.isEmpty {
    Section(language.text(.iosCapabilityUnavailableCapabilities)){ForEach(Array(unavailable.enumerated()),id:\.offset){_,item in Text(item.localizedDisplay(language:language)).font(.footnote).foregroundStyle(.secondary)}}
   }
   Section {
    Button(language.text(.iosCapabilityReviewChanges)){do{review=try model.prepareReview();saved=false}catch{model.error=error.localizedDescription}}
     .disabled(model.loading || model.busy || model.stale || !model.dirty).accessibilityIdentifier("capability-review")
    if saved{Text(language.text(.iosCapabilitySetupSaved)).font(.footnote).foregroundStyle(.secondary)}
   }
  }.navigationTitle(agentID==nil ? language.text(.iosCapabilitySharedSetup):language.text(.iosCapabilityAgentAccess)).navigationBarTitleDisplayMode(.inline).settingsDone()
   .disabled(model.busy)
   .refreshable{await model.reload()}
   .sheet(item:$review){item in CapabilityReviewSheet(model:model,review:item,onSaved:{saved=true})}
   .sheet(isPresented:$addingLink){CapabilityLinkForm{model.draft.links.append($0)}}
   .sheet(isPresented:$addingSkill){CapabilitySkillForm(model:model)}
   .task(id:(store.connectionOwnerEpoch?.uuidString ?? "")+":"+(agentID ?? "workspace")){
    review=nil
    let workspace=store,owner=store.identity,epoch=store.connectionOwnerEpoch,expectedAgent=proposal?.context.agentID
    await model.activate(owner:owner,client:store.client,agentID:agentID,ownerEpoch:epoch,ownerIsCurrent:{[weak workspace] in
     guard let workspace,owner != nil,epoch != nil,workspace.identity==owner,workspace.connectionOwnerEpoch==epoch else{return false}
     return expectedAgent==nil || workspace.selectedConversationAgentID==expectedAgent
    })
    guard let proposal,appliedProposal != proposal.id else{return}
    guard store.connectionOwnerEpoch==proposal.context.epoch,store.selectedConversationAgentID==proposal.context.agentID else{model.error="This setup belongs to an earlier account session or Agent. Ask for a fresh suggestion.";return}
    do{try model.applySuggestion(proposal);appliedProposal=proposal.id}catch{model.error=error.localizedDescription}
   }
   .onChange(of:store.selectedConversationAgentID){_,next in if let proposal,next != proposal.context.agentID{review=nil;model.deactivate()}}
   .onChange(of:store.connectionOwnerEpoch){_,_ in review=nil;model.deactivate()}
   .onChange(of:phase){_,next in if next == .active{Task{await model.reload()}}}
 }
 private func connectionDetail(_ connection:CapabilityConnection)->String {
  let selected=model.effectiveDraft.connections.first{$0.id==connection.id}
  let status=(model.manifest?.connections.first{$0.id==connection.id} ?? connection).localizedAvailabilityLabel(language:language)
  return language.text(.iosCapabilityToolsCount)
   .replacingOccurrences(of:"{selected}",with:String(selected?.tools.count ?? 0))
   .replacingOccurrences(of:"{total}",with:String(connection.tools.count))
   .replacingOccurrences(of:"{status}",with:status)
 }
}
private struct CapabilitySkillLabel:View {
 @Environment(\.interfaceLanguage) private var language
 let skill:CapabilitySkill
 let reasons:[String]
 var body:some View {
  VStack(alignment:.leading,spacing:5) {
   HStack(spacing:12){ConnectAppMark(name:skill.name,skill:true);Text(skill.name)}
   Text(language.text(.iosCapabilityVersionResources).replacingOccurrences(of:"{version}",with:String(skill.version)).replacingOccurrences(of:"{count}",with:String(skill.resources.count))).font(.caption).foregroundStyle(.secondary)
   if let description=skill.description,!description.isEmpty{Text(description).font(.caption).foregroundStyle(.secondary)}
   if skill.requires?.isEmpty==false{Text(language.text(.iosCapabilitySkillRequiresNote)).font(.caption).foregroundStyle(.secondary)}
   ForEach(reasons,id:\.self){reason in Text(reason).font(.caption).foregroundStyle(.secondary)}
  }
 }
}
private struct CapabilityConnectionEditor:View {
 @Environment(\.interfaceLanguage) private var language
 @Bindable var model:CapabilitySetupModel
 let connection:CapabilityConnection
 let editable:Bool
 private var runtimeConnection:CapabilityConnection{model.manifest?.connections.first{$0.id==connection.id} ?? connection}
 private var selected:CapabilitySelection?{model.effectiveDraft.connections.first{$0.id==connection.id}}
 var body:some View {
  Form {
   Section {Text(runtimeConnection.localizedAvailabilityLabel(language:language)).font(.subheadline);if connection.metadataOnly==true && runtimeConnection.executionReady != true{Text(language.text(.iosCapabilityLocalChoicesNote)).font(.footnote).foregroundStyle(.secondary)};if !editable{Text(language.text(.iosCapabilityCustomToEdit)).font(.footnote).foregroundStyle(.secondary)}}
   if connection.isHostLocal {
    Section(language.text(.iosCapabilityLocalCapabilities)) {
     Toggle(language.text(.iosCapabilityUseMacLocal),isOn:Binding(get:{selected?.allowHostLocal==true},set:{model.setHostLocal(connectionID:connection.id,enabled:$0)})).disabled(!editable).accessibilityIdentifier("capability-host-local")
     Text(language.text(.iosCapabilityUseMacLocalNote)).font(.footnote).foregroundStyle(.secondary)
     if selected?.allowHostLocal==true && !model.hostCatalogIsCurrent(connectionID:connection.id){
      Text(language.text(.iosCapabilityMacCatalogChanged)).font(.footnote).foregroundStyle(.secondary)
      DisclosureGroup(language.text(.iosCapabilityCurrentLocalCatalog)) {ForEach(connection.tools){tool in VStack(alignment:.leading){Text(tool.name);Text(language.text(.iosCapabilityToolVersion).replacingOccurrences(of:"{version}",with:String(tool.schemaHash.prefix(16)))).font(.caption.monospaced())}}}
      Button(language.text(.iosCapabilityApproveLocalCatalog)){model.approveHostCatalog(connectionID:connection.id)}.disabled(!editable)
     }
    }
   }
   if connection.id=="tormie-cards",selected?.tools.isEmpty==false {
    Section(language.text(.iosCapabilityNoteAccess)) {
     Picker(language.text(.iosCapabilityScope),selection:Binding(get:{selected?.scope ?? "selected"},set:{model.setNoteScope($0)})){Text(language.text(.iosCapabilitySelectedSources)).tag("selected");Text(language.text(.iosCapabilityYourNoteLibrary)).tag("library")}.disabled(!editable)
     Text(selected?.scope=="library" ? language.text(.iosCapabilityScopeLibraryNote):language.text(.iosCapabilityScopeSelectedNote)).font(.footnote).foregroundStyle(.secondary)
     Toggle(language.text(.iosCapabilityAllowCollectionSave),isOn:Binding(get:{selected?.allowCollectionSave==true},set:{model.setCollectionSave($0)})).disabled(!editable)
     Text(language.text(.iosCapabilityCollectionSaveNote)).font(.footnote).foregroundStyle(.secondary)
    }
   }
   ForEach((selected?.tools ?? []).filter{name in !connection.tools.contains{$0.name==name}},id:\.self){name in
    Section {Text(name);Text(language.text(.iosCapabilityToolUnavailable)).font(.footnote).foregroundStyle(.secondary);Button(language.text(.iosCapabilityRemoveSelectedTool),role:.destructive){model.setTool(connectionID:connection.id,name:name,enabled:false)}.disabled(!editable)}
   }
   ForEach(connection.tools){tool in
    Section {
     Toggle(tool.name,isOn:Binding(get:{selected?.tools.contains(tool.name)==true},set:{model.setTool(connectionID:connection.id,name:tool.name,enabled:$0)})).disabled(!editable || (!model.canSelectTools(connectionID:connection.id) && selected?.tools.contains(tool.name) != true))
     if let description=tool.description{Text(description).font(.footnote).foregroundStyle(.secondary)}
     if selected?.tools.contains(tool.name)==true {
      if !model.selectedSchemaIsCurrent(connectionID:connection.id,name:tool.name){
       Text(language.text(.iosCapabilitySchemaChanged)).font(.footnote).foregroundStyle(.secondary)
       if let schema=tool.inputSchema{DisclosureGroup(language.text(.iosCapabilityReviewDefinition)){Text(schema.pretty).font(.caption.monospaced()).textSelection(.enabled)}}
       Button(connection.isHostLocal ? language.text(.iosCapabilityApproveToolVersion):language.text(.iosCapabilityApproveSchema)){model.approveCurrentSchema(connectionID:connection.id,name:tool.name)}.disabled(!editable || !model.canSelectTools(connectionID:connection.id) || (!connection.isHostLocal && tool.inputSchema==nil))
       Text(language.text(.iosCapabilityApproveSchemaNote)).font(.caption).foregroundStyle(.secondary)
      }
      if connection.isHostLocal{Text(language.text(.iosCapabilityLocalToolNote)).font(.footnote).foregroundStyle(.secondary)}else if tool.requiresConfirmation==true{Text(language.text(.iosCapabilityConfirmationRequired)).font(.footnote).foregroundStyle(.secondary)}else{
       Toggle(language.text(.iosCapabilityRunAutomatically),isOn:Binding(get:{selected?.autoApprovedTools.contains(tool.name)==true},set:{model.setAutomatic(connectionID:connection.id,name:tool.name,enabled:$0)})).disabled(!editable || !connection.canExecute || !model.selectedSchemaIsCurrent(connectionID:connection.id,name:tool.name))
       Text(language.text(.iosCapabilityAutoCallNote)).font(.caption).foregroundStyle(.secondary)
      }
     }
     DisclosureGroup(language.text(.iosCapabilityToolDetails)){Text(language.text(.iosCapabilitySchemaHash).replacingOccurrences(of:"{hash}",with:String(tool.schemaHash.prefix(16)))).font(.caption.monospaced()).textSelection(.enabled)}
    }
   }
  }.navigationTitle(connection.name).navigationBarTitleDisplayMode(.inline).settingsDone()
 }
}
private struct CapabilityReviewSheet:View {
 @Environment(\.interfaceLanguage) private var language
 @Bindable var model:CapabilitySetupModel
 let review:CapabilityReview
 var onSaved:()->Void
 @Environment(\.dismiss) private var dismiss
 var body:some View {
  NavigationStack {
   List {
    Section(review.localizedTarget(language:language)){Text(review.agentID==nil ? language.text(.iosCapabilityWorkspaceDefaults):review.mode.localizedLabel(language:language));Text(review.setup.localizedSummary(language:language)).font(.subheadline);Text(language.text(.iosCapabilityRevision).replacingOccurrences(of:"{from}",with:String(review.revision)).replacingOccurrences(of:"{to}",with:String(review.revision+1))).font(.caption).foregroundStyle(.secondary)}
    Section(language.text(.agentConnections)){ForEach(review.setup.connections,id:\.id){selection in
     VStack(alignment:.leading,spacing:6){Text(review.catalog.connections.first{$0.id==selection.id}?.name ?? selection.id).font(.headline)
      if selection.id=="tormie-cards"{Text(selection.scope=="library" ? language.text(.iosCapabilityYourNoteLibrary):language.text(.iosCapabilitySelectedSourcesOnly)).font(.subheadline)}
      ForEach(selection.tools,id:\.self){name in Text(name+" · "+(selection.autoApprovedTools.contains(name) ? language.text(.iosCapabilityAutomatic):language.text(.iosCapabilityAskEachCall))).font(.caption)}
      if selection.allowCollectionSave==true{Text(language.text(.iosCapabilityCollectionReview)).font(.caption)}
     }
    }}
    Section(language.text(.iosSpaceSkills)){ForEach(review.setup.skills,id:\.id){skill in
     let name=review.catalog.skills.first{$0.id==skill.id}?.name ?? language.text(.iosCapabilityPinnedSkillFallback)
     Text(language.text(.iosCapabilityNameVersion).replacingOccurrences(of:"{name}",with:name).replacingOccurrences(of:"{version}",with:String(skill.version)))
    }}
    Section(language.text(.iosCapabilityReferenceLinks)){ForEach(review.setup.links){link in VStack(alignment:.leading){Text(link.label);Text(link.url).font(.caption).foregroundStyle(.secondary)}}}
    Section(review.agentID==nil ? language.text(.iosCapabilityAgentsUsingWorkspace):language.text(.iosCapabilityAffectedAgent)){
     if review.affected.isEmpty{Text(language.text(.iosCapabilityNoAffected)).foregroundStyle(.secondary)}
     ForEach(review.affected,id:\.self){Text($0)}
     Text(language.text(.iosCapabilityAffectedNote)).font(.footnote).foregroundStyle(.secondary)
    }
    if let error=model.error{Section{Text(language.workspaceMessageText(language.capabilitySetupErrorText(error))).foregroundStyle(.secondary)}}
   }.navigationTitle(language.text(.iosCapabilityReviewSetup)).navigationBarTitleDisplayMode(.inline)
    .toolbar{ToolbarItem(placement:.cancellationAction){Button(language.text(.iosCancel)){dismiss()}.disabled(model.busy)};ToolbarItem(placement:.confirmationAction){Button(model.busy ? language.text(.iosSpaceSaving):language.text(.notesApply)){Task{if await model.save(review){onSaved();dismiss()}}}.disabled(model.busy || model.stale).accessibilityIdentifier("capability-apply")}}
  }.interactiveDismissDisabled(model.busy)
 }
}
private struct CapabilityLinkForm:View {
 @Environment(\.interfaceLanguage) private var language
 var onAdd:(CapabilityReferenceLink)->Void
 @State private var label=""
 @State private var address=""
 @State private var error:String?
 @Environment(\.dismiss) private var dismiss
 var body:some View {NavigationStack{Form{TextField(language.text(.agentName),text:$label);TextField("https://example.com/reference",text:$address).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled();if let error{Text(error).foregroundStyle(.secondary)}}.navigationTitle(language.text(.iosCapabilityReferenceLink)).toolbar{ToolbarItem(placement:.cancellationAction){Button(language.text(.iosCancel)){dismiss()}};ToolbarItem(placement:.confirmationAction){Button(language.text(.iosCapabilityAdd)){do{onAdd(try CapabilityReferenceLink.validated(label:label,url:address));dismiss()}catch{self.error=language.text(.iosCapabilityReferenceInvalid)}}}}}}
}
private struct CapabilitySkillForm:View {
 @Environment(\.interfaceLanguage) private var language
 @Bindable var model:CapabilitySetupModel
 @State private var name=""
 @State private var description=""
 @State private var instructions=""
 @State private var resourcePath=""
 @State private var resourceText=""
 @State private var resources:[CapabilityTextResource]=[]
 @State private var importKey=UUID().uuidString
 @State private var busy=false
 @State private var error:String?
 @Environment(\.dismiss) private var dismiss
 var body:some View {
  NavigationStack{Form{
   Section(language.text(.iosCapabilitySkillSection)){TextField(language.text(.agentName),text:$name);TextField(language.text(.iosCapabilityDescription),text:$description);TextEditor(text:$instructions).frame(minHeight:160).accessibilityLabel(language.text(.iosCapabilitySkillInstructions))}
   Section(language.text(.iosCapabilityTextResources)){
    ForEach(Array(resources.enumerated()),id:\.offset){_,resource in Text(resource.path)}
    TextField("references/guide.txt",text:$resourcePath).textInputAutocapitalization(.never).autocorrectionDisabled()
    TextEditor(text:$resourceText).frame(minHeight:90).accessibilityLabel(language.text(.iosCapabilityResourceText))
    Button(language.text(.iosCapabilityAddTextResource)){resources.append(CapabilityTextResource(path:resourcePath,text:resourceText));resourcePath="";resourceText=""}.disabled(resourcePath.isEmpty || resourceText.isEmpty)
    Text(language.text(.iosCapabilityResourcesNote)).font(.footnote).foregroundStyle(.secondary)
   }
   if let error{Section{Text(language.capabilitySetupErrorText(error)).foregroundStyle(.secondary)}}
  }.navigationTitle(language.text(.iosCapabilityAddSkill)).toolbar{ToolbarItem(placement:.cancellationAction){Button(language.text(.iosCancel)){dismiss()}.disabled(busy)};ToolbarItem(placement:.confirmationAction){Button(busy ? language.text(.iosCapabilityAdding):language.text(.iosCapabilityAdd)){Task{busy=true;if await model.addSkill(name:name,description:description,instructions:instructions,resources:resources,key:importKey){dismiss()}else{self.error=model.error ?? "The Skill wasn’t added. Check its text and relative resource paths."};busy=false}}.disabled(busy || name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || instructions.isEmpty || !resourcePath.isEmpty || !resourceText.isEmpty)}}}
 }
}
