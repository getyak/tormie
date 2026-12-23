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
 @FocusState private var focused:Bool
 @Environment(\.dynamicTypeSize) private var typeSize
 @Environment(\.interfaceLanguage) private var language
 private var bound:Bool{model.isCurrent(store.setupAssistantContext)}
 var body:some View {
  if bound {
   VStack(alignment:.leading,spacing:8) {
    HStack{Text(language.text(typeSize.isAccessibilitySize ? .iosCapabilitySetup : .iosSetup)).font(.subheadline.weight(.medium));Spacer();Button{model.retire()}label:{Text(language.text(.settingsClose)).font(.subheadline).frame(minHeight:44).contentShape(Rectangle())}}
    HStack(alignment:.bottom,spacing:8) {
     TextField(language.text(.iosSetupHelpPrompt),text:$model.goal,prompt:Text(language.text(.iosSetupHelpPrompt)).foregroundColor(liveInk.opacity(0.65)),axis:.vertical).lineLimit(1...(typeSize.isAccessibilitySize ? 2:4))
      .focused($focused).frame(minHeight:44).fixedSize(horizontal:false,vertical:true).layoutPriority(1)
      .contentShape(Rectangle()).simultaneousGesture(TapGesture().onEnded{focused=true})
      .accessibilityIdentifier("setup-goal")
     Button{submit()}label:{Image(systemName:"arrow.up").font(.body.weight(.semibold)).frame(width:44,height:44).background(liveGreen,in:Circle()).foregroundStyle(Color(.systemBackground))}
      .disabled(model.busy || model.goal.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty).accessibilityLabel(language.text(.iosSetupSuggest)).accessibilityIdentifier("setup-submit")
    }.padding(10).background(livePaper,in:RoundedRectangle(cornerRadius:24)).overlay{RoundedRectangle(cornerRadius:24).strokeBorder(liveInk.opacity(0.08))}
    Text(language.text(.iosSetupAiScope)).font(.caption).foregroundStyle(liveInk.opacity(0.65))
   }.foregroundStyle(liveInk).tint(liveGreen).padding(.horizontal,16)
  }
 }
 private func submit() {
  focused=false
  let context=store.setupAssistantContext
  model.submit(client:store.client,supported:store.config?.capabilities.setupSuggestions==true,aiEnabled:store.config?.capabilities.ai==true,consented:store.aiProcessingAllowed,language:language,isCurrent:{store.setupAssistantContext==context})
 }
}

struct SetupAssistantConversation:View {
 let store:WorkspaceStore
 @Bindable var model:SetupAssistantModel
 @State private var adjusting:SetupProposal?
 @Environment(\.interfaceLanguage) private var language
 @State private var connections=false
 private var bound:Bool{model.isCurrent(store.setupAssistantContext)}
 var body:some View {
  if bound {
   VStack(alignment:.leading,spacing:16) {
    Text(language.text(.iosSetupTemporary)).font(.caption).foregroundStyle(liveInk.opacity(0.65))
    if let goal=model.submittedGoal {
     HStack{Spacer(minLength:24);Text(goal).padding(14).background(liveGreen.opacity(0.09),in:RoundedRectangle(cornerRadius:18))}
    }else{
     Text(language.text(.iosSetupIntro).replacingOccurrences(of: "{name}", with: store.selectedConversationAgentName)).font(.body)
    }
    if model.busy{HStack(spacing:8){ProgressView();Text(language.text(.iosSetupChecking)).font(.subheadline).foregroundStyle(liveInk.opacity(0.65))}}
    if let error=model.error {
     Text(language.workspaceMessageText(error)).font(.subheadline).foregroundStyle(liveInk.opacity(0.65))
     HStack{Button{store.requestedProcessingPrivacy=true}label:{Text(language.text(.iosSetupPrivacySettings)).font(.subheadline).frame(minHeight:44).contentShape(Rectangle())};Button{connections=true}label:{Text(language.text(.iosSetupChooseManually)).font(.subheadline).frame(minHeight:44).contentShape(Rectangle())}}
    }
    if let proposal=model.proposal,proposal.context==store.setupAssistantContext {
     VStack(alignment:.leading,spacing:12) {
      Text(language.text(.iosSetupSuggested)).font(.headline)
      Text(proposal.suggestion.summary).font(.subheadline).fixedSize(horizontal:false,vertical:true)
      Text(language.text(.iosSetupForAgent).replacingOccurrences(of: "{name}", with: store.selectedConversationAgentName)).font(.caption).foregroundStyle(liveInk.opacity(0.65))
      ForEach(proposal.suggestion.setup.connections,id:\.id){selected in
       VStack(alignment:.leading,spacing:3){Text(proposal.catalog.connections.first{$0.id==selected.id}?.name ?? selected.id).font(.subheadline.weight(.medium));Text(language.text(selected.tools.count==1 ? .iosSetupProposedTool : .iosSetupProposedTools).replacingOccurrences(of: "{count}", with: String(selected.tools.count))+(selected.id=="tormie-cards" ? "":" · "+language.text(.iosSetupConfirmExternal))).font(.caption).foregroundStyle(liveInk.opacity(0.65)).fixedSize(horizontal:false,vertical:true)
        DisclosureGroup(language.text(.iosCapabilityToolDetails)){ForEach(selected.tools,id:\.self){name in Text(name).font(.caption.monospaced()).foregroundStyle(liveInk.opacity(0.65))}}.font(.caption)
        if selected.id=="tormie-cards"{Text(language.text(.iosSetupNewNoteAccess)).font(.caption).foregroundStyle(liveInk.opacity(0.65)).fixedSize(horizontal:false,vertical:true)}
       }
      }
      ForEach(proposal.suggestion.setup.skills,id:\.id){selected in Text((proposal.catalog.skills.first{$0.id==selected.id && $0.version==selected.version}?.name ?? selected.id)+" "+language.text(.iosSetupSkillVersion).replacingOccurrences(of: "{version}", with: String(selected.version))).font(.subheadline)}
      ForEach(proposal.suggestion.presets){preset in
       VStack(alignment:.leading,spacing:3){Text((proposal.presets.first{$0.id==preset.id}?.name ?? preset.id)+" · "+language.text(.iosSetupNeedsConnection)).font(.subheadline.weight(.medium));Text(preset.reason).font(.caption).foregroundStyle(liveInk.opacity(0.65))}
      }
      Text(language.text(.iosSetupExistingAccess)).font(.caption).foregroundStyle(liveInk.opacity(0.65)).fixedSize(horizontal:false,vertical:true)
      if !proposal.suggestion.setup.connections.isEmpty || !proposal.suggestion.setup.skills.isEmpty {
       HStack{Button{adjusting=proposal}label:{Text(language.text(.iosSetupAdjust)).frame(minHeight:44).contentShape(Rectangle())};Spacer();Button{adjusting=proposal}label:{Text(language.text(.iosCapabilityReviewSetup)).fontWeight(.medium).frame(minHeight:44).contentShape(Rectangle())}}
      }
      if !proposal.suggestion.presets.isEmpty{Button{connections=true}label:{Text(language.text(.iosSetupConnectApps)).frame(minHeight:44).contentShape(Rectangle())}}
     }.padding(16).background(livePaper,in:RoundedRectangle(cornerRadius:18)).overlay{RoundedRectangle(cornerRadius:18).strokeBorder(liveInk.opacity(0.07))}.accessibilityElement(children:.contain).accessibilityIdentifier("setup-suggestion-card")
    }
   }.foregroundStyle(liveInk).tint(liveGreen).frame(maxWidth:.infinity,alignment:.leading)
    .sheet(item:$adjusting){proposal in NavigationStack{CapabilitySettingsView(store:store,agentID:proposal.context.agentID,proposal:proposal).environment(\.closeSettings,{adjusting=nil})}}
    .sheet(isPresented:$connections){NavigationStack{ConnectAppsView(store:store).environment(\.closeSettings,{connections=false})}}
    .onChange(of:store.setupAssistantContext){_,_ in adjusting=nil;connections=false}
  }
 }
}
