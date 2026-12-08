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
     if removable{Section{Button("Remove \(title.lowercased())",role:.destructive){Task{await remove()}}.disabled(model.busy)}}
    }.disabled(model.busy).navigationTitle(title).navigationBarTitleDisplayMode(.inline)
     .toolbar {
      ToolbarItem(placement:.cancellationAction){Button("Cancel"){dismiss()}.disabled(model.busy)}
      ToolbarItem(placement:.confirmationAction){Button(model.busy ? "Saving…":"Save"){Task{await save()}}.disabled(model.busy || !valid).accessibilityIdentifier("agent-editor-save")}
     }
   }.tint(liveGreen).interactiveDismissDisabled(model.busy)
    .sheet(isPresented:$chooseSource){if let store{LiveSearch(store:store,epoch:store.connectionOwnerEpoch,destination:.choose{record in
     var reference=record.reference;reference.quote=String(record.text.prefix(400))
     if !memory.sources.contains(where:{$0.contextKey==reference.contextKey})&&memory.sources.count<4{memory.sources.append(reference)}
     chooseSource=false
    })}}
  }
 }
 private var title:String {switch target{case .profile:"Agent";case .soul:"Soul";case .prompt:"Prompt";case .memory:"Memory";case .skill:"Skill";case .link:"Link";case .task:"Task";case .newAgent:"New Agent"}}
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
   Section("Identity"){TextField("Name",text:$profile.name);if !model.isRemote{TextField("A short introduction",text:$profile.tagline,axis:.vertical).lineLimit(2...4)}}
   if !model.isRemote {
   Section("Role"){TextEditor(text:$profile.role).frame(minHeight:130).accessibilityLabel("Agent role")
    .overlay(alignment:.topLeading){if profile.role.isEmpty{Text("What this agent is here to do.").foregroundStyle(.tertiary).padding(.horizontal,5).padding(.vertical,8).allowsHitTesting(false)}}}
   Section("Companion"){Picker("Appearance",selection:$profile.pose){Text("Here").tag("idle");Text("Hello").tag("wave");Text("Resting").tag("rest");Text("Thinking").tag("thinking")}}
   }
  case .soul,.prompt:
   Section{TextEditor(text:$words).frame(minHeight:280).accessibilityLabel(title).accessibilityIdentifier("agent-instruction-editor")}
   Section{Text(title=="Soul" ? "Describe this agent’s character, values and boundaries." : "Add guidance for the way this agent responds. Saved changes apply to future runs.").font(.footnote).foregroundStyle(.secondary)}
  case .memory:
   Section("Curated note"){TextField("Title",text:$memory.title);TextEditor(text:$memory.text).frame(minHeight:180).accessibilityLabel("Memory text")}
   Section{Toggle("Use in this agent’s conversations",isOn:$memory.enabled);Text("This is your curated note, separate from the original. Editing it keeps earlier space versions.").font(.footnote).foregroundStyle(.secondary)}
   Section("Original sources"){
    ForEach(memory.sources){reference in HStack{Text("Version \(reference.version)").font(.subheadline);Text(reference.quote).font(.caption).lineLimit(2);Spacer();Button("Remove",systemImage:"minus.circle"){memory.sources.removeAll{$0.contextKey==reference.contextKey}}.labelStyle(.iconOnly).frame(width:44,height:44)}}
    if store != nil{Button("Link an original",systemImage:"doc.badge.plus"){chooseSource=true}.disabled(memory.sources.count>=4)}
    if memory.sources.isEmpty{Text("Added by you. An original source is optional.").font(.footnote).foregroundStyle(.secondary)}
   }
  case .skill:
   Section{TextField("Skill name",text:$skill.name);Toggle("Enabled",isOn:$skill.enabled)}
   Section("Instructions"){TextEditor(text:$skill.instructions).frame(minHeight:240).accessibilityLabel("Skill instructions")}
   Section{Text("An instruction skill shapes replies. It does not install code, run commands or grant external tools.").font(.footnote).foregroundStyle(.secondary)}
  case .link:
   Section{TextField("Name",text:$link.label);TextField("https://",text:$link.url).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()}
   Section{Text("Use an HTTPS link without passwords or access tokens. Nothing is fetched until you open the link.").font(.footnote).foregroundStyle(.secondary)}
  case .newAgent:
   Section{TextField("Agent name",text:$words)}
   Section{Text("The new agent starts with its own empty space, instructions, Memory, Skills, tasks and conversation. Your original records remain unchanged.").font(.footnote).foregroundStyle(.secondary)}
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
 var body:some View {
  List {
   Section{Text("Your draft was kept. Compare it with the newer space before choosing a version.")}
   if let latest=model.incoming {
    Section("Your draft"){AgentSpaceSummary(document:model.document)}
    Section("On the service · v\(latest.version)"){AgentSpaceSummary(document:latest)}
    Section{Button("Use latest version"){Task{await model.useLatest()}};Button("Keep my draft for the next save"){Task{await model.rebaseDraft()}}}
   }
  }.navigationTitle("Review changes")
 }
}
struct AgentSpaceSummary:View {
 let document:AgentSpaceDocument
 var body:some View {
  Text(document.profile.name).font(.headline)
  if !document.profile.role.isEmpty{Text(document.profile.role)}
  if !document.soul.isEmpty{Text("Soul").font(.caption.weight(.medium));Text(document.soul).textSelection(.enabled)}
  if !document.prompt.isEmpty{Text("Prompt").font(.caption.weight(.medium));Text(document.prompt).textSelection(.enabled)}
  ForEach(document.memory){item in VStack(alignment:.leading,spacing:5){Text(item.title.isEmpty ? "Memory":item.title).font(.subheadline.weight(.medium));Text(item.text)}}
  ForEach(document.skills){item in VStack(alignment:.leading,spacing:5){Text(item.name).font(.subheadline.weight(.medium));Text(item.instructions)}}
  ForEach(document.links){Text($0.label+" · "+$0.url).font(.footnote).textSelection(.enabled)}
 }
}
struct AgentSpaceVersions:View {
 @Bindable var model:AgentSpaceModel
 @State private var selected=0
 @State private var snapshot:AgentSpaceDocument?
 @State private var failure:String?
 var body:some View {
  List {
   Section{Picker("Version",selection:$selected){ForEach((max(1,model.baseline.version-49)...max(1,model.baseline.version)).reversed(),id:\.self){Text("v\($0)").tag($0)}}}
   if let snapshot{Section{AgentSpaceSummary(document:snapshot)}}
   if let failure{Text(failure).foregroundStyle(.secondary)}
  }.navigationTitle("Space history")
   .task{selected=max(1,model.baseline.version)}
   .task(id:selected){guard selected>0,model.baseline.version>0,let client=model.client else{return};do{snapshot=try await client.agentSpaceVersion(selected,agentID:model.agentID).space;failure=nil}catch{failure="This version couldn’t be opened."}}
 }
}
