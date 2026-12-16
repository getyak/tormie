import SwiftUI

struct AgentSpaceActivity:View {
 let store:WorkspaceStore
 @Bindable var model:AgentSpaceModel
 var onEdit:(AgentTaskDraft)->Void
 var body:some View {
  VStack(alignment:.leading,spacing:16) {
   HStack{Text("Scheduled tasks").font(.headline);Spacer();Button{var value=AgentTaskDraft();value.agentID=model.agentID;onEdit(value)}label:{Label("Add",systemImage:"plus").frame(minHeight:44).contentShape(Rectangle())}.accessibilityIdentifier("agent-add-task")}
   if model.tasks.isEmpty {
    VStack(spacing: 10) {
     Image(systemName: "calendar.badge.clock").font(.largeTitle).foregroundStyle(liveGreen).accessibilityHidden(true)
     Text("Nothing scheduled").font(.headline)
     Text("New tasks start paused. You choose when to enable them.")
      .font(.subheadline).foregroundStyle(liveReadingAnnotation).multilineTextAlignment(.center)
    }.padding(24).frame(maxWidth:.infinity).background(livePaper,in:RoundedRectangle(cornerRadius:20))
   } else {
    Text("New tasks start paused. Enable one when you want this agent to run it on the service.").font(.footnote).foregroundStyle(.secondary)
   }
   ForEach(model.tasks){item in
    NavigationLink{AgentTaskDetail(store:store,model:model,initial:item,agentID:item.agentID ?? model.agentID)}label:{SpaceRowLabel(symbol:item.enabled ? "clock":"pause.circle",title:item.title,detail:(item.enabled ? "Enabled":"Paused")+" · "+taskClock(item.hour,item.minute,item.timezone))}.buttonStyle(.plain)
     .background(livePaper,in:RoundedRectangle(cornerRadius:16))
   }
  }.frame(maxWidth:.infinity,alignment:.leading)
 }
}

struct AgentTaskEditor:View {
 @Bindable var model:AgentSpaceModel
 @State private var value:AgentTaskDraft
 @Environment(\.dismiss) private var dismiss
 init(model:AgentSpaceModel,initial:AgentTaskDraft){self.model=model;_value=State(initialValue:initial)}
 private var repeatKind:Binding<Int>{Binding(get:{if value.weekdays==Array(1...7){return 0};if value.weekdays==[1,2,3,4,5]{return 1};if value.weekdays==[6,7]{return 2};return value.weekdays.count==1 ? 3:4},set:{switch $0{case 0:value.weekdays=Array(1...7);case 1:value.weekdays=[1,2,3,4,5];case 2:value.weekdays=[6,7];case 3:value.weekdays=[value.weekdays.first ?? 1];default:break}})}
 private var time:Binding<Date>{Binding(get:{var calendar=Calendar(identifier:.gregorian);calendar.timeZone=TimeZone(identifier:value.timezone) ?? .current;return calendar.date(from:DateComponents(year:2001,month:1,day:15,hour:value.hour,minute:value.minute)) ?? Date()},set:{var calendar=Calendar(identifier:.gregorian);calendar.timeZone=TimeZone(identifier:value.timezone) ?? .current;value.hour=calendar.component(.hour,from:$0);value.minute=calendar.component(.minute,from:$0)})}
 var body:some View {
  NavigationStack {
   Form {
    Section{TextField("Task name",text:$value.title)}
    Section("What should this agent do?"){TextEditor(text:$value.prompt).frame(minHeight:180).accessibilityLabel("Task prompt")}
    Section("Schedule") {
     DatePicker("Time",selection:time,displayedComponents:.hourAndMinute).environment(\.timeZone,TimeZone(identifier:value.timezone) ?? .current)
     Picker("Repeat",selection:repeatKind){Text("Every day").tag(0);Text("Weekdays").tag(1);Text("Weekends").tag(2);Text("Weekly").tag(3);if repeatKind.wrappedValue==4{Text("Custom days").tag(4)}}
     if repeatKind.wrappedValue==3{Picker("Day",selection:Binding(get:{value.weekdays.first ?? 1},set:{value.weekdays=[$0]})){ForEach(1...7,id:\.self){Text(["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"][$0-1]).tag($0)}}}
     if repeatKind.wrappedValue==4{Text(taskDays(value.weekdays)).font(.footnote).foregroundStyle(.secondary)}
     NavigationLink{AgentTimeZonePicker(selection:$value.timezone)}label:{LabeledContent("Time zone",value:value.timezone.replacingOccurrences(of:"_",with:" "))}
    }
    if value.expectedVersion>0{Section{Toggle("Enabled",isOn:$value.enabled)}}
    Section{Text(value.expectedVersion==0 ? "This task will be saved paused. Enable it from its detail page when you’re ready." : "Pausing stops future runs. An active run can be cancelled from its activity.").font(.footnote).foregroundStyle(.secondary);Text("Runs use this task prompt and enabled agent preferences. They do not scan your record library or send external messages.").font(.footnote).foregroundStyle(.secondary)}
    if let error=model.error{Text(error).font(.footnote).foregroundStyle(.red)}
   }.disabled(model.busy).navigationTitle(value.expectedVersion==0 ? "New task":"Edit task").navigationBarTitleDisplayMode(.inline)
    .toolbar{ToolbarItem(placement:.cancellationAction){Button("Cancel"){dismiss()}.disabled(model.busy)};ToolbarItem(placement:.confirmationAction){Button(model.busy ? "Saving…":"Save"){Task{if await model.saveTask(value){dismiss()}}}.disabled(model.busy||value.title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty||value.prompt.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty).accessibilityIdentifier("agent-task-save")}}
  }.tint(liveGreen).interactiveDismissDisabled(model.busy)
 }
}
struct AgentTimeZonePicker:View {
 @Binding var selection:String
 @State private var query=""
 @Environment(\.dismiss) private var dismiss
 private var zones:[String]{TimeZone.knownTimeZoneIdentifiers.filter{query.isEmpty||$0.localizedCaseInsensitiveContains(query)}}
 var body:some View{
  List(zones,id:\.self){zone in Button{selection=zone;dismiss()}label:{HStack{Text(zone.replacingOccurrences(of:"_",with:" "));Spacer();if zone==selection{Image(systemName:"checkmark")}}}}
  .overlay{if zones.isEmpty{ContentUnavailableView("No matching time zone",systemImage:"magnifyingglass",description:Text("Try a city or region name, such as Shanghai or Europe."))}}
  .safeAreaInset(edge:.bottom){TormieSearchBar(prompt:"Search time zones",query:$query,identifier:"agent-timezone-search")}
  .navigationTitle("Time zone")
 }
}
struct AgentTaskDetail:View {
 private struct HistoryScope:Equatable {
  let ownerEpoch:UUID?
  let agentID:String
  let taskID:String
  let sequence:Int

  func identifiesSameTask(as other:Self)->Bool {
   ownerEpoch==other.ownerEpoch && agentID==other.agentID && taskID==other.taskID
  }
 }
 let store:WorkspaceStore
 @Bindable var model:AgentSpaceModel
 let initial:AgentSpaceTask
 let agentID:String
 @State private var history:[AgentTaskOccurrence]=[]
 @State private var historyRequest:UUID?
 @State private var loadedHistoryScope:HistoryScope?
 @State private var historyError:String?
 @State private var source:SourcePresentation?
 @State private var editing=false
 @State private var startingRun=false
 @State private var pendingRunID:String?
 @State private var runKey=UUID().uuidString
 private var task:AgentSpaceTask{model.tasks.first{$0.id==initial.id} ?? initial}
 private var historyScope:HistoryScope {
  HistoryScope(ownerEpoch:store.connectionOwnerEpoch,agentID:agentID,taskID:initial.id,sequence:store.scheduledRunSequence(for:agentID))
 }
 private var hasLoadedHistory:Bool{loadedHistoryScope?.identifiesSameTask(as:historyScope)==true}
 private var visibleHistory:[AgentTaskOccurrence]{hasLoadedHistory ? history : []}
 private func isActive(_ run:ServiceRun)->Bool {["pending","running"].contains(run.status)}
 private func ownsTask(_ scope:HistoryScope)->Bool {
  scope.ownerEpoch != nil && scope.identifiesSameTask(as:historyScope) && model.owner==store.identity && model.agentID==scope.agentID
 }
 private var canStartRun:Bool {
  ownsTask(historyScope) && loadedHistoryScope==historyScope && historyError==nil
   && !startingRun && !model.busy && pendingRunID==nil
   && !visibleHistory.contains(where:{isActive($0.run)}) && model.runtime?.configured==true
 }
 var body:some View {
  let scope=historyScope
  List {
   Section{Text(task.title).font(.title3.weight(.semibold));Text(task.prompt).textSelection(.enabled)}
   Section("Schedule") {
    LabeledContent("Status",value:task.enabled ? "Enabled":"Paused")
    LabeledContent("Time",value:taskClock(task.hour,task.minute,task.timezone))
    LabeledContent("Repeat",value:taskDays(task.weekdays))
    if let next=task.nextRunAt,let date=RecordTimestamp.date(next){LabeledContent("Next run"){Text(taskDate(date,task.timezone))}}
    Button(task.enabled ? "Pause task":"Enable task"){var value=task.draft;value.enabled.toggle();Task{_=await model.saveTask(value)}}.disabled(model.busy||(!task.enabled && model.runtime?.configured != true))
    Button("Run now",action:startRun).disabled(!canStartRun)
    if model.runtime?.configured != true{Text("AI isn’t configured on this service. Your task can remain paused.").font(.footnote).foregroundStyle(.secondary)}
   }
   Section("Activity") {
    if pendingRunID != nil {Text("Run requested…").foregroundStyle(.secondary)}
    else if visibleHistory.isEmpty && historyError==nil{Text(hasLoadedHistory ? "No runs yet.":"Loading activity…").foregroundStyle(.secondary)}
    if let historyError{Text(historyError).font(.footnote).foregroundStyle(.red)}
    ForEach(visibleHistory){occurrence in VStack(alignment:.leading,spacing:8){HStack{Text(occurrence.run.status.capitalized).font(.subheadline.weight(.medium));Spacer();if let date=RecordTimestamp.date(occurrence.createdAt){Text(date,style:.date).font(.caption).foregroundStyle(.secondary)}}
      if let error=occurrence.run.error?.message{Text(error).font(.footnote).foregroundStyle(.secondary)}
      if let partial=occurrence.run.partialText,!partial.isEmpty{Text(partial).font(.subheadline).lineLimit(5)}
      if let references=occurrence.run.memorySources,!references.isEmpty {
       Text(occurrence.run.spaceVersion.map{"Curated Memory · space v\($0)"} ?? "Curated Memory sources").font(.caption).foregroundStyle(.secondary)
       SourcePreviewButton(sources: references, heading: "Memory evidence", label: "Memory evidence") { reference in
        source = SourcePresentation(reference: reference, originID: "task-memory:" + occurrence.id)
       }
      }
      if ["pending","running","awaiting_approval"].contains(occurrence.run.status),let id=occurrence.run.id {
       Button("Cancel run"){Task{guard ownsTask(scope)else{return};await model.cancelRun(id);if ownsTask(scope){await refreshHistory(for:historyScope)}}}
      }
     }.padding(.vertical,6)}
   }
   if let error=model.error{Text(error).font(.footnote).foregroundStyle(.red)}
  }.navigationTitle("Scheduled task").toolbar{ToolbarItem(placement:.primaryAction){Button("Edit"){editing=true}}}
   .sheet(isPresented:$editing){AgentTaskEditor(model:model,initial:task.draft)}
   .sheet(item:$source){LiveSourceSheet(store:store,source:$0.reference)}
   .task(id:scope){await refreshHistory(for:scope)}
   .refreshable{await model.reload();await refreshHistory(for:historyScope)}
 }
 private func startRun(){
  guard canStartRun else{return}
  let scope=historyScope
  startingRun=true
  Task {
   defer{startingRun=false}
   guard ownsTask(scope) else{return}
   guard let run=await model.runTask(scope.taskID,key:runKey),ownsTask(scope) else{return}
   runKey=UUID().uuidString
   if isActive(run),let id=run.id,!visibleHistory.contains(where:{$0.run.id==id}){pendingRunID=id}
   await refreshHistory(for:historyScope)
  }
 }
 private func refreshHistory(for scope:HistoryScope)async {
  guard scope==historyScope,ownsTask(scope) else{return}
  if let loadedHistoryScope,!loadedHistoryScope.identifiesSameTask(as:scope){pendingRunID=nil;historyError=nil}
  let request=UUID()
  historyRequest=request
  func isCurrent()->Bool {
   !Task.isCancelled && historyRequest==request && historyScope==scope && ownsTask(scope)
  }
  do {
   let rows=try await model.history(scope.taskID)
   guard isCurrent()else{return}
   history=rows;loadedHistoryScope=scope;historyError=nil
   // History is bounded to the latest 20 occurrences. A full page can
   // already have moved past an old receipt during a long disconnect.
   if let pendingRunID,rows.count>=20 || rows.contains(where:{$0.run.id==pendingRunID}){self.pendingRunID=nil}
  }catch is CancellationError {} catch {
   if isCurrent(){historyError="Couldn’t refresh task activity. Pull down to try again."}
  }
 }
}
private func taskClock(_ hour:Int,_ minute:Int,_ timezone:String)->String{String(format:"%02d:%02d",hour,minute)+" · "+timezone.replacingOccurrences(of:"_",with:" ")}

private func taskDays(_ days:[Int])->String{if days==Array(1...7){return "Every day"};if days==[1,2,3,4,5]{return "Weekdays"};if days==[6,7]{return "Weekends"};return days.filter{(1...7).contains($0)}.map{["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][$0-1]}.joined(separator:", ")}
private func taskDate(_ date:Date,_ zone:String)->String{var format=Date.FormatStyle(date:.abbreviated,time:.shortened);format.timeZone=TimeZone(identifier:zone) ?? .current;return date.formatted(format)}
