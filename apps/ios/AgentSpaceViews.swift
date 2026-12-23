import SwiftUI
import UIKit


private enum AgentSpaceSection: CaseIterable {
 case overview, connections, activity

 var title: InterfaceMessage {
  switch self {
  case .overview: .iosSpaceOverview
  case .connections: .iosSpaceTools
  case .activity: .iosSpaceActivity
  }
 }
}
enum AgentSpaceEditor:Identifiable {
 case profile,soul,prompt,memory(AgentSpaceMemory),skill(AgentSpaceSkill),link(AgentSpaceLink),task(AgentTaskDraft),newAgent
 var id:String {
  switch self {case .profile:"profile";case .soul:"soul";case .prompt:"prompt";case .newAgent:"new-agent";case .memory(let x):"memory:"+x.id;case .skill(let x):"skill:"+x.id;case .link(let x):"link:"+x.id;case .task(let x):"task:"+x.id}
 }
}

struct TormieAgentSpace:View {
 @Bindable var store:WorkspaceStore
 var agentID:String="tormie"
 var body:some View {
  AgentSpaceWorkspace(store:store,initialAgentID:agentID).id((store.identity?.storageKey ?? "signed-out")+":"+agentID)
 }
}

private struct AgentSpaceWorkspace:View {
 @Bindable var store:WorkspaceStore
 @State private var model=AgentSpaceModel()
 @State private var agentID="tormie"
 @State private var section=AgentSpaceSection.overview
 @State private var editor:AgentSpaceEditor?
 @State private var overviewDocument: AgentOverviewDocument?
 @Environment(\.dismiss) private var dismiss
 @Environment(\.interfaceLanguage) private var language
 @Environment(\.dynamicTypeSize) private var typeSize
 @ScaledMetric(relativeTo:.body) private var readingSize=16.0
 init(store:WorkspaceStore,initialAgentID:String){self.store=store;_agentID=State(initialValue:initialAgentID)}
 var body:some View {
  NavigationStack {
   ScrollView {
    VStack(spacing:16) {
     if store.conversationAgents.count > 1 {
      roster
     }
     hero.disabled(contentUnavailable)
     if typeSize.isAccessibilitySize {
      sections.pickerStyle(.menu).labelsHidden().frame(maxWidth: .infinity, minHeight: 44)
       .background(livePaper, in: RoundedRectangle(cornerRadius: 16))
     } else {
      sections.pickerStyle(.segmented)
     }
     status
     switch section {
     case .overview: overview.disabled(contentUnavailable)
     case .connections: connections.disabled(contentUnavailable)
     case .activity:
      if isTormie && store.onboarding.progress?.proactive != nil {
       NavigationLink { TormieAgenda(store: store) } label: {
        Label(language.text(.agendaTitle), systemImage: "calendar.badge.clock")
         .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
       }.accessibilityIdentifier("proactive-agenda")
      }
      if isRemoteSpace {Text(language.text(.iosSpaceRemoteTasksNote)).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth:.infinity,alignment:.leading)}
      else{AgentSpaceActivity(store:store,model:model,onEdit:{editor = .task($0)}).disabled(contentUnavailable)}
     }
    }.disabled(model.busy).padding(.horizontal,20).padding(.top,12).padding(.bottom,32).frame(maxWidth:720)
     .frame(maxWidth:.infinity)
   }.background(notesCanvas).navigationTitle(language.text(.iosAgent)).navigationBarTitleDisplayMode(.inline)
    .toolbar {
     ToolbarItem(placement:.topBarLeading){WorkspaceCloseButton { dismiss() }.disabled(model.busy)}
     ToolbarItem(placement:.topBarTrailing){Button(language.text(.iosSpaceNewAgent),systemImage:"plus"){editor = .newAgent}.labelStyle(.iconOnly).disabled(model.busy)}
    }
    .sheet(item:$editor){target in
     AgentSpaceEditorSheet(target:target,model:model,store:store,onCreated:{agentID=$0}).environment(\.dynamicTypeSize,typeSize)
    }
    .sheet(item: $overviewDocument) { document in
     if let client = store.client, let owner = store.connectionOwnerEpoch {
      let selected = agentID
      let memoryFallback = document == .memory && !isRemoteSpace && !safeMemoryFileEdits
        ? AgentMemoryList(store: store, model: model) : nil
      AgentOverviewDocumentEditor(client: client, agentID: selected, document: document,
       allowsEditing: document != .memory || safeMemoryFileEdits, memoryFallback: memoryFallback,
       isCurrent: { store.connectionOwnerEpoch == owner && agentID == selected },
       didSave: {
        if store.connectionOwnerEpoch == owner && model.agentID == selected { await model.reload() }
       })
        .environment(\.dynamicTypeSize, typeSize)
     }
    }
    .safeAreaInset(edge:.bottom){continueAction}
    .refreshable{await model.reload();await store.refreshConversationAgents()}
    .interactiveDismissDisabled(model.busy)
  }.tint(liveGreen)
   .onChange(of:model.tasks.compactMap(\.card)){_,_ in store.reconcileScheduleCards(model)}
   .task(id:(store.identity?.storageKey ?? "")+":"+agentID){await model.activate(owner:store.identity,client:store.client,agentID:agentID)}
   .task(id: agentID) {
    if agentID == "tormie", store.config?.capabilities.onboarding == true {
     await store.onboarding.load(available: true, resolveEntry: false)
    }
   }
   .task {
    while !Task.isCancelled {
     store.updateConversationPresence();await store.refreshConversationAgents()
     if model.isRemote && model.pendingUpdate?.awaitingAcknowledgement == true && !model.busy {await model.reload()}
     do{try await Task.sleep(for:.seconds(8))}catch{return}
    }
   }
   .onDisappear{model.deactivate()}
 }
 private var sections: some View {
  Picker(language.text(.iosSpaceSection), selection: $section) {
   ForEach(AgentSpaceSection.allCases, id: \.self) { Text(language.text($0.title)).tag($0) }
  }.accessibilityIdentifier("agent-space-sections")
 }

 private var isTormie: Bool { agentID == "tormie" && !isRemoteSpace }
 private var isRemoteSpace:Bool {inspectedAgent?.isMac == true || model.isRemote}
 private var canOpenMarkdownDocuments: Bool {
  store.config?.capabilities.agentMarkdownWorkspace == true && store.client != nil && store.connectionOwnerEpoch != nil
 }
 private var safeMemoryFileEdits: Bool { store.config?.capabilities.agentMarkdownMemorySafeEdits == true }
 private var contentUnavailable:Bool {model.loading || model.busy || (!model.hasLocalCopy && !model.serviceAvailable)}
 private var inspectedAgent:AgentIdentity? {store.conversationAgents.first{$0.id==agentID}}
 private var inspectedName:String {model.hasLocalCopy || model.serviceAvailable ? model.document.profile.name : inspectedAgent?.name ?? language.text(.iosCapabilityAgentFallback)}
 private var inspectedAvailability:ConversationAgentAvailability {inspectedAgent.map(store.conversationAvailability) ?? .unavailable}
 private var roster:some View {
  ScrollView(.horizontal) {
   HStack(alignment:.top,spacing:10) {
    ForEach(store.conversationAgents){agent in
     AgentSpaceRosterItem(agent:agent,availability:store.conversationAvailability(agent),selected:agent.id==agentID) {agentID=agent.id;section = .overview}
      .disabled(model.busy)
    }
   }.padding(.vertical,4)
  }.contentMargins(.all,0,for:.scrollContent)
   .scrollIndicators(.hidden).fixedSize(horizontal:false,vertical:true)
   .accessibilityIdentifier("agent-space-roster")
 }
 private var continueAction:some View {
  VStack(spacing:8) {
   Button {
    Task{if await store.selectConversationAgent(agentID){dismiss()}}
   } label: {
    HStack(spacing: 8) {
     Text(language.text(.iosSpaceContinue).replacingOccurrences(of: "{name}", with: inspectedName)).font(.body.weight(.semibold)).multilineTextAlignment(.center)
     Image(systemName: "arrow.right").accessibilityHidden(true)
    }.padding(.horizontal, 16).padding(.vertical, 8)
     .frame(maxWidth: .infinity, minHeight: 50).foregroundStyle(Color(.systemBackground))
     .background(liveGreen, in: Capsule())
   }.buttonStyle(TormiePressStyle())
    .disabled(!inspectedAvailability.canSend || !store.canSwitchConversationAgent || model.busy || model.loading)
    .accessibilityIdentifier("agent-space-continue")
   if !inspectedAvailability.canSend {
    Text(inspectedAvailability.localizedReason(language) ?? language.text(.iosSpaceUnavailable))
     .font(.footnote).foregroundStyle(liveReadingAnnotation).multilineTextAlignment(.center)
   } else if store.conversationAgents.count > 1 {
    Text(language.text(store.config?.capabilities.sharedAgentConversation == true
      ? .iosSpaceKeepHere : .iosSpaceOpensExisting))
     .font(.caption).foregroundStyle(liveReadingAnnotation).multilineTextAlignment(.center)
   }
   if let error=store.conversationAgentError {Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.secondary)}
  }.padding(.horizontal,20).padding(.vertical,10).background(notesCanvas)
 }
 private var hero:some View {
  let portrait = ConversationAgentMark(agentID:agentID,name:inspectedName,kind:inspectedAgent?.kind,
    size:64,muted:inspectedAgent?.isMac == true && !inspectedAvailability.canSend)
  return Group {
   if typeSize.isAccessibilitySize {
    VStack(alignment:.leading,spacing:12) {
     HStack { portrait; Spacer(); editProfile }
     profileSummary
    }
   } else {
    HStack(spacing:14) { portrait; profileSummary; editProfile }
   }
  }.frame(maxWidth:.infinity,alignment:.leading).padding(.vertical,4)
 }
 private var profileSummary:some View {
  VStack(alignment:.leading,spacing:6) {
   Text(inspectedName).font(.title2.weight(.semibold)).textSelection(.enabled).accessibilityAddTraits(.isHeader)
   HStack(spacing: 6) {
    Circle().fill(inspectedAvailability.canSend ? liveGreen : Color.secondary)
     .frame(width: 7, height: 7).accessibilityHidden(true)
    let availability = switch inspectedAvailability {
    case .online: language.text(.prefsOnline)
    case .offline: language.text(.prefsOffline)
    default: inspectedAvailability.localizedLabel(language)
    }
    Text([availability,inspectedAgent?.hostName].compactMap{$0}.joined(separator:" · "))
     .font(.footnote.weight(.medium))
   }.foregroundStyle(inspectedAvailability.canSend ? liveGreen : liveReadingAnnotation)
   if !model.document.profile.tagline.isEmpty {
    Text(model.document.profile.tagline).font(.subheadline).foregroundStyle(liveReadingAnnotation)
   }
   if model.localizedPendingStatus(language) == nil && (model.loading || !model.serviceAvailable || isRemoteSpace || store.conversationAgents.count > 1) {
    Text(statusText).font(.caption).foregroundStyle(.secondary)
   }
  }.frame(maxWidth:.infinity,alignment:.leading).fixedSize(horizontal:false,vertical:true)
 }
 @ViewBuilder private var editProfile:some View {
  if !isRemoteSpace || model.runtime?.editableFields?.contains("profile.name") == true {
   Button { editor = .profile } label: {
    Image(systemName:"pencil").font(.body.weight(.medium))
     .frame(width:36,height:36).background(livePaper,in:Circle())
     .frame(width:44,height:44).contentShape(Rectangle())
   }.accessibilityLabel(language.text(.iosSpaceEditProfile))
  }
 }
 private var statusText:String {
  if model.loading{return language.text(.iosSpaceOpening)}
  if model.dirty{return language.text(.iosSpaceEditsLocal)}
  if model.serviceAvailable{
   let key: InterfaceMessage = model.isRemote ? .iosSpaceLastAcknowledged : .iosSpaceSharedVersion
   return language.text(key).replacingOccurrences(of: "{version}", with: String(model.baseline.version))
  }
  return language.text(model.hasLocalCopy ? .iosSpaceOnDevice : .iosSpaceNotConnected)
 }
 @ViewBuilder private var status:some View {
  if let pending=model.localizedPendingStatus(language) {Text(pending).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth:.infinity,alignment:.leading)}
  if let incoming=model.incoming {
   NavigationLink{AgentSpaceConflict(model:model)}label:{SpaceRowLabel(symbol:"arrow.triangle.2.circlepath",title:language.text(.iosSpaceReviewNewer),detail:language.text(.iosSpaceNewerService).replacingOccurrences(of:"{version}", with:String(incoming.version)))}.buttonStyle(.plain)
  } else if model.dirty && model.pendingUpdate?.awaitingAcknowledgement != true {
   VStack(alignment:.leading,spacing:8){Text(language.text(.iosSpaceUnsynced)).font(.subheadline.weight(.medium));Button(language.text(model.busy ? .iosSpaceSaving : .iosSpaceSaveAgain)){Task{_=await model.save()}}.disabled(model.busy)}
    .frame(maxWidth:.infinity,alignment:.leading).padding(14).background(Color(.secondarySystemBackground),in:RoundedRectangle(cornerRadius:14))
  }
  if let error=model.localizedError(language) {VStack(alignment:.leading,spacing:8){Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.secondary);Button(language.text(.prefsTryAgain)){Task{await model.reload()}}.font(.footnote.weight(.medium))}.frame(maxWidth:.infinity,alignment:.leading)}
 }
 private var overview:some View {
  VStack(spacing:16) {
   if isRemoteSpace {
    VStack(alignment:.leading,spacing:12) {
     HStack{Text(language.text(.agentInstructions)).font(.subheadline).foregroundStyle(.secondary);Spacer();if model.runtime?.editableFields?.contains("prompt") == true{Button(language.text(.iosRecEdit)){editor = .prompt}.frame(minHeight:44)}}
     Text(model.document.prompt.isEmpty ? language.text(.iosSpaceNoSharedInstructions):model.document.prompt).font(.system(size:readingSize)).lineSpacing(5).frame(maxWidth:.infinity,alignment:.leading).textSelection(.enabled)
     Text(language.text(.iosSpaceRemoteAckNote)).font(.footnote).foregroundStyle(.secondary)
    }
   }
   NavigationLink {
    AutomationSettings(store: store, agentID: agentID)
   } label: {
    SpaceRowLabel(symbol:"clock.arrow.circlepath",title:language.text(.settingsCapture),
                  detail:isRemoteSpace ? language.text(.autoMac) : model.scheduleSummary(language))
   }.buttonStyle(.plain).background(livePaper,in:RoundedRectangle(cornerRadius:20))
    .accessibilityIdentifier("agent-automations")
   if isTormie && store.config?.capabilities.onboarding == true {
    if store.onboarding.progress?.proactive != nil || store.onboarding.error != nil {
     VStack(alignment: .leading, spacing: 8) {
      ProactiveControls(model: store.onboarding)
      Button(language.text(.modeGuide)) {
       if canOpenMarkdownDocuments { overviewDocument = .instructions } else { editor = .prompt }
      }.font(.subheadline).frame(minHeight: 44).accessibilityIdentifier("proactive-guide")
      if let error = store.onboarding.error {
       Text(error).font(.footnote).foregroundStyle(.secondary)
       Button(language.text(.prefsTryAgain)) { Task { await store.onboarding.load(available: true, resolveEntry: false) } }
        .disabled(store.onboarding.loading || store.onboarding.busy)
      }
     }.padding(16).background(livePaper, in: RoundedRectangle(cornerRadius: 20))
    }
   }
   if canOpenMarkdownDocuments || !isRemoteSpace { mindCards }
   if !isRemoteSpace {
   VStack(spacing:0) {
    Button {
     if canOpenMarkdownDocuments { overviewDocument = .instructions } else { editor = .prompt }
    } label: { SpaceRowLabel(symbol:"text.alignleft",title:language.text(.iosSpacePrompt),detail:language.text(.iosSpaceReplies)) }
    if canOpenMarkdownDocuments {
     Divider().padding(.leading,52)
     NavigationLink { AgentMemoryList(store: store, model: model) } label: {
      SpaceRowLabel(symbol: "checkmark.seal", title: language.text(.iosSpaceCurated), detail: language.text(.iosSpaceSources))
     }
    }
    Divider().padding(.leading,52)
    if store.config?.capabilities.unifiedCapabilities == true {NavigationLink{CapabilitySettingsView(store:store,agentID:agentID)}label:{SpaceRowLabel(symbol:"square.grid.2x2",title:language.text(.iosSpaceSkills),detail:language.text(.iosSpaceVersions))}}else{NavigationLink{AgentSkillList(model:model)}label:{SpaceRowLabel(symbol:"square.grid.2x2",title:language.text(.iosSpaceSkills),detail:language.text(.iosSpaceSkillsSummary).replacingOccurrences(of:"{count}",with:String(model.document.skills.filter(\.enabled).count)))}}
   }.buttonStyle(.plain).background(livePaper,in:RoundedRectangle(cornerRadius:20))
   }
   VStack(spacing: 0) {
   if store.config?.capabilities.agentMarkdownWorkspace == true, let client=store.client, let owner=store.connectionOwnerEpoch {
    let selected = agentID
    NavigationLink {
     AgentMarkdownWorkspaceView(client:client,agentID:agentID,remote:isRemoteSpace,safeMemoryFileEdits:safeMemoryFileEdits,
      prompt:model.document.prompt,soul:model.document.soul,
      runners:Dictionary(store.conversationAgents.filter{!$0.isMac}.map{($0.id,$0.name)},uniquingKeysWith:{first,_ in first}),
      isCurrent:{store.connectionOwnerEpoch==owner && agentID==selected})
      .id(owner.uuidString+":"+agentID)
      .onDisappear {
       Task {
        if store.connectionOwnerEpoch == owner && model.agentID == selected { await model.reload() }
       }
      }
    } label: {SpaceRowLabel(symbol:"folder",title:language.text(.iosSpaceMarkdown),detail:language.text(.iosSpaceFiles))}
     .buttonStyle(.plain).accessibilityIdentifier("agent-markdown-workspace")
     if store.config?.capabilities.sharedAgentConversation == true { Divider().padding(.leading, 52) }
   }
   if store.config?.capabilities.sharedAgentConversation == true {
    NavigationLink{AgentPreviousConversationView(store:store,agentID:agentID)}label:{SpaceRowLabel(symbol:"clock.arrow.circlepath",title:language.text(.iosSpacePrevious),detail:language.text(.iosSpaceEarlier))}.buttonStyle(.plain).accessibilityIdentifier("agent-previous-conversation")
   }
   }.background(livePaper, in: RoundedRectangle(cornerRadius: 20))
   if !isRemoteSpace {
    NavigationLink { AgentSpaceVersions(model: model) } label: {
     HStack {
      Label(language.text(.iosSpaceHistory), systemImage: "clock.arrow.circlepath")
      Spacer()
      Text("v\(model.baseline.version)").monospacedDigit()
      Image(systemName: "chevron.right").font(.caption).accessibilityHidden(true)
     }.font(.subheadline).foregroundStyle(liveReadingAnnotation)
      .padding(.horizontal, 12).frame(minHeight: 44).contentShape(Rectangle())
    }.buttonStyle(.plain)
   }
  }
 }
 private var mindCards: some View {
  LazyVGrid(columns: typeSize.isAccessibilitySize ? [GridItem(.flexible())] : [GridItem(.adaptive(minimum: 148), spacing: 12)], spacing: 12) {
   Button {
    if canOpenMarkdownDocuments { overviewDocument = .soul } else { editor = .soul }
   } label: {
    SpaceMindCard(title: language.text(.iosSpaceSoul), symbol: "sparkle",
     detail: model.document.soul.isEmpty ? language.text(.iosSpaceCharacter) : String(model.document.soul.prefix(86)),
     footer: canOpenMarkdownDocuments ? "SOUL.md" : language.text(.iosSpaceEditSoul),
     color: Color(red: 0.95, green: 0.93, blue: 0.90))
   }.buttonStyle(.plain).accessibilityIdentifier("agent-soul")
   if canOpenMarkdownDocuments {
    Button { overviewDocument = .memory } label: { memoryCard(footer: "MEMORY.md") }
     .buttonStyle(.plain).accessibilityIdentifier("agent-memory")
   } else {
    NavigationLink { AgentMemoryList(store: store, model: model) } label: { memoryCard(footer: language.text(.iosSpaceSourcesCorrections)) }
     .buttonStyle(.plain).accessibilityIdentifier("agent-memory")
   }
  }
 }
 private func memoryCard(footer: String) -> some View {
  let count = model.document.memory.count
  let notes = language.text(count == 1 ? .iosSpaceNote : .iosSpaceNotes)
   .replacingOccurrences(of: "{count}", with: count.formatted())
  return SpaceMindCard(title: language.text(.iosSpaceMemory), symbol: "square.stack",
   detail: isRemoteSpace ? language.text(.iosSpaceCuratedRemote) : notes,
   footer: footer, color: Color(red: 0.91, green: 0.94, blue: 0.95))
 }
 private var connections:some View {
  VStack(alignment:.leading,spacing:14) {
   VStack(spacing: 0) {
   if store.config?.capabilities.unifiedCapabilities == true {
    NavigationLink { CapabilitySettingsView(store:store,agentID:agentID) } label: { SpaceRowLabel(symbol:"link",title:language.text(.prefsConnectionsSkills),detail:language.text(.iosSpaceConnectionsDetail)) }.buttonStyle(.plain).accessibilityIdentifier("agent-capabilities")
   }else if !isRemoteSpace && store.config?.capabilities.mcpConnections == true {
    NavigationLink { AgentConnectionsView(store: store, agentID: agentID) } label: {
      SpaceRowLabel(symbol: "link", title: language.text(.iosServices), detail: language.text(.iosSpaceConnectedDetail))
    }.buttonStyle(.plain)
    Divider().padding(.leading, 52)
   }
   if store.config?.capabilities.unifiedCapabilities != true {NavigationLink {AgentNoteAccessView(store:store,agentID:agentID)}label:{SpaceRowLabel(symbol:"doc.text.magnifyingglass",title:language.text(.iosSpaceYourNotes),detail:language.text(.iosSpaceNoteAccessDetail))}.buttonStyle(.plain).accessibilityIdentifier("agent-note-access")}
   }.background(livePaper, in: RoundedRectangle(cornerRadius: 20))
   DisclosureGroup {
    VStack(spacing: 12) {
     if let runtime = model.runtime {
      if runtime.configured {
       LabeledContent(language.text(.iosSpaceProvider), value: runtime.provider)
       if let model = runtime.model { LabeledContent(language.text(.agentModel), value: model) }
      }
      LabeledContent(language.text(.iosSpaceBehaviorVersion), value: runtime.behaviorVersion)
     }
     LabeledContent(language.text(.iosSpaceExternalServices), value: isRemoteSpace ? language.text(.iosSpaceManagedOnMac) :
       model.runtime.map { language.text($0.externalTools ? .iosSpaceConfiguredTools : .iosSpaceNoExternalTools) } ?? language.text(.iosSpaceNotConnected))
    }.font(.subheadline).padding(.top, 8)
   } label: {
    LabeledContent(language.text(.iosSpaceAgentRuntime), value: language.text(model.runtime?.configured == true ? .iosSpaceConfigured : .iosSpaceNotConfigured))
   }.padding(16).background(livePaper, in: RoundedRectangle(cornerRadius: 20))
   if store.config?.capabilities.unifiedCapabilities == true {Text(language.text(.iosSpaceToolsSetupNote)).font(.footnote).foregroundStyle(.secondary)}else if isRemoteSpace {Text(language.text(.iosSpaceMacManagedNote)).font(.footnote).foregroundStyle(.secondary)}else{
   HStack{Text(language.text(.agentLinks)).font(.headline);Spacer();Button(language.text(.iosCapabilityAdd),systemImage:"plus"){editor = .link(AgentSpaceLink())}.accessibilityIdentifier("agent-add-link")}
   if model.document.links.isEmpty {Text(language.text(.iosSpaceLinksHint)).font(.subheadline).foregroundStyle(.secondary)}
   ForEach(model.document.links){item in
    HStack {
     if AgentSpaceLink.allowed(item.url),let url=URL(string:item.url){Link(destination:url){SpaceRowLabel(symbol:"link",title:item.label.isEmpty ? (url.host ?? language.text(.iosSpaceLinkFallback)):item.label,detail:url.host ?? language.text(.iosSpaceHttpsLink),chevron:false)}}
     Button{editor = .link(item)}label:{Image(systemName:"pencil").frame(width:44,height:44)}.accessibilityLabel(language.text(.iosSpaceEditLink))
    }.background(livePaper,in:RoundedRectangle(cornerRadius:16))
   }
   }
  }.frame(maxWidth:.infinity,alignment:.leading)
 }
}

/// The existing conversation remains mounted behind this native selection sheet.
/// Only owned, service-registered Agents and Mac contacts appear.
struct ConversationAgentPicker:View {
 @Bindable var store:WorkspaceStore
 var onSelected:()->Void
 var onOpenSpace:()->Void
 @State private var selectionTask:Task<Void,Never>?
 @State private var pendingAgentID:String?
 @Environment(\.dismiss) private var dismiss
 @Environment(\.interfaceLanguage) private var language
 var body:some View {
  NavigationStack {
   List {
    if store.loadingConversationAgents, !store.conversationAgents.isEmpty {
     HStack(spacing:10){ProgressView();Text(language.text(.iosSpaceRefreshingAgents)).font(.subheadline).foregroundStyle(.secondary)}
      .frame(minHeight:44).listRowSeparator(.hidden).listRowBackground(Color.clear)
    }
    if !store.conversationAgents.isEmpty {
     Section {
      ForEach(store.conversationAgents){agent in
       Button {
        selectionTask?.cancel();pendingAgentID=agent.id
        selectionTask=Task {
         let selected=await store.selectConversationAgent(agent.id)
         guard !Task.isCancelled else{return}
         pendingAgentID=nil
         if selected {onSelected();dismiss()}
        }
       }label:{
        HStack(spacing:14){
         ConversationAgentMark(agentID:agent.id,name:agent.name,kind:agent.kind,size:42,
           muted:agent.isMac && !store.conversationAvailability(agent).canSend)
         VStack(alignment:.leading,spacing:3) {
          Text(agent.name).font(.body.weight(.medium)).foregroundStyle(liveInk)
           .fixedSize(horizontal:false,vertical:true)
          if agent.isMac {
           Text([agent.hostName,store.conversationAvailability(agent).localizedLabel(language)].compactMap{$0}.joined(separator:" · "))
            .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
          }
         }
         Spacer(minLength:8)
         if pendingAgentID==agent.id {ProgressView().tint(liveGreen)}
         else if store.selectedConversationAgentID==agent.id {
          Image(systemName:"checkmark").font(.body.weight(.semibold)).foregroundStyle(liveGreen)
         }
        }.frame(maxWidth:.infinity,minHeight:48,alignment:.leading).contentShape(Rectangle())
       }.buttonStyle(.plain)
        .disabled(store.changingConversationAgent || !store.canSwitchConversationAgent)
        .accessibilityLabel(agent.name)
        .accessibilityValue((store.selectedConversationAgentID==agent.id ? language.text(.iosSpaceSelectedPrefix):"") + (agent.isMac ? store.conversationAvailability(agent).localizedLabel(language) : ""))
        .accessibilityIdentifier("conversation-agent-option-"+agent.id)
        .listRowInsets(EdgeInsets(top:10,leading:20,bottom:10,trailing:20))
        .listRowSeparator(.hidden).listRowBackground(Color.clear)
      }
     }footer:{Text(language.text(.iosSpaceAgentsFooter)).font(.footnote)}
    } else if store.loadingConversationAgents {
     ProgressView(language.text(.iosSpaceOpeningAgents)).frame(maxWidth:.infinity,minHeight:90)
      .listRowSeparator(.hidden).listRowBackground(Color.clear)
    } else if store.conversationAgentError==nil {
     Text(language.text(.iosSpaceNoAgents)).font(.subheadline).foregroundStyle(.secondary)
      .listRowSeparator(.hidden).listRowBackground(Color.clear)
    }
    if let error=store.conversationAgentError {
     Section {
      Text(language.workspaceMessageText(error)).font(.subheadline).foregroundStyle(.secondary)
      Button(language.text(.prefsTryAgain)){Task{await store.refreshConversationAgents()}}
       .accessibilityIdentifier("conversation-agents-retry")
     }.listRowSeparator(.hidden).listRowBackground(Color.clear)
    }
    if store.selectedAgentSettings != nil { Section {
     Button {onOpenSpace()}label:{Label(language.text(.chatAgentSettings),systemImage:"slider.horizontal.3").frame(minHeight:44)}
      .disabled(store.changingConversationAgent)
      .accessibilityIdentifier("conversation-agent-settings")
    }.listRowSeparator(.hidden).listRowBackground(Color.clear) }
   }.listStyle(.plain).scrollContentBackground(.hidden).background(Color(.systemBackground))
    .navigationTitle(language.text(.iosSpaceChooseAgent)).navigationBarTitleDisplayMode(.inline)
    .toolbar{ToolbarItem(placement:.cancellationAction){Button(language.text(.iosDone)){dismiss()}}}
    .refreshable{await store.refreshConversationAgents()}
  }.tint(liveGreen).task{
    while !Task.isCancelled {
     store.updateConversationPresence();await store.refreshConversationAgents()
     do {try await Task.sleep(for:.seconds(8))} catch {return}
    }
   }
   .onDisappear{selectionTask?.cancel()}
   .accessibilityIdentifier("conversation-agent-sheet")
 }
}

struct ConversationAgentMark:View {
 let agentID:String
 let name:String
 var kind:String? = nil
 var size:CGFloat=42
 var muted=false
 private static let portraits = Dictionary(uniqueKeysWithValues: ["pi","codex","claude"].compactMap { kind -> (String,UIImage)? in
  guard let url=Bundle.main.url(forResource:kind,withExtension:"png",subdirectory:"TormieAssets/Agents"),
        let image=UIImage(contentsOfFile:url.path) else { return nil }
  return (kind,image)
 })
 var body:some View {
  Group {
   if agentID=="tormie" {TormieMark(size:size)}
   else if let kind, let image=Self.portraits[kind] {
    Image(uiImage:image).resizable().scaledToFit()
     .frame(width:size*0.76,height:size*0.76).frame(width:size,height:size)
     .background(liveSurface,in:RoundedRectangle(cornerRadius:size*0.32))
   } else {
    Text(String(name.trimmingCharacters(in:.whitespacesAndNewlines).prefix(1)).uppercased())
     .font(size>50 ? .largeTitle.weight(.medium):.headline.weight(.medium))
     .lineLimit(1).minimumScaleFactor(0.5)
     .foregroundStyle(liveGreen).frame(width:size,height:size)
     .background(liveSurface,in:RoundedRectangle(cornerRadius:size*0.32))
   }
  }.saturation(muted ? 0:1).opacity(muted ? 0.6:1).accessibilityHidden(true)
 }
}

private struct AgentSpaceRosterItem:View {
 let agent:AgentIdentity
 let availability:ConversationAgentAvailability
 let selected:Bool
 let inspect:()->Void
 @Environment(\.interfaceLanguage) private var language
 private var availabilityText:String {
  switch availability {
  case .online: language.text(.prefsOnline)
  case .offline: language.text(.prefsOffline)
  default: availability.localizedLabel(language)
  }
 }
 private var rosterLabel: some View {
   HStack(spacing:10) {
    ConversationAgentMark(agentID:agent.id,name:agent.name,kind:agent.kind,size:36,muted:agent.isMac && !availability.canSend)
    VStack(alignment:.leading,spacing:3) {
    Text(agent.name).font(.subheadline.weight(selected ? .semibold:.medium)).foregroundStyle(liveInk).lineLimit(2).fixedSize(horizontal:false,vertical:true)
    Text(availabilityText).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
    }.frame(maxWidth:160,alignment:.leading)
   }.frame(minHeight:44).padding(.horizontal,12).padding(.vertical,8)
    .background(selected ? liveSurface:Color.clear,in:RoundedRectangle(cornerRadius:18))
    .overlay(RoundedRectangle(cornerRadius:18).stroke(selected ? liveGreen.opacity(0.45):Color.clear,lineWidth:1))
    .contentShape(RoundedRectangle(cornerRadius:18))
 }
 var body:some View {
  Button(action:inspect) { rosterLabel }
   .buttonStyle(.plain)
   .accessibilityLabel(agent.name+", "+availabilityText)
   .accessibilityValue(selected ? language.text(.iosSpaceInspecting):"")
   .accessibilityAddTraits(selected ? .isSelected:[])
   .accessibilityHint(language.text(.iosSpaceInspectHint))
   .accessibilityIdentifier("agent-space-roster-"+agent.id)
 }
}

struct SpaceMindCard:View {
 let title:String,symbol:String,detail:String,footer:String
 let color:Color
 @Environment(\.colorScheme) private var colorScheme
 @Environment(\.dynamicTypeSize) private var typeSize
 var body:some View {
  VStack(alignment: .leading, spacing: 8) {
   HStack(spacing: 6) {
    Image(systemName: symbol).foregroundStyle(liveGreen).accessibilityHidden(true)
    Text(title).font(.headline)
   }
   Text(detail).font(.subheadline).foregroundStyle(liveInk.opacity(0.76)).lineLimit(2, reservesSpace: !typeSize.isAccessibilitySize)
    .frame(maxWidth: .infinity, alignment: .leading)
  }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
   .background(colorScheme == .dark ? liveSurface : color, in: RoundedRectangle(cornerRadius: 20))
   .contentShape(RoundedRectangle(cornerRadius: 20)).accessibilityHint(footer)
 }
}
struct SpaceRowLabel:View {
 let symbol:String,title:String,detail:String
 var chevron=true
 var body:some View {
  HStack(spacing: 12) {
   Image(systemName: symbol).font(.body).foregroundStyle(liveGreen).frame(width: 24).accessibilityHidden(true)
   VStack(alignment: .leading, spacing: 3) {
    Text(title).font(.body.weight(.medium)).foregroundStyle(liveInk)
    Text(detail).font(.footnote).foregroundStyle(liveReadingAnnotation).fixedSize(horizontal: false, vertical: true)
   }
   Spacer(minLength: 4)
   if chevron { Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true) }
  }.padding(.horizontal,16).padding(.vertical,12).frame(maxWidth:.infinity,minHeight:60,alignment:.leading).contentShape(Rectangle())
 }
}

struct AgentMemoryList:View {
 let store:WorkspaceStore
 @Bindable var model:AgentSpaceModel
 @State private var editor:AgentSpaceEditor?
 @State private var source:SourcePresentation?
 @Environment(\.interfaceLanguage) private var language
 var body:some View {
  List {
   Section{Text(language.text(.iosSpaceMemoryIntro)).font(.footnote).foregroundStyle(.secondary)}
   if model.document.memory.isEmpty{Text(language.text(.iosSpaceNoMemories)).foregroundStyle(.secondary)}
   ForEach(model.document.memory){item in
    VStack(alignment:.leading,spacing:10){Button{editor = .memory(item)}label:{VStack(alignment:.leading,spacing:6){Text(item.title.isEmpty ? language.text(.iosSpaceMemory):item.title).font(.headline);Text(item.text).font(.body).lineLimit(4);Text(item.sourceAvailable==false ? language.text(.iosSpaceSourceNeedsReview):language.text(item.enabled ? .iosSpaceUsedInConversations:.iosSpaceNotUsedInConversations)).font(.caption).foregroundStyle(.secondary)}}.buttonStyle(.plain)
     SourcePreviewButton(sources: item.sources) { reference in
      source = SourcePresentation(reference: reference, originID: "memory:" + item.id)
     }
    }.padding(.vertical,8)
   }
  }.navigationTitle(language.text(.iosSpaceMemory)).toolbar{ToolbarItem(placement:.primaryAction){Button(language.text(.iosSpaceAddMemory),systemImage:"plus"){editor = .memory(AgentSpaceMemory())}}}
   .sheet(item:$editor){AgentSpaceEditorSheet(target:$0,model:model,store:store,onCreated:{_ in})}
   .sheet(item:$source){LiveSourceSheet(store:store,source:$0.reference)}
 }
}
struct AgentSkillList:View {
 @Bindable var model:AgentSpaceModel
 @State private var selected:AgentSpaceEditor?
 @Environment(\.interfaceLanguage) private var language
 var body:some View {
  List {
   Section{Text(language.text(.iosSpaceSkillIntro)).font(.footnote).foregroundStyle(.secondary)}
   if model.document.skills.isEmpty{Text(language.text(.iosSpaceNoSkills)).foregroundStyle(.secondary)}
   ForEach(model.document.skills){item in Button{selected = .skill(item)}label:{VStack(alignment:.leading,spacing:6){HStack{Text(item.name).font(.headline);Spacer();Text(language.text(item.enabled ? .agentEnabled : .prefsOff)).font(.caption).foregroundStyle(.secondary)};Text(item.instructions).font(.subheadline).lineLimit(3).foregroundStyle(.secondary)}.padding(.vertical,6)}.buttonStyle(.plain)}
  }.navigationTitle(language.text(.iosSpaceSkills)).toolbar{ToolbarItem(placement:.primaryAction){Button(language.text(.iosSpaceAddSkill),systemImage:"plus"){selected = .skill(AgentSpaceSkill())}}}
   .sheet(item:$selected){AgentSpaceEditorSheet(target:$0,model:model,store:nil,onCreated:{_ in})}
 }
}

struct AgentNoteAccessView:View {
 @Environment(\.interfaceLanguage) private var language
 let store:WorkspaceStore
 let agentID:String
 @State private var grant:AgentNoteGrant?
 @State private var loadedOwner:WorkspaceIdentity?
 @State private var baseline:AgentNoteGrant?
 @State private var tools:[AgentNoteTool]=[]
 @State private var selectedRefs:[AgentNoteScope.Reference]=[]
 @State private var error:String?
 @State private var busy=false
 @State private var request=UUID()
 @State private var operationKey=UUID().uuidString
 var body:some View {
  Form {
   if grant != nil {
    Section {
     Toggle(language.text(.iosNoteAccessAllowTools),isOn:Binding(get:{grant?.enabled ?? false},set:{grant?.enabled=$0}))
     Text(language.text(.iosNoteAccessAllowToolsNote)).font(.footnote).foregroundStyle(.secondary)
    }
    Section(language.text(.iosNoteAccessWhichNotes)) {
     Picker(language.text(.iosNoteAccessScope),selection:Binding(get:{grant?.scope.kind ?? "selected"},set:{grant?.scope=AgentNoteScope(kind:$0,refs:$0 == "selected" ? selectedRefs:nil)})) {
      Text(language.text(.iosNoteAccessSelectedVersions)).tag("selected")
      Text(language.text(.iosNoteAccessEntireLibrary)).tag("library")
     }.pickerStyle(.inline)
     Text(grant?.scope.kind == "library" ? language.text(.iosNoteAccessLibraryNote):selectedRefs.isEmpty ? language.text(.iosNoteAccessExactNote):language.text(.iosNoteAccessSelectedCount).replacingOccurrences(of:"{count}",with:String(selectedRefs.count))).font(.footnote).foregroundStyle(.secondary)
    }
    Section(language.text(.iosNoteAccessAvailableTools)) {
     ForEach(tools){tool in
      Toggle(isOn:Binding(get:{grant?.tools.contains(tool.name) == true},set:{value in
       grant?.tools.removeAll{$0==tool.name};if value{grant?.tools.append(tool.name)}
      })) {VStack(alignment:.leading,spacing:4){Text(tool.localizedTitle(language));Text(tool.description).font(.footnote).foregroundStyle(.secondary)}}
     }
    }
    if tools.contains(where:{$0.name=="tormie_collection_save"}) {
     Section {Toggle(language.text(.iosNoteAccessAllowCollectionSave),isOn:Binding(get:{grant?.allowCollectionSave ?? false},set:{grant?.allowCollectionSave=$0}));Text(language.text(.iosNoteAccessCollectionSaveNote)).font(.footnote).foregroundStyle(.secondary)}
    }
   }else if busy{ProgressView(language.text(.iosNoteAccessOpening))}
   if let error {Section{Text(error).font(.footnote).foregroundStyle(.secondary);Button(language.text(.iosNoteAccessReload)){Task{await load()}}}}
  }.navigationTitle(language.text(.iosNoteAccessTitle)).navigationBarTitleDisplayMode(.inline).disabled(busy)
   .toolbar{ToolbarItem(placement:.confirmationAction){Button(busy ? language.text(.iosSpaceSaving):language.text(.iosNoteAccessSave)){Task{await save()}}.disabled(busy || grant==nil || grant==baseline)}}
   .task(id:(store.identity?.storageKey ?? "")+":"+agentID){await load()}
   .onDisappear{request=UUID();loadedOwner=nil}
 }
 private func load()async {
  guard let owner=store.identity,let client=store.client else{return}
  if loadedOwner != owner {grant=nil;baseline=nil;tools=[];selectedRefs=[];loadedOwner=nil}
  let stamp=UUID();request=stamp;busy=true;error=nil
  defer{if request==stamp{busy=false}}
  do {
   let result=try await client.agentNoteAccess(agentID:agentID)
   guard !Task.isCancelled,request==stamp,store.identity==owner else{return}
   loadedOwner=owner;grant=result.grant;baseline=result.grant;tools=result.tools ?? [];selectedRefs=result.grant.scope.refs ?? [];operationKey=UUID().uuidString
  }catch{if request==stamp,store.identity==owner{self.error=language.text(.iosNoteAccessLoadFailed)}}
 }
 private func save()async {
  guard let owner=store.identity,loadedOwner==owner,let client=store.client,let grant,!busy else{return}
  let stamp=request;busy=true;error=nil
  defer{if request==stamp{busy=false}}
  do {
   let saved=try await client.saveAgentNoteAccess(grant,agentID:agentID,key:operationKey)
   guard !Task.isCancelled,request==stamp,store.identity==owner else{return}
   self.grant=saved;baseline=saved;operationKey=UUID().uuidString
  }catch{if request==stamp,store.identity==owner{self.error=language.text(.iosNoteAccessSaveFailed)}}
 }
}

private struct AgentPreviousConversationView:View {
 let store:WorkspaceStore
 let agentID:String
 @State private var model=AgentPreviousConversationModel()
 @State private var source:SourceReference?
 @Environment(\.interfaceLanguage) private var language
 private var current:Bool {model.owner != nil && model.owner==store.identity}
 var body:some View {
  ScrollView {
   LazyVStack(alignment:.leading,spacing:20) {
    Text(language.text(.iosSpaceEarlierReadOnly)).font(.subheadline).foregroundStyle(.secondary)
    Text(language.text(.iosSpaceEarlierKeepsOpen)).font(.footnote).foregroundStyle(.secondary)
    if current {
     ForEach(model.messages){message in
      VStack(alignment:.leading,spacing:8) {
       Text(store.messageAuthor(message)).font(.subheadline.weight(.semibold))
       if message.role == "assistant" {
        AssistantMarkdown(text: message.text, sources: message.inlineCitationSources, onSource: { source = $0 })
       } else { Text(message.text).font(.body).textSelection(.enabled) }
       SourcePreviewButton(sources: message.replySourceList) { source = $0 }
      }.frame(maxWidth:.infinity,alignment:.leading)
      Divider()
     }
     if model.loading {ProgressView(language.text(.iosSpaceOpeningEarlier))}
     else if let error=model.localizedError(language) {Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.secondary);Button(language.text(.prefsTryAgain)){Task{if model.messages.isEmpty{await open()}else{await model.loadEarlier()}}}.frame(minHeight:44)}
     else if model.nextCursor != nil {Button(language.text(.iosSpaceEarlierMessages)){Task{await model.loadEarlier()}}.frame(minHeight:44)}
     else if model.messages.isEmpty {Text(language.text(.iosSpaceNoEarlier)).font(.body).foregroundStyle(.secondary)}
    }
   }.padding(20).frame(maxWidth:720).frame(maxWidth:.infinity)
  }.navigationTitle(language.text(.iosSpacePreviousConversation)).navigationBarTitleDisplayMode(.inline)
   .task(id:(store.identity?.storageKey ?? "")+":"+agentID){await open()}
   .onChange(of:store.identity){_,_ in model.deactivate();source=nil}
   .navigationDestination(isPresented:Binding(get:{source != nil},set:{if !$0{source=nil}})) {
    if let source,current{LiveSourceSheet(store:store,source:source,referencedAssets:source.assets ?? store.referenceAssets(for:source))}
   }
 }
 private func open()async {await model.activate(owner:store.identity,client:store.client,agentID:agentID,sharedConversationID:store.state?.sharedConversationID)}
}

extension ConversationAgentAvailability {
 func localizedLabel(_ language: InterfaceLanguage) -> String {
  switch self {
  case .online: language.text(.prefsOnline)
  case .offline: language.text(.prefsOffline)
  case .busy: language.text(.agentBusy)
  case .paused: language.text(.agentPaused)
  case .unavailable: language.text(.agentUnavailable)
  }
 }
 func localizedReason(_ language: InterfaceLanguage) -> String? {
  switch self {
  case .online: nil
  case .offline: language.text(.iosMacOfflineReason)
  case .busy: language.text(.iosMacBusyReason)
  case .paused: language.text(.iosMacPausedReason)
  case .unavailable: language.text(.iosMacUnavailableReason)
  }
 }
}
