import SwiftUI
import OSLog

private let agentStripLog = Logger(subsystem:"com.tormie.app",category:"AgentStrip")

private enum AgentSpaceSection:String,CaseIterable {case overview="Overview",connections="Connections",activity="Activity"}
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
 @Environment(\.dismiss) private var dismiss
 @Environment(\.dynamicTypeSize) private var typeSize
 init(store:WorkspaceStore,initialAgentID:String){self.store=store;_agentID=State(initialValue:initialAgentID)}
 var body:some View {
  NavigationStack {
   ScrollView {
    VStack(spacing:24) {
     hero
     Picker("Space section",selection:$section){ForEach(AgentSpaceSection.allCases,id:\.self){Text($0.rawValue).tag($0)}}
      .pickerStyle(.segmented).accessibilityIdentifier("agent-space-sections")
     status
     switch section {
     case .overview: overview
     case .connections: connections
     case .activity: AgentSpaceActivity(store:store,model:model,onEdit:{editor = .task($0)})
     }
    }.disabled(model.loading||model.busy).padding(.horizontal,20).padding(.top,12).padding(.bottom,32).frame(maxWidth:720)
     .frame(maxWidth:.infinity)
   }.background(Color(.systemBackground)).navigationTitle("Agent space").navigationBarTitleDisplayMode(.inline)
    .toolbar {
     ToolbarItem(placement:.topBarLeading){
      Menu {
       ForEach(model.agents){agent in Button(agent.name,systemImage:agent.id==agentID ? "checkmark":"person.crop.circle"){agentID=agent.id}}
       Divider();Button("New agent",systemImage:"plus"){editor = .newAgent}
      }label:{Label("Agents",systemImage:"person.2")}.disabled(model.busy||model.loading).accessibilityIdentifier("agent-switcher")
     }
     ToolbarItem(placement:.confirmationAction){Button("Done"){dismiss()}.disabled(model.busy)}
    }
    .sheet(item:$editor){target in
     AgentSpaceEditorSheet(target:target,model:model,store:store,onCreated:{agentID=$0})
    }
    .refreshable{await model.reload()}
    .interactiveDismissDisabled(model.busy)
  }.tint(liveInk)
   .task(id:(store.identity?.storageKey ?? "")+":"+agentID){await model.activate(owner:store.identity,client:store.client,agentID:agentID)}
   .onDisappear{model.deactivate()}
 }
 private var hero:some View {
  VStack(spacing:10) {
   Group {
    if agentID=="tormie" {TormieCompanion(state:TormieCompanionState(rawValue:model.document.profile.pose) ?? .idle,size:104)}
    else {ConversationAgentMark(agentID:agentID,name:model.document.profile.name,size:76)}
   }
    .padding(16).background(Color(.secondarySystemBackground),in:Circle())
    .overlay(alignment:.bottomTrailing){Button{editor = .profile}label:{Image(systemName:"pencil").font(.body).frame(width:44,height:44).background(.background,in:Circle())}.accessibilityLabel("Edit agent profile")}
   Text(model.document.profile.name).font(.title2.weight(.semibold)).textSelection(.enabled)
   if !model.document.profile.tagline.isEmpty {Text(model.document.profile.tagline).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)}
   HStack(spacing:6){Circle().fill(Color.secondary.opacity(0.65)).frame(width:5,height:5);Text(statusText).font(.caption).foregroundStyle(.secondary)}
  }.frame(maxWidth:.infinity).padding(.vertical,6)
 }
 private var statusText:String {
  if model.loading{return "Opening space…"}
  if model.dirty{return "Edits on this device"}
  if model.serviceAvailable{return "Shared space · v\(model.document.version)"}
  return model.hasLocalCopy ? "On this device":"Not connected"
 }
 @ViewBuilder private var status:some View {
  if let incoming=model.incoming {
   NavigationLink{AgentSpaceConflict(model:model)}label:{SpaceRowLabel(symbol:"arrow.triangle.2.circlepath",title:"Review newer version",detail:"The service has v\(incoming.version). Your draft is still here.")}.buttonStyle(.plain)
  } else if model.dirty {
   VStack(alignment:.leading,spacing:8){Text("Unsynced edits").font(.subheadline.weight(.medium));Button(model.busy ? "Saving…":"Save again"){Task{_=await model.save()}}.disabled(model.busy)}
    .frame(maxWidth:.infinity,alignment:.leading).padding(14).background(Color(.secondarySystemBackground),in:RoundedRectangle(cornerRadius:14))
  }
  if let error=model.error {VStack(alignment:.leading,spacing:8){Text(error).font(.footnote).foregroundStyle(.secondary);Button("Try again"){Task{await model.reload()}}.font(.footnote.weight(.medium))}.frame(maxWidth:.infinity,alignment:.leading)}
 }
 private var overview:some View {
  VStack(spacing:16) {
   LazyVGrid(columns:typeSize.isAccessibilitySize ? [GridItem(.flexible())]:[GridItem(.adaptive(minimum:148),spacing:12)],spacing:12) {
    Button{editor = .soul}label:{SpaceMindCard(title:"Soul",symbol:"sparkle",detail:model.document.soul.isEmpty ? "The character behind the conversation.":String(model.document.soul.prefix(86)),footer:model.document.soul.isEmpty ? "Write what matters":"Space v\(model.document.version)",color:Color(red:0.95,green:0.93,blue:0.90))}
     .buttonStyle(.plain).accessibilityIdentifier("agent-soul")
    NavigationLink{AgentMemoryList(store:store,model:model)}label:{SpaceMindCard(title:"Memory",symbol:"square.stack",detail:"\(model.document.memory.count) curated \(model.document.memory.count==1 ? "note":"notes")",footer:"Sources & corrections",color:Color(red:0.91,green:0.94,blue:0.95))}
     .buttonStyle(.plain).accessibilityIdentifier("agent-memory")
   }
   VStack(spacing:0) {
    Button{editor = .profile}label:{SpaceRowLabel(symbol:"person.crop.circle",title:"Agent",detail:"Name, role & companion")}
    Divider().padding(.leading,56)
    Button{editor = .prompt}label:{SpaceRowLabel(symbol:"text.alignleft",title:"Prompt",detail:"How this agent responds")}
    Divider().padding(.leading,56)
    NavigationLink{AgentSkillList(model:model)}label:{SpaceRowLabel(symbol:"square.grid.2x2",title:"Skills",detail:"\(model.document.skills.filter(\.enabled).count) enabled · instruction-only")}
   }.buttonStyle(.plain).background(Color(.secondarySystemBackground),in:RoundedRectangle(cornerRadius:20))
   NavigationLink{AgentSpaceVersions(model:model)}label:{HStack{Text("Space version \(model.baseline.version)");Spacer();Text("History");Image(systemName:"chevron.right").font(.caption)}}
    .font(.caption).foregroundStyle(.secondary).frame(minHeight:44)
  }
 }
 private var connections:some View {
  VStack(alignment:.leading,spacing:18) {
   if store.config?.capabilities.mcpConnections == true {
    NavigationLink { AgentConnectionsView(store: store, agentID: agentID) } label: {
      SpaceRowLabel(symbol: "link", title: "Connected services", detail: "Review remote tools and permissions")
    }.buttonStyle(.plain)
   }
   Text("Agent runtime").font(.headline)
   VStack(spacing:12) {
    LabeledContent("AI",value:model.runtime?.configured==true ? "Configured":"Not configured")
    if let runtime=model.runtime {LabeledContent("Provider",value:runtime.provider);LabeledContent("Model",value:runtime.model ?? "Not configured");LabeledContent("Behavior version",value:runtime.behaviorVersion)}
    LabeledContent("Tools",value:model.runtime.map{$0.externalTools ? "Configured tools available":"No external tools"} ?? "Not connected")
   }.font(.subheadline).padding(16).background(Color(.secondarySystemBackground),in:RoundedRectangle(cornerRadius:18))
   HStack{Text("Links").font(.headline);Spacer();Button("Add",systemImage:"plus"){editor = .link(AgentSpaceLink())}.accessibilityIdentifier("agent-add-link")}
   if model.document.links.isEmpty {Text("Keep useful links beside this agent. Links open only when you tap them.").font(.subheadline).foregroundStyle(.secondary)}
   ForEach(model.document.links){item in
    HStack {
     if AgentSpaceLink.allowed(item.url),let url=URL(string:item.url){Link(destination:url){SpaceRowLabel(symbol:"link",title:item.label.isEmpty ? (url.host ?? "Link"):item.label,detail:url.host ?? "HTTPS link",chevron:false)}}
     Button{editor = .link(item)}label:{Image(systemName:"pencil").frame(width:44,height:44)}.accessibilityLabel("Edit link")
    }.background(Color(.secondarySystemBackground),in:RoundedRectangle(cornerRadius:16))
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
 var body:some View {
  NavigationStack {
   List {
    if store.loadingConversationAgents, !store.conversationAgents.isEmpty {
     HStack(spacing:10){ProgressView();Text("Refreshing Agents…").font(.subheadline).foregroundStyle(.secondary)}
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
         ConversationAgentMark(agentID:agent.id,name:agent.name,size:42,
           muted:agent.isMac && !store.conversationAvailability(agent).canSend)
         VStack(alignment:.leading,spacing:3) {
          Text(agent.name).font(.body.weight(.medium)).foregroundStyle(liveInk)
           .fixedSize(horizontal:false,vertical:true)
          if agent.isMac {
           Text([agent.hostName,store.conversationAvailability(agent).label].compactMap{$0}.joined(separator:" · "))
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
        .accessibilityValue((store.selectedConversationAgentID==agent.id ? "Selected. ":"") + (agent.isMac ? store.conversationAvailability(agent).label : ""))
        .accessibilityIdentifier("conversation-agent-option-"+agent.id)
        .listRowInsets(EdgeInsets(top:10,leading:20,bottom:10,trailing:20))
        .listRowSeparator(.hidden).listRowBackground(Color.clear)
      }
     }footer:{Text("Agents from this account. Mac conversations run on their Mac.").font(.footnote)}
    } else if store.loadingConversationAgents {
     ProgressView("Opening Agents…").frame(maxWidth:.infinity,minHeight:90)
      .listRowSeparator(.hidden).listRowBackground(Color.clear)
    } else if store.conversationAgentError==nil {
     Text("No Agents are available in this account.").font(.subheadline).foregroundStyle(.secondary)
      .listRowSeparator(.hidden).listRowBackground(Color.clear)
    }
    if let error=store.conversationAgentError {
     Section {
      Text(error).font(.subheadline).foregroundStyle(.secondary)
      Button("Try again"){Task{await store.refreshConversationAgents()}}
       .accessibilityIdentifier("conversation-agents-retry")
     }.listRowSeparator(.hidden).listRowBackground(Color.clear)
    }
    if store.selectedAgentSettings != nil { Section {
     Button {onOpenSpace()}label:{Label("Agent settings",systemImage:"slider.horizontal.3").frame(minHeight:44)}
      .disabled(store.changingConversationAgent)
      .accessibilityIdentifier("conversation-agent-settings")
    }.listRowSeparator(.hidden).listRowBackground(Color.clear) }
   }.listStyle(.plain).scrollContentBackground(.hidden).background(Color(.systemBackground))
    .navigationTitle("Choose Agent").navigationBarTitleDisplayMode(.inline)
    .toolbar{ToolbarItem(placement:.cancellationAction){Button("Done"){dismiss()}}}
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
 var size:CGFloat=42
 var muted=false
 var body:some View {
  Group {
   if agentID=="tormie" {TormieMark(size:size)}
   else {
    Text(String(name.trimmingCharacters(in:.whitespacesAndNewlines).prefix(1)).uppercased())
     .font(size>50 ? .largeTitle.weight(.medium):.headline.weight(.medium))
     .foregroundStyle(liveGreen).frame(width:size,height:size)
     .background(liveSurface,in:RoundedRectangle(cornerRadius:size*0.32))
   }
  }.saturation(muted ? 0:1).opacity(muted ? 0.6:1).accessibilityHidden(true)
 }
}

/// Browsing belongs to this compact strip; message and workspace swipes retain
/// their existing meanings outside its native horizontal scroll view.
struct ConversationAgentStrip:View {
 @Bindable var store:WorkspaceStore
 @State private var visibleAgentID:String?
 @State private var swipe=ConversationAgentSwipeSelection()
 @Environment(\.layoutDirection) private var layoutDirection
 var body:some View {
   ScrollView(.horizontal) {
    HStack(spacing:8) {
     ForEach(store.conversationAgents) { agent in
      let selected=agent.id==store.selectedConversationAgentID
      let availability=store.conversationAvailability(agent)
      Button {Task{_=await store.selectConversationAgent(agent.id)}} label:{
       HStack(spacing:8) {
        ConversationAgentMark(agentID:agent.id,name:agent.name,size:28,muted:agent.isMac && !availability.canSend)
        VStack(alignment:.leading,spacing:2) {
         Text(agent.name).font(.subheadline.weight(selected ? .semibold:.regular))
          .foregroundStyle(agent.isMac && !availability.canSend ? .secondary:liveInk)
         if agent.isMac {Text(availability.label).font(.caption2).foregroundStyle(.secondary)}
        }.lineLimit(2).frame(maxWidth:180,alignment:.leading).fixedSize(horizontal:false,vertical:true)
        if selected {Image(systemName:"checkmark").font(.caption.weight(.semibold)).foregroundStyle(.secondary)}
       }.padding(.horizontal,12).padding(.vertical,8).frame(maxWidth:.infinity,minHeight:44,alignment:.leading)
        .background(selected ? Color(.tertiarySystemFill):Color.clear,in:RoundedRectangle(cornerRadius:16))
        .contentShape(RoundedRectangle(cornerRadius:16))
      }.buttonStyle(.plain).disabled(!store.canSwitchConversationAgent)
       .containerRelativeFrame(.horizontal){width,_ in max(160,width-44)}
       .accessibilityLabel(agent.name)
       .accessibilityValue((selected ? "Selected. ":"") + (agent.isMac ? availability.label:""))
       .accessibilityAddTraits(selected ? .isSelected:[])
       .accessibilityIdentifier("conversation-agent-strip-"+agent.id).id(agent.id)
     }
    }.scrollTargetLayout().background(ConversationAgentStripGestureBoundary(onPan:handlePan))
   }.scrollIndicators(.hidden).fixedSize(horizontal:false,vertical:true)
    .contentMargins(.horizontal,22,for:.scrollContent)
    .scrollTargetBehavior(.viewAligned(limitBehavior:.alwaysByOne))
    .scrollPosition(id:$visibleAgentID,anchor:.center)
    .onAppear {visibleAgentID=store.selectedConversationAgentID}
    .onChange(of:store.selectedConversationAgentID){_,id in visibleAgentID=id}
   .accessibilityElement(children:.contain).accessibilityLabel("Agents")
   .accessibilityHint("Swipe to switch Agent, or tap an Agent.")
   .accessibilityIdentifier("conversation-agent-strip")
 }
 private func handlePan(_ phase:UIGestureRecognizer.State,_ translation:CGSize) {
  if phase == .began {
   swipe.begin(selectedID:store.selectedConversationAgentID,presentationKey:store.conversationPresentationKey)
  } else if phase == .ended || phase == .cancelled || phase == .failed {
   let selected=store.selectedConversationAgentID
   let target=swipe.finish(horizontalTranslation:Double(translation.width),verticalTranslation:Double(translation.height),
    completed:phase == .ended,rightToLeft:layoutDirection == .rightToLeft,selectedID:selected,
    presentationKey:store.conversationPresentationKey,orderedIDs:store.conversationAgents.map(\.id),
    canSwitch:store.canSwitchConversationAgent)
   agentStripLog.debug("pan selection selected=\(selected,privacy:.public) target=\(target ?? "none",privacy:.public)")
   if let target {Task{
    if !(await store.selectConversationAgent(target)){restoreSelectedPosition()}
   }} else {restoreSelectedPosition()}
  }
 }
 private func restoreSelectedPosition() {
  let key=store.conversationPresentationKey
  visibleAgentID=nil
  Task{@MainActor in
   await Task.yield()
   guard key==store.conversationPresentationKey else{return}
   visibleAgentID=store.selectedConversationAgentID
  }
 }
}

private struct ConversationAgentStripGestureBoundary:UIViewRepresentable {
 let onPan:(UIGestureRecognizer.State,CGSize)->Void
 func makeUIView(context:Context)->AgentStripBoundaryView {AgentStripBoundaryView()}
 func updateUIView(_ view:AgentStripBoundaryView,context:Context){view.onPan=onPan;view.resolve()}
 static func dismantleUIView(_ view:AgentStripBoundaryView,coordinator:()){view.detach();view.onPan=nil}
}
private final class AgentStripBoundaryView:UIView {
 private weak var observedScroll:UIScrollView?
 var onPan:((UIGestureRecognizer.State,CGSize)->Void)?
 override init(frame:CGRect){super.init(frame:frame);isUserInteractionEnabled=false;isAccessibilityElement=false}
 required init?(coder:NSCoder){nil}
 override func didMoveToWindow(){super.didMoveToWindow();if window==nil {detach()} else {resolve()}}
 func detach(){observedScroll?.panGestureRecognizer.removeTarget(self,action:#selector(panChanged(_:)));observedScroll=nil}
 private func observe(_ scroll:UIScrollView){
  guard observedScroll !== scroll else{return}
  detach();observedScroll=scroll
  scroll.panGestureRecognizer.addTarget(self,action:#selector(panChanged(_:)))
 }
 @objc private func panChanged(_ recognizer:UIPanGestureRecognizer){
  let phase=recognizer.state
  guard phase == .began || phase == .ended || phase == .cancelled || phase == .failed else{return}
  let translation=recognizer.translation(in:observedScroll)
  agentStripLog.debug("pan phase=\(phase.rawValue,privacy:.public) x=\(translation.x,privacy:.public) y=\(translation.y,privacy:.public)")
  onPan?(phase,CGSize(width:translation.x,height:translation.y))
 }
 func resolve(){
  DispatchQueue.main.async{[weak self] in
   guard let self,self.window != nil else{return}
   var ancestor=self.superview
   var inner:UIScrollView?
   while let view=ancestor {
    if let scroll=view as? UIScrollView {
     if inner==nil {
      guard !scroll.isPagingEnabled else{return}
      inner=scroll;self.observe(scroll)
     }
     else if scroll.isPagingEnabled,let inner {
      scroll.panGestureRecognizer.require(toFail:inner.panGestureRecognizer)
      return
     }
    }
    ancestor=view.superview
   }
  }
 }
}

struct SpaceMindCard:View {
 let title:String,symbol:String,detail:String,footer:String
 let color:Color
 var body:some View {
  VStack(alignment:.leading,spacing:12){HStack{Text(title).font(.title3.weight(.semibold));Spacer();Image(systemName:symbol).font(.body)};Text(detail).font(.footnote).foregroundStyle(.secondary).lineLimit(3).frame(maxWidth:.infinity,alignment:.leading);Spacer(minLength:18);Text(footer).font(.caption).foregroundStyle(.secondary)}
   .padding(18).frame(maxWidth:.infinity,minHeight:168,alignment:.leading).background(color,in:RoundedRectangle(cornerRadius:22)).contentShape(RoundedRectangle(cornerRadius:22))
 }
}
struct SpaceRowLabel:View {
 let symbol:String,title:String,detail:String
 var chevron=true
 var body:some View {
  HStack(spacing:12){Image(systemName:symbol).font(.body).frame(width:24);VStack(alignment:.leading,spacing:4){Text(title).font(.subheadline.weight(.medium));Text(detail).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)};Spacer(minLength:4);if chevron{Image(systemName:"chevron.right").font(.caption).foregroundStyle(.tertiary)}}
   .foregroundStyle(liveInk).padding(16).frame(maxWidth:.infinity,minHeight:64,alignment:.leading).contentShape(Rectangle())
 }
}

struct AgentMemoryList:View {
 let store:WorkspaceStore
 @Bindable var model:AgentSpaceModel
 @State private var editor:AgentSpaceEditor?
 @State private var source:SourcePresentation?
 var body:some View {
  List {
   Section{Text("Added and corrected by you. These notes stay separate from your original records.").font(.footnote).foregroundStyle(.secondary)}
   if model.document.memory.isEmpty{Text("No curated memories yet.").foregroundStyle(.secondary)}
   ForEach(model.document.memory){item in
    VStack(alignment:.leading,spacing:10){Button{editor = .memory(item)}label:{VStack(alignment:.leading,spacing:6){Text(item.title.isEmpty ? "Memory":item.title).font(.headline);Text(item.text).font(.body).lineLimit(4);Text(item.sourceAvailable==false ? "Source needs review":(item.enabled ? "Used in conversations":"Not used in conversations")).font(.caption).foregroundStyle(.secondary)}}.buttonStyle(.plain)
     ForEach(item.sources){reference in Button{source=SourcePresentation(reference:reference,originID:"memory:"+item.id)}label:{Label("Original · version \(reference.version)",systemImage:"doc.text").font(.caption).frame(minHeight:44)}}
    }.padding(.vertical,8)
   }
  }.navigationTitle("Memory").toolbar{ToolbarItem(placement:.primaryAction){Button("Add memory",systemImage:"plus"){editor = .memory(AgentSpaceMemory())}}}
   .sheet(item:$editor){AgentSpaceEditorSheet(target:$0,model:model,store:store,onCreated:{_ in})}
   .sheet(item:$source){LiveSourceSheet(store:store,source:$0.reference)}
 }
}
struct AgentSkillList:View {
 @Bindable var model:AgentSpaceModel
 @State private var selected:AgentSpaceEditor?
 var body:some View {
  List {
   Section{Text("Instruction skills shape replies. They do not install code, grant tools or connect external accounts.").font(.footnote).foregroundStyle(.secondary)}
   if model.document.skills.isEmpty{Text("No instruction skills yet.").foregroundStyle(.secondary)}
   ForEach(model.document.skills){item in Button{selected = .skill(item)}label:{VStack(alignment:.leading,spacing:6){HStack{Text(item.name).font(.headline);Spacer();Text(item.enabled ? "Enabled":"Off").font(.caption).foregroundStyle(.secondary)};Text(item.instructions).font(.subheadline).lineLimit(3).foregroundStyle(.secondary)}.padding(.vertical,6)}.buttonStyle(.plain)}
  }.navigationTitle("Skills").toolbar{ToolbarItem(placement:.primaryAction){Button("Add skill",systemImage:"plus"){selected = .skill(AgentSpaceSkill())}}}
   .sheet(item:$selected){AgentSpaceEditorSheet(target:$0,model:model,store:nil,onCreated:{_ in})}
 }
}
