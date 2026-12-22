import SwiftUI

struct CapabilitySettingsView:View {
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
    Text(agentID == nil ? "Shared defaults · Opt-in Agents" : "Access for this Agent")
     .font(.subheadline.weight(.medium))
    if agentID != nil {
     Picker("Setup",selection:$model.mode){ForEach(CapabilityMode.allCases,id:\.self){Text($0.label).tag($0)}}
      .accessibilityIdentifier("capability-mode")
     Text(model.effectiveDraft.summary).font(.subheadline).foregroundStyle(.secondary)
     if model.mode == .workspace{NavigationLink("Review workspace setup"){CapabilitySettingsView(store:store)}}
     if model.mode == .none{Text("This Agent receives the conversation and explicitly shared references. No additional tools or portable Skills are selected.").font(.footnote).foregroundStyle(.secondary)}
    }else{
     Text("Choose shared tools and Skills. Only Agents set to use workspace defaults inherit this setup; Custom and conversation-only choices stay independent.").font(.subheadline).foregroundStyle(.secondary)
     if model.revision==0{Text("No workspace setup has been applied. Existing Agent permissions stay separate.").font(.footnote).foregroundStyle(.secondary)}
    }
   }
   if model.loading{Section{ProgressView("Checking setup…")}}
   if let error=model.error {
    Section {Text(error).font(.footnote).foregroundStyle(.secondary)
     Button(model.stale ? "Reload current setup":"Retry"){Task{await model.reload(discardDraft:model.stale)}}
    }
   }
   if model.mode != .none || agentID==nil {
    Section("Connections") {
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
      VStack(alignment:.leading,spacing:6){Text("Unavailable connection");Text("Its existing selection is kept until you remove it.").font(.caption).foregroundStyle(.secondary);Button("Remove selected access",role:.destructive){model.draft.connections.removeAll{$0.id==selection.id}}.disabled(!editable)}
     }
     NavigationLink("Manage remote services"){AccountConnectionsLibraryView(store:store)}.accessibilityIdentifier("capability-manage-connections")
    }
    Section("Skills") {
     ForEach(model.library.skills,id:\.versionKey){skill in
      Toggle(isOn:Binding(get:{model.effectiveDraft.skills.contains{$0.id==skill.id && $0.version==skill.version}},set:{model.setSkill(skill,enabled:$0)})){
       CapabilitySkillLabel(skill:skill,reasons:skill.unavailableReasons(setup:model.effectiveDraft,connections:model.library.connections))
      }.disabled(!editable)
     }
     ForEach(model.effectiveDraft.skills.filter{selection in !model.library.skills.contains{$0.id==selection.id && $0.version==selection.version}},id:\.id){selection in
      VStack(alignment:.leading,spacing:5){Text("Pinned Skill · version \(selection.version)");Text("A newer library version does not replace this selection automatically.").font(.caption).foregroundStyle(.secondary);if editable{Button("Remove selected version"){model.draft.skills.removeAll{$0.id==selection.id}}}}
     }
     if model.library.skills.isEmpty{Text("Add instructions and optional text resources, then select an exact version.").font(.footnote).foregroundStyle(.secondary)}
     Button("Add Skill",systemImage:"plus"){addingSkill=true}.disabled(model.client==nil).accessibilityIdentifier("capability-add-skill")
    }
    Section {
     ForEach(model.effectiveDraft.links){link in
      VStack(alignment:.leading,spacing:5){Text(link.label);Text(link.url).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)}
       .swipeActions{if editable{Button("Remove",role:.destructive){model.draft.links.removeAll{$0.id==link.id}}}}
     }
     Button("Add reference link",systemImage:"plus"){addingLink=true}.disabled(!editable)
    }header:{Text("Reference links")}footer:{Text("Saving a link does not connect a service or allow browsing. Fetching a page requires a selected network tool.")}
   }
   if let unavailable=model.manifest?.unavailable,!unavailable.isEmpty {
    Section("Unavailable capabilities"){ForEach(Array(unavailable.enumerated()),id:\.offset){_,item in Text(item.display).font(.footnote).foregroundStyle(.secondary)}}
   }
   Section {
    Button("Review changes"){do{review=try model.prepareReview();saved=false}catch{model.error=error.localizedDescription}}
     .disabled(model.loading || model.busy || model.stale || !model.dirty).accessibilityIdentifier("capability-review")
    if saved{Text("Setup saved. New sends use the current selection.").font(.footnote).foregroundStyle(.secondary)}
   }
  }.navigationTitle(agentID==nil ? "Shared setup":"Agent access").navigationBarTitleDisplayMode(.inline).settingsDone()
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
  let status=(model.manifest?.connections.first{$0.id==connection.id} ?? connection).availabilityLabel
  return "\(selected?.tools.count ?? 0) of \(connection.tools.count) tools · "+status
 }
}
private struct CapabilitySkillLabel:View {
 let skill:CapabilitySkill
 let reasons:[String]
 var body:some View {
  VStack(alignment:.leading,spacing:5) {
   HStack(spacing:12){ConnectAppMark(name:skill.name,skill:true);Text(skill.name)}
   Text("Version \(skill.version) · \(skill.resources.count) resources").font(.caption).foregroundStyle(.secondary)
   if let description=skill.description,!description.isEmpty{Text(description).font(.caption).foregroundStyle(.secondary)}
   if skill.requires?.isEmpty==false{Text("Selecting this Skill does not enable its required tools.").font(.caption).foregroundStyle(.secondary)}
   ForEach(reasons,id:\.self){reason in Text(reason).font(.caption).foregroundStyle(.secondary)}
  }
 }
}
private struct CapabilityConnectionEditor:View {
 @Bindable var model:CapabilitySetupModel
 let connection:CapabilityConnection
 let editable:Bool
 private var runtimeConnection:CapabilityConnection{model.manifest?.connections.first{$0.id==connection.id} ?? connection}
 private var selected:CapabilitySelection?{model.effectiveDraft.connections.first{$0.id==connection.id}}
 var body:some View {
  Form {
   Section {Text(runtimeConnection.availabilityLabel).font(.subheadline);if connection.metadataOnly==true && runtimeConnection.executionReady != true{Text("These local choices are retained. Execution requires its Mac and a supported adapter; this screen cannot enable a runner.").font(.footnote).foregroundStyle(.secondary)};if !editable{Text("Change this Agent to Custom to edit its selection.").font(.footnote).foregroundStyle(.secondary)}}
   if connection.isHostLocal {
    Section("Local capabilities") {
     Toggle("Use this Mac’s local capabilities",isOn:Binding(get:{selected?.allowHostLocal==true},set:{model.setHostLocal(connectionID:connection.id,enabled:$0)})).disabled(!editable).accessibilityIdentifier("capability-host-local")
     Text("This option does not select any tool. Choose exact tools below. Turning it off removes this setup’s selected local tools. Execution requires the matching Mac contact, installation and current catalog; cloud Agents still require a Mac.").font(.footnote).foregroundStyle(.secondary)
     if selected?.allowHostLocal==true && !model.hostCatalogIsCurrent(connectionID:connection.id){
      Text("The saved Mac catalog changed. Local selections are kept until you review its current version.").font(.footnote).foregroundStyle(.secondary)
      DisclosureGroup("Current local catalog") {ForEach(connection.tools){tool in VStack(alignment:.leading){Text(tool.name);Text("Tool version: "+String(tool.schemaHash.prefix(16))).font(.caption.monospaced())}}}
      Button("Approve current local catalog"){model.approveHostCatalog(connectionID:connection.id)}.disabled(!editable)
     }
    }
   }
   if connection.id=="tormie-cards",selected?.tools.isEmpty==false {
    Section("Note access") {
     Picker("Scope",selection:Binding(get:{selected?.scope ?? "selected"},set:{model.setNoteScope($0)})){Text("Selected sources").tag("selected");Text("Your note library").tag("library")}.disabled(!editable)
     Text(selected?.scope=="library" ? "Selected read tools can retrieve current, visible notes. Retrieved text enters this Agent’s configured model context.":"Only explicitly shared source versions are available. This does not cover the note library.").font(.footnote).foregroundStyle(.secondary)
     Toggle("Allow collection saves",isOn:Binding(get:{selected?.allowCollectionSave==true},set:{model.setCollectionSave($0)})).disabled(!editable)
     Text("Every collection save still requires exact-content review.").font(.footnote).foregroundStyle(.secondary)
    }
   }
   ForEach((selected?.tools ?? []).filter{name in !connection.tools.contains{$0.name==name}},id:\.self){name in
    Section {Text(name);Text("This selected tool is unavailable. Remove its old access before applying other changes.").font(.footnote).foregroundStyle(.secondary);Button("Remove selected tool",role:.destructive){model.setTool(connectionID:connection.id,name:name,enabled:false)}.disabled(!editable)}
   }
   ForEach(connection.tools){tool in
    Section {
     Toggle(tool.name,isOn:Binding(get:{selected?.tools.contains(tool.name)==true},set:{model.setTool(connectionID:connection.id,name:tool.name,enabled:$0)})).disabled(!editable || (!model.canSelectTools(connectionID:connection.id) && selected?.tools.contains(tool.name) != true))
     if let description=tool.description{Text(description).font(.footnote).foregroundStyle(.secondary)}
     if selected?.tools.contains(tool.name)==true {
      if !model.selectedSchemaIsCurrent(connectionID:connection.id,name:tool.name){
       Text("The saved tool schema changed or has not been reviewed.").font(.footnote).foregroundStyle(.secondary)
       if let schema=tool.inputSchema{DisclosureGroup("Review current definition"){Text(schema.pretty).font(.caption.monospaced()).textSelection(.enabled)}}
       Button(connection.isHostLocal ? "Approve current tool version":"Approve current schema"){model.approveCurrentSchema(connectionID:connection.id,name:tool.name)}.disabled(!editable || !model.canSelectTools(connectionID:connection.id) || (!connection.isHostLocal && tool.inputSchema==nil))
       Text("Approving a changed schema clears its automatic-call choice.").font(.caption).foregroundStyle(.secondary)
      }
      if connection.isHostLocal{Text("Local tool definitions stay on their Mac. That host verifies the selected version before any reviewed call.").font(.footnote).foregroundStyle(.secondary)}else if tool.requiresConfirmation==true{Text("Exact-call confirmation is always required.").font(.footnote).foregroundStyle(.secondary)}else{
       Toggle("Run automatically",isOn:Binding(get:{selected?.autoApprovedTools.contains(tool.name)==true},set:{model.setAutomatic(connectionID:connection.id,name:tool.name,enabled:$0)})).disabled(!editable || !connection.canExecute || !model.selectedSchemaIsCurrent(connectionID:connection.id,name:tool.name))
       Text("When off, Tormie asks before each call.").font(.caption).foregroundStyle(.secondary)
      }
     }
     DisclosureGroup("Tool details"){Text("Schema hash: "+String(tool.schemaHash.prefix(16))).font(.caption.monospaced()).textSelection(.enabled)}
    }
   }
  }.navigationTitle(connection.name).navigationBarTitleDisplayMode(.inline).settingsDone()
 }
}
private struct CapabilityReviewSheet:View {
 @Bindable var model:CapabilitySetupModel
 let review:CapabilityReview
 var onSaved:()->Void
 @Environment(\.dismiss) private var dismiss
 var body:some View {
  NavigationStack {
   List {
    Section(review.target){Text(review.agentID==nil ? "Workspace defaults":review.mode.label);Text(review.setup.summary).font(.subheadline);Text("Revision \(review.revision) → \(review.revision+1)").font(.caption).foregroundStyle(.secondary)}
    Section("Connections"){ForEach(review.setup.connections,id:\.id){selection in
     VStack(alignment:.leading,spacing:6){Text(review.catalog.connections.first{$0.id==selection.id}?.name ?? selection.id).font(.headline)
      if selection.id=="tormie-cards"{Text(selection.scope=="library" ? "Your note library":"Selected sources only").font(.subheadline)}
      ForEach(selection.tools,id:\.self){name in Text(name+" · "+(selection.autoApprovedTools.contains(name) ? "Automatic":"Ask each call")).font(.caption)}
      if selection.allowCollectionSave==true{Text("Collection saves require exact review.").font(.caption)}
     }
    }}
    Section("Skills"){ForEach(review.setup.skills,id:\.id){skill in Text((review.catalog.skills.first{$0.id==skill.id}?.name ?? "Pinned Skill")+" · version \(skill.version)")}}
    Section("Reference links"){ForEach(review.setup.links){link in VStack(alignment:.leading){Text(link.label);Text(link.url).font(.caption).foregroundStyle(.secondary)}}}
    Section(review.agentID==nil ? "Agents using workspace setup":"Affected Agent"){
     if review.affected.isEmpty{Text("No Agents currently use these workspace defaults.").foregroundStyle(.secondary)}
     ForEach(review.affected,id:\.self){Text($0)}
     Text("Retrieved text is sent to the selected Agents’ configured model providers. Changes apply on their next send. Existing messages and sources stay in place.").font(.footnote).foregroundStyle(.secondary)
    }
    if let error=model.error{Section{Text(error).foregroundStyle(.secondary)}}
   }.navigationTitle("Review setup").navigationBarTitleDisplayMode(.inline)
    .toolbar{ToolbarItem(placement:.cancellationAction){Button("Cancel"){dismiss()}.disabled(model.busy)};ToolbarItem(placement:.confirmationAction){Button(model.busy ? "Saving…":"Apply"){Task{if await model.save(review){onSaved();dismiss()}}}.disabled(model.busy || model.stale).accessibilityIdentifier("capability-apply")}}
  }.interactiveDismissDisabled(model.busy)
 }
}
private struct CapabilityLinkForm:View {
 var onAdd:(CapabilityReferenceLink)->Void
 @State private var label=""
 @State private var address=""
 @State private var error:String?
 @Environment(\.dismiss) private var dismiss
 var body:some View {NavigationStack{Form{TextField("Name",text:$label);TextField("https://example.com/reference",text:$address).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled();if let error{Text(error).foregroundStyle(.secondary)}}.navigationTitle("Reference link").toolbar{ToolbarItem(placement:.cancellationAction){Button("Cancel"){dismiss()}};ToolbarItem(placement:.confirmationAction){Button("Add"){do{onAdd(try CapabilityReferenceLink.validated(label:label,url:address));dismiss()}catch{self.error=error.localizedDescription}}}}}}
}
private struct CapabilitySkillForm:View {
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
   Section("Skill"){TextField("Name",text:$name);TextField("Description",text:$description);TextEditor(text:$instructions).frame(minHeight:160).accessibilityLabel("Skill instructions")}
   Section("Text resources"){
    ForEach(Array(resources.enumerated()),id:\.offset){_,resource in Text(resource.path)}
    TextField("references/guide.txt",text:$resourcePath).textInputAutocapitalization(.never).autocorrectionDisabled()
    TextEditor(text:$resourceText).frame(minHeight:90).accessibilityLabel("Resource text")
    Button("Add text resource"){resources.append(CapabilityTextResource(path:resourcePath,text:resourceText));resourcePath="";resourceText=""}.disabled(resourcePath.isEmpty || resourceText.isEmpty)
    Text("Include every referenced text file. Missing files leave the Skill incomplete. Scripts require a separately supported local runner.").font(.footnote).foregroundStyle(.secondary)
   }
   if let error{Section{Text(error).foregroundStyle(.secondary)}}
  }.navigationTitle("Add Skill").toolbar{ToolbarItem(placement:.cancellationAction){Button("Cancel"){dismiss()}.disabled(busy)};ToolbarItem(placement:.confirmationAction){Button(busy ? "Adding…":"Add"){Task{busy=true;if await model.addSkill(name:name,description:description,instructions:instructions,resources:resources,key:importKey){dismiss()}else{self.error=model.error ?? "The Skill wasn’t added. Check its text and relative resource paths."};busy=false}}.disabled(busy || name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || instructions.isEmpty || !resourcePath.isEmpty || !resourceText.isEmpty)}}}
 }
}
