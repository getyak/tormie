import SwiftUI

struct AgentSpaceEditorSheet:View {
 let target:AgentSpaceEditor
 @Bindable var model:AgentSpaceModel
 let store:WorkspaceStore?
 var onCreated:(String)->Void
 @State private var profile:AgentSpaceProfile
 @State private var words:String
 @State private var memory:AgentSpaceMemory
 @State private var skill:AgentSpaceSkill
 @State private var link:AgentSpaceLink
 @State private var newAgentID=UUID().uuidString.lowercased()
 @State private var chooseSource=false
 @Environment(\.dismiss) private var dismiss
 @Environment(\.interfaceLanguage) private var language
 init(target:AgentSpaceEditor,model:AgentSpaceModel,store:WorkspaceStore?,onCreated:@escaping(String)->Void){
  self.target=target;self.model=model;self.store=store;self.onCreated=onCreated
  _profile=State(initialValue:model.document.profile)
  _words=State(initialValue:{switch target{case .soul:model.document.soul;case .prompt:model.document.prompt;default:""}}())
  _memory=State(initialValue:{if case .memory(let x)=target{return x};return AgentSpaceMemory()}())
  _skill=State(initialValue:{if case .skill(let x)=target{return x};return AgentSpaceSkill()}())
  _link=State(initialValue:{if case .link(let x)=target{return x};return AgentSpaceLink()}())
 }
 var body:some View {
  if case .task(let draft)=target {AgentTaskEditor(model:model,initial:draft)}
  else {
   NavigationStack {
    Form {
     fields
     if let error=model.error{Section{Text(error).font(.footnote).foregroundStyle(.red)}}
     if removable{Section{Button(language.text(.captureRemoveName).replacingOccurrences(of:"{name}",with:localizedTitle(language).lowercased()),role:.destructive){Task{await remove()}}.disabled(model.busy)}}
    }.disabled(model.busy).navigationTitle(localizedTitle(language)).navigationBarTitleDisplayMode(.inline)
     .toolbar {
      ToolbarItem(placement:.cancellationAction){Button(language.text(.iosCancel)){dismiss()}.disabled(model.busy)}
      ToolbarItem(placement:.confirmationAction){Button(language.text(model.busy ? .iosSpaceSaving : .iosSave)){Task{await save()}}.disabled(model.busy || !valid).accessibilityIdentifier("agent-editor-save")}
     }
   }.tint(liveGreen).interactiveDismissDisabled(model.busy)
    .sheet(isPresented:$chooseSource){if let store{LiveSearch(store:store,epoch:store.connectionOwnerEpoch,destination:.choose{record in
     var reference=record.reference;reference.quote=String(record.text.prefix(400))
     if !memory.sources.contains(where:{$0.contextKey==reference.contextKey})&&memory.sources.count<4{memory.sources.append(reference)}
     chooseSource=false
    })}}
  }
 }
 private func localizedTitle(_ language:InterfaceLanguage)->String {switch target{case .profile:language.text(.iosCapabilityAgentFallback);case .soul:language.text(.iosSpaceSoul);case .prompt:language.text(.iosSpacePrompt);case .memory:language.text(.iosSpaceMemory);case .skill:language.text(.iosCapabilitySkillSection);case .link:language.text(.iosSpaceLinkFallback);case .task:language.text(.captureTask);case .newAgent:language.text(.iosSpaceNewAgent)}}
 private var valid:Bool {switch target{
 case .profile:return !profile.name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty
 case .memory:return !memory.text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty
 case .skill:return !skill.name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && !skill.instructions.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty
 case .link:return AgentSpaceLink.allowed(link.url)
 case .newAgent:return !words.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty
 default:return true}}
 private var removable:Bool {switch target{case .memory(let x):model.document.memory.contains{$0.id==x.id};case .skill(let x):model.document.skills.contains{$0.id==x.id};case .link(let x):model.document.links.contains{$0.id==x.id};default:false}}
 @ViewBuilder private var fields:some View {
  switch target {
  case .profile:
   Section(language.text(.agentIdentity)){TextField(language.text(.agentName),text:$profile.name);if !model.isRemote{TextField(language.text(.iosEditorShortIntro),text:$profile.tagline,axis:.vertical).lineLimit(2...4)}}
   if !model.isRemote {
   Section(language.text(.agentRole)){TextEditor(text:$profile.role).frame(minHeight:130).accessibilityLabel(language.text(.iosEditorAgentRole))
    .overlay(alignment:.topLeading){if profile.role.isEmpty{Text(language.text(.iosEditorRolePlaceholder)).foregroundStyle(.tertiary).padding(.horizontal,5).padding(.vertical,8).allowsHitTesting(false)}}}
   Section(language.text(.iosEditorCompanion)){Picker(language.text(.iosEditorAppearance),selection:$profile.pose){Text(language.text(.iosEditorPoseHere)).tag("idle");Text(language.text(.iosEditorPoseHello)).tag("wave");Text(language.text(.iosEditorPoseResting)).tag("rest");Text(language.text(.agentPoseThinking)).tag("thinking")}}
   }
  case .soul:
   Section{TextEditor(text:$words).frame(minHeight:280).accessibilityLabel(localizedTitle(language)).accessibilityIdentifier("agent-instruction-editor")}
   Section{Text(language.text(.iosEditorSoulHint)).font(.footnote).foregroundStyle(.secondary)}
  case .prompt:
   Section{TextEditor(text:$words).frame(minHeight:280).accessibilityLabel(localizedTitle(language)).accessibilityIdentifier("agent-instruction-editor")}
   Section{Text(language.text(.iosEditorPromptHint)).font(.footnote).foregroundStyle(.secondary)}
  case .memory:
   Section(language.text(.iosEditorCuratedNote)){TextField(language.text(.iosEditorTitle),text:$memory.title);TextEditor(text:$memory.text).frame(minHeight:180).accessibilityLabel(language.text(.agentMemoryText))}
   Section{Toggle(language.text(.iosEditorUseInConversations),isOn:$memory.enabled);Text(language.text(.iosEditorCuratedNoteHint)).font(.footnote).foregroundStyle(.secondary)}
   Section(language.text(.iosEditorOriginalSources)){
    ForEach(memory.sources){reference in HStack{Text(language.text(.iosEditorVersionNumber).replacingOccurrences(of:"{version}",with:String(reference.version))).font(.subheadline);Text(reference.quote).font(.caption).lineLimit(2);Spacer();Button(language.text(.captureRemove),systemImage:"minus.circle"){memory.sources.removeAll{$0.contextKey==reference.contextKey}}.labelStyle(.iconOnly).frame(width:44,height:44)}}
    if store != nil{Button(language.text(.iosEditorLinkOriginal),systemImage:"doc.badge.plus"){chooseSource=true}.disabled(memory.sources.count>=4)}
    if memory.sources.isEmpty{Text(language.text(.iosEditorSourceOptional)).font(.footnote).foregroundStyle(.secondary)}
   }
  case .skill:
   Section{TextField(language.text(.agentSkillName),text:$skill.name);Toggle(language.text(.agentEnabled),isOn:$skill.enabled)}
   Section(language.text(.agentInstructions)){TextEditor(text:$skill.instructions).frame(minHeight:240).accessibilityLabel(language.text(.iosCapabilitySkillInstructions))}
   Section{Text(language.text(.iosEditorSkillHint)).font(.footnote).foregroundStyle(.secondary)}
  case .link:
   Section{TextField(language.text(.agentName),text:$link.label);TextField("https://",text:$link.url).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()}
   Section{Text(language.text(.iosEditorLinkHint)).font(.footnote).foregroundStyle(.secondary)}
  case .newAgent:
   Section{TextField(language.text(.iosEditorAgentName),text:$words)}
   Section{Text(language.text(.iosEditorNewAgentHint)).font(.footnote).foregroundStyle(.secondary)}
  case .task: EmptyView()
  }
 }
 private func save()async {
  if case .newAgent=target{if let id=await model.createAgent(name:words,id:newAgentID){onCreated(id);dismiss()};return}
  var value=model.document
  switch target {
  case .profile:value.profile=profile
  case .soul:value.soul=words
  case .prompt:value.prompt=words
  case .memory:replace(&value.memory,memory)
  case .skill:replace(&value.skills,skill)
  case .link:replace(&value.links,link)
  default:break
  }
  if await model.commit(value){dismiss()}
 }
 private func replace<T:Identifiable>(_ values:inout[T],_ value:T)where T.ID==String{if let index=values.firstIndex(where:{$0.id==value.id}){values[index]=value}else{values.append(value)}}
 private func remove()async {
  var value=model.document
  switch target{case .memory(let x):value.memory.removeAll{$0.id==x.id};case .skill(let x):value.skills.removeAll{$0.id==x.id};case .link(let x):value.links.removeAll{$0.id==x.id};default:return}
  if await model.commit(value){dismiss()}
 }
}

struct AgentSpaceConflict:View {
 @Bindable var model:AgentSpaceModel
 @Environment(\.interfaceLanguage) private var language
 var body:some View {
  List {
   Section{Text(language.text(.iosEditorDraftKept))}
   if let latest=model.incoming {
    Section(language.text(.iosEditorYourDraft)){AgentSpaceSummary(document:model.document)}
    Section(language.text(.iosEditorServiceVersion).replacingOccurrences(of:"{version}",with:String(latest.version))){AgentSpaceSummary(document:latest)}
    Section{Button(language.text(.iosEditorUseLatest)){Task{await model.useLatest()}};Button(language.text(.iosEditorKeepDraft)){Task{await model.rebaseDraft()}}}
   }
  }.navigationTitle(language.text(.iosCapabilityReviewChanges))
 }
}
struct AgentSpaceSummary:View {
 let document:AgentSpaceDocument
 @Environment(\.interfaceLanguage) private var language
 var body:some View {
  Text(document.profile.name).font(.headline)
  if !document.profile.role.isEmpty{Text(document.profile.role)}
  if !document.soul.isEmpty{Text(language.text(.iosSpaceSoul)).font(.caption.weight(.medium));Text(document.soul).textSelection(.enabled)}
  if !document.prompt.isEmpty{Text(language.text(.iosSpacePrompt)).font(.caption.weight(.medium));Text(document.prompt).textSelection(.enabled)}
  ForEach(document.memory){item in VStack(alignment:.leading,spacing:5){Text(item.title.isEmpty ? language.text(.iosSpaceMemory):item.title).font(.subheadline.weight(.medium));Text(item.text)}}
  ForEach(document.skills){item in VStack(alignment:.leading,spacing:5){Text(item.name).font(.subheadline.weight(.medium));Text(item.instructions)}}
  ForEach(document.links){Text($0.label+" · "+$0.url).font(.footnote).textSelection(.enabled)}
 }
}
struct AgentSpaceVersions:View {
 @Bindable var model:AgentSpaceModel
 @State private var selected=0
 @State private var snapshot:AgentSpaceDocument?
 @State private var failure:String?
 @Environment(\.interfaceLanguage) private var language
 var body:some View {
  List {
   Section{Picker(language.text(.iosHelpVersion),selection:$selected){ForEach((max(1,model.baseline.version-49)...max(1,model.baseline.version)).reversed(),id:\.self){Text("v\($0)").tag($0)}}}
   if let snapshot{Section{AgentSpaceSummary(document:snapshot)}}
   if let failure{Text(failure).foregroundStyle(.secondary)}
  }.navigationTitle(language.text(.iosEditorSpaceHistory))
   .task{selected=max(1,model.baseline.version)}
   .task(id:selected){guard selected>0,model.baseline.version>0,let client=model.client else{return};do{snapshot=try await client.agentSpaceVersion(selected,agentID:model.agentID).space;failure=nil}catch{failure=language.text(.iosEditorVersionUnavailable)}}
 }
}
