import SwiftUI

extension WorkspaceStore {
 var setupAssistantContext:SetupAssistantContext? {
  guard let owner=identity,let epoch=connectionOwnerEpoch else{return nil}
  return SetupAssistantContext(owner:owner.storageKey,epoch:epoch,agentID:selectedConversationAgentID)
 }
}

struct SetupAssistantComposer:View {
 let store:WorkspaceStore
 @Bindable var model:SetupAssistantModel
 private var bound:Bool{model.isCurrent(store.setupAssistantContext)}
 var body:some View {
  if bound {
   VStack(alignment:.leading,spacing:8) {
    HStack{Text("Set up with Tormie").font(.subheadline.weight(.medium));Spacer();Button("Close"){model.retire()}.font(.subheadline).frame(minHeight:44)}
    HStack(alignment:.bottom,spacing:8) {
     TextField("What would you like help with?",text:$model.goal,axis:.vertical).lineLimit(1...4)
      .accessibilityIdentifier("setup-goal")
     Button{submit()}label:{Image(systemName:"arrow.up").font(.body.weight(.semibold)).frame(width:44,height:44).background(liveGreen,in:Circle()).foregroundStyle(.white)}
      .disabled(model.busy || model.goal.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty).accessibilityLabel("Suggest setup").accessibilityIdentifier("setup-submit")
    }.padding(10).background(.white,in:RoundedRectangle(cornerRadius:24)).overlay{RoundedRectangle(cornerRadius:24).strokeBorder(liveInk.opacity(0.08))}
    Text("Uses your goal and available apps, tools and Skills. Your notes and unsent message stay here.").font(.caption).foregroundStyle(.secondary)
   }.padding(.horizontal,16)
  }
 }
 private func submit() {
  let context=store.setupAssistantContext
  model.submit(client:store.client,supported:store.config?.capabilities.setupSuggestions==true,aiEnabled:store.config?.capabilities.ai==true,consented:store.aiProcessingAllowed,isCurrent:{store.setupAssistantContext==context})
 }
}

struct SetupAssistantConversation:View {
 let store:WorkspaceStore
 @Bindable var model:SetupAssistantModel
 @State private var adjusting:SetupProposal?
 @State private var connections=false
 private var bound:Bool{model.isCurrent(store.setupAssistantContext)}
 var body:some View {
  if bound {
   VStack(alignment:.leading,spacing:16) {
    Text("Temporary setup · not saved to your conversation").font(.caption).foregroundStyle(.secondary)
    if let goal=model.submittedGoal {
     HStack{Spacer(minLength:24);Text(goal).padding(14).background(liveGreen.opacity(0.09),in:RoundedRectangle(cornerRadius:18))}
    }else{
     Text("Tell me what you’d like to do. I’ll suggest available apps, exact tools and Skills for \(store.selectedConversationAgentName).").font(.body)
    }
    if model.busy{HStack(spacing:8){ProgressView();Text("Checking available setup…").font(.subheadline).foregroundStyle(.secondary)}}
    if let error=model.error {
     Text(error).font(.subheadline).foregroundStyle(.secondary)
     HStack{Button("Privacy settings"){store.requestedProcessingPrivacy=true};Button("Choose manually"){connections=true}}.font(.subheadline)
    }
    if let proposal=model.proposal,proposal.context==store.setupAssistantContext {
     VStack(alignment:.leading,spacing:12) {
      Text("Suggested setup").font(.headline)
      Text(proposal.suggestion.summary).font(.subheadline)
      Text("For "+store.selectedConversationAgentName).font(.caption).foregroundStyle(.secondary)
      ForEach(proposal.suggestion.setup.connections,id:\.id){selected in
       VStack(alignment:.leading,spacing:3){Text(proposal.catalog.connections.first{$0.id==selected.id}?.name ?? selected.id).font(.subheadline.weight(.medium));Text("\(selected.tools.count) proposed tools · confirmation before external calls").font(.caption).foregroundStyle(.secondary)
        DisclosureGroup("Tool details"){ForEach(selected.tools,id:\.self){name in Text(name).font(.caption.monospaced()).foregroundStyle(.secondary)}}.font(.caption)
        if selected.id=="tormie-cards"{Text("New note access: selected sources only · collection saving off").font(.caption).foregroundStyle(.secondary)}
       }
      }
      ForEach(proposal.suggestion.setup.skills,id:\.id){selected in Text((proposal.catalog.skills.first{$0.id==selected.id && $0.version==selected.version}?.name ?? selected.id)+" · version \(selected.version)").font(.subheadline)}
      ForEach(proposal.suggestion.presets){preset in
       VStack(alignment:.leading,spacing:3){Text((proposal.presets.first{$0.id==preset.id}?.name ?? preset.id)+" · needs connection").font(.subheadline.weight(.medium));Text(preset.reason).font(.caption).foregroundStyle(.secondary)}
      }
      Text("Existing access is kept. New external tools require confirmation. Nothing changes until you review and apply.").font(.caption).foregroundStyle(.secondary)
      if !proposal.suggestion.setup.connections.isEmpty || !proposal.suggestion.setup.skills.isEmpty {
       HStack{Button("Adjust"){adjusting=proposal};Spacer();Button("Review setup"){adjusting=proposal}.fontWeight(.medium)}.frame(minHeight:44)
      }
      if !proposal.suggestion.presets.isEmpty{Button("Connect apps"){connections=true}.frame(minHeight:44)}
     }.padding(16).background(.white,in:RoundedRectangle(cornerRadius:18)).overlay{RoundedRectangle(cornerRadius:18).strokeBorder(liveInk.opacity(0.07))}.accessibilityElement(children:.contain).accessibilityIdentifier("setup-suggestion-card")
    }
   }.frame(maxWidth:.infinity,alignment:.leading)
    .sheet(item:$adjusting){proposal in NavigationStack{CapabilitySettingsView(store:store,agentID:proposal.context.agentID,proposal:proposal).environment(\.closeSettings,{adjusting=nil})}}
    .sheet(isPresented:$connections){NavigationStack{ConnectAppsView(store:store).environment(\.closeSettings,{connections=false})}}
    .onChange(of:store.setupAssistantContext){_,_ in adjusting=nil;connections=false}
  }
 }
}
