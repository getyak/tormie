import SwiftUI

extension AgentSpaceModel {
 var sortedTasks:[AgentSpaceTask] {
  tasks.sorted { ($0.nextRunAt ?? $0.scheduledAt ?? "~") < ($1.nextRunAt ?? $1.scheduledAt ?? "~") }
 }
 func scheduleSummary(_ language: InterfaceLanguage) -> String {
  guard tasksReady else{return language.text(error==nil ? .autoLoading : .prefsTryAgain)}
  let review=tasks.filter{$0.pendingReview==true}.count
  if review>0{
   return language.text(review==1 ? .iosAutoReviewOne : .iosAutoReviewMany)
    .replacingOccurrences(of: "{count}", with: String(review))
  }
  let count=language.text(tasks.count==1 ? .iosAutoOneTask : .iosAutoManyTasks)
   .replacingOccurrences(of: "{count}", with: String(tasks.count))
  if tasksPaused{return language.text(.iosAutoPaused)}
  if let next=sortedTasks.first(where:{$0.enabled})?.nextRunAt,let date=RecordTimestamp.date(next){
   let formatted=date.formatted(Date.FormatStyle(date:.abbreviated,time:.shortened)
    .locale(Locale(identifier: language.rawValue)))
   let nextText=language.text(.iosAutoNext).replacingOccurrences(of: "{date}", with: formatted)
   return count+" · "+nextText
  }
  return tasks.isEmpty ? language.text(.iosAutoNothingScheduled) : count
 }
}

private extension AgentSpaceTask {
 var group:String {
  if ended==true{return "Ended"}
  if pendingReview==true{return "Needs review"}
  if !enabled{return "Paused"}
  return trigger=="note.created" ? "On new notes":"Upcoming"
 }
 var detailLine:String {
  guard let rrule else{return trigger=="note.created" ? "When a note is added":taskDays(draft.weekdays)+" · "+taskClock(draft.hour,draft.minute,timezone)}
  var parts=[TaskRule.cadence(rrule)]
  if ended != true,let iso=nextRunAt ?? scheduledAt,let date=RecordTimestamp.date(iso){parts.append(taskDate(date,timezone))}
  parts.append(timezone)
  return parts.joined(separator:" · ")
 }
}

struct AgentSpaceActivity:View {
 let store:WorkspaceStore
 @Bindable var model:AgentSpaceModel
 var onEdit:(AgentTaskDraft)->Void
 var body:some View {
  VStack(alignment:.leading,spacing:16) {
   HStack {
    Text("Scheduled tasks").font(.headline)
    Spacer()
    Button {
     var value=AgentTaskDraft()
     value.agentID=model.agentID
     if model.runtime?.scheduleRules==true {value.rrule=TaskRule.make(Date().addingTimeInterval(3600),zone:value.timezone)}
     onEdit(value)
    }label:{Label("Add",systemImage:"plus").frame(minHeight:44).contentShape(Rectangle())}
     .accessibilityIdentifier("agent-add-task").disabled(!model.tasksReady)
   }
   if model.tasksPaused {
    Label("Automatic runs are paused for this account. Change Proactive Mode in Automations.",systemImage:"pause.circle").font(.subheadline)
   }
   if let error=model.error {
    Text(error).font(.footnote).foregroundStyle(.secondary)
    Button("Try again"){Task{await model.reload()}}
   }else if !model.tasksReady {ProgressView()}
   else if model.tasks.isEmpty {
    VStack(spacing:10){
     Image(systemName:"calendar.badge.clock").font(.largeTitle).foregroundStyle(liveGreen)
     Text("Nothing scheduled").font(.headline)
     Text("Ask in Main or add a task here. You choose when to enable it.").font(.subheadline).foregroundStyle(.secondary)
    }.padding(24).multilineTextAlignment(.center).frame(maxWidth:.infinity).background(livePaper,in:RoundedRectangle(cornerRadius:20))
   }
   ForEach(["Needs review","Upcoming","On new notes","Paused","Ended"],id:\.self){group in
    let rows=model.sortedTasks.filter{$0.group==group}
    if !rows.isEmpty {
     Text(group).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
     ForEach(rows){item in
      NavigationLink{AgentTaskDetail(store:store,model:model,initial:item,agentID:item.agentID ?? model.agentID)}label:{
       SpaceRowLabel(symbol:item.pendingReview==true ? "clock.badge.questionmark":item.enabled ? "clock":"pause.circle",title:item.title,detail:item.detailLine)
      }.buttonStyle(.plain).background(livePaper,in:RoundedRectangle(cornerRadius:16))
     }
    }
   }
  }.frame(maxWidth:.infinity,alignment:.leading)
 }
}

private struct ScheduleFields:View {
 @Binding var value:AgentTaskDraft
 let original:String
 private var repeatRule:String {TaskRule.suffix(value.rrule ?? "")}
 private var date:Date {TaskRule.start(value.rrule ?? "",zone:value.timezone) ?? Date()}
 var body:some View {
  DatePicker("Starts",selection:Binding(get:{date},set:{value.rrule=TaskRule.make($0,zone:value.timezone,repeatRule:repeatRule)}))
   .environment(\.timeZone,TimeZone(identifier:value.timezone) ?? .current)
  Picker("Repeat",selection:Binding(get:{repeatRule},set:{value.rrule=TaskRule.make(date,zone:value.timezone,repeatRule:$0)})){
   ForEach(TaskRule.choices,id:\.self){Text(TaskRule.cadence($0)).tag($0)}
   if !TaskRule.choices.contains(original){Text(TaskRule.cadence(original)).tag(original)}
  }
  if !TaskRule.choices.contains(repeatRule){Text(repeatRule).font(.caption.monospaced()).foregroundStyle(.secondary)}
  NavigationLink {
   AgentTimeZonePicker(selection:Binding(get:{value.timezone},set:{zone in
    let wall=TaskRule.formatter(value.timezone).string(from:date)
    if let changed=TaskRule.formatter(zone).date(from:wall){
     value.rrule=TaskRule.make(changed,zone:zone,repeatRule:repeatRule)
     value.timezone=zone
    }
   }))
  }label:{LabeledContent("Time zone",value:value.timezone)}
 }
}

private let noteTriggers = ["note.created", "digest.daily", "digest.weekly"]
private func triggerLabel(_ trigger: String) -> String {
 switch trigger {
 case "note.created": "After a new text note"
 case "digest.daily": "Daily digest"
 case "digest.weekly": "Weekly digest"
 default: "Scheduled"
 }
}
private struct TriggerDisclosure: View {
 let trigger: String
 var body: some View {
  VStack(alignment: .leading, spacing: 6) {
   Text(triggerLabel(trigger)).font(.subheadline.weight(.medium))
   Text(trigger == "note.created" ? "Checks new Mac and Web text notes unless you requested a reply." : "Reviews new Mac and Web text notes since the last check.")
   Text("Enabling shares eligible text with the AI provider. Imports and attachments stay out. Only useful findings appear in Chat.")
  }.font(.footnote).foregroundStyle(.secondary)
 }
}

struct AgentTaskEditor:View {
 @Bindable var model:AgentSpaceModel
 @State private var value:AgentTaskDraft
 @Environment(\.dismiss) private var dismiss
 let original:String
 init(model:AgentSpaceModel,initial:AgentTaskDraft){original=TaskRule.suffix(initial.rrule ?? "");self.model=model;_value=State(initialValue:initial)}
 private var repeatKind:Binding<Int>{Binding(get:{if value.weekdays==Array(1...7){return 0};if value.weekdays==[1,2,3,4,5]{return 1};if value.weekdays==[6,7]{return 2};return value.weekdays.count==1 ? 3:4},set:{switch $0{case 0:value.weekdays=Array(1...7);case 1:value.weekdays=[1,2,3,4,5];case 2:value.weekdays=[6,7];case 3:value.weekdays=[value.weekdays.first ?? 1];default:break}})}
 private var time:Binding<Date>{Binding(get:{var calendar=Calendar(identifier:.gregorian);calendar.timeZone=TimeZone(identifier:value.timezone) ?? .current;return calendar.date(from:DateComponents(year:2001,month:1,day:15,hour:value.hour,minute:value.minute)) ?? Date()},set:{var calendar=Calendar(identifier:.gregorian);calendar.timeZone=TimeZone(identifier:value.timezone) ?? .current;value.hour=calendar.component(.hour,from:$0);value.minute=calendar.component(.minute,from:$0)})}
 private var triggerChoice:Binding<String> {
  Binding(get:{ value.trigger ?? "" },set:{ trigger in
   value.trigger=trigger.isEmpty ? nil : trigger
   value.rrule=trigger.isEmpty && model.runtime?.scheduleRules==true ? TaskRule.make(Date().addingTimeInterval(3600),zone:value.timezone) : nil
   value.weekdays=trigger=="digest.weekly" ? [1] : Array(1...7)
  })
 }
 var body:some View {
  NavigationStack {
   Form {
    Section{TextField("Task name",text:$value.title)}
    Section("What should this agent do?"){TextEditor(text:$value.prompt).frame(minHeight:180).accessibilityLabel("Task prompt")}
    Section("Schedule") {
     if value.expectedVersion==0 && model.runtime?.agentTaskTriggers==true {
      Picker("When to run",selection:triggerChoice) {
       Text("Scheduled").tag("")
       ForEach(noteTriggers,id:\.self){Text(triggerLabel($0)).tag($0)}
      }
     }
     if let trigger=value.trigger {TriggerDisclosure(trigger:trigger)}
     if value.trigger=="note.created" {EmptyView()}
     else if value.rrule != nil {ScheduleFields(value:$value,original:original)} else {
     DatePicker("Time",selection:time,displayedComponents:.hourAndMinute).environment(\.timeZone,TimeZone(identifier:value.timezone) ?? .current)
     if value.trigger==nil {Picker("Repeat",selection:repeatKind){Text("Every day").tag(0);Text("Weekdays").tag(1);Text("Weekends").tag(2);Text("Weekly").tag(3);if repeatKind.wrappedValue==4{Text("Custom days").tag(4)}}}
     if repeatKind.wrappedValue==3{Picker("Day",selection:Binding(get:{value.weekdays.first ?? 1},set:{value.weekdays=[$0]})){ForEach(1...7,id:\.self){Text(["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"][$0-1]).tag($0)}}}
     if repeatKind.wrappedValue==4{Text(taskDays(value.weekdays)).font(.footnote).foregroundStyle(.secondary)}
     NavigationLink{AgentTimeZonePicker(selection:$value.timezone)}label:{LabeledContent("Time zone",value:value.timezone.replacingOccurrences(of:"_",with:" "))}
     }
    }
    if value.expectedVersion>0{Section{Toggle("Enabled",isOn:$value.enabled)}}
    Section{Text(value.expectedVersion==0 ? "This task will be saved paused. Enable it from its detail page when you’re ready." : "Pausing stops future runs. An active run can be cancelled from its activity.").font(.footnote).foregroundStyle(.secondary);if value.trigger==nil {Text("Runs use this task prompt and enabled agent preferences. They do not scan your record library or send external messages.").font(.footnote).foregroundStyle(.secondary)}}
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
 @Environment(\.dismiss) private var dismiss
 @State private var confirmingDelete=false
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
 private var editableTrigger:Bool {
  task.trigger == nil || (model.runtime?.agentTaskTriggers == true && noteTriggers.contains(task.trigger ?? ""))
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
    LabeledContent("Status",value:task.statusLabel)
    if let rule=task.rrule {
     LabeledContent("Repeat",value:TaskRule.cadence(rule))
     LabeledContent("Time zone",value:task.timezone)
     if !task.enabled,task.ended != true,let iso=task.scheduledAt,let date=RecordTimestamp.date(iso){
      LabeledContent("Scheduled for",value:taskDate(date,task.timezone))
      if date<Date(){Text("Check the start date before enabling.").foregroundStyle(.secondary)}
     }
     Text("Replies appear in Main. Runs use the saved prompt without chat history or tools.").font(.footnote).foregroundStyle(.secondary)
     DisclosureGroup("Schedule rule"){Text(rule).font(.caption.monospaced()).textSelection(.enabled)}
     if model.tasksPaused {Text("Automatic runs are paused for this account.").font(.footnote)}
    }else{
     Text(task.detailLine)
    }
    if let next=task.nextRunAt,let date=RecordTimestamp.date(next){LabeledContent("Next run"){Text(taskDate(date,task.timezone))}}
    if let trigger=task.trigger,noteTriggers.contains(trigger){TriggerDisclosure(trigger:trigger)}
    if task.ended != true && editableTrigger {
     Button{var value=task.draft;value.enabled.toggle();Task{_=await model.saveTask(value)}} label:{
      Text(task.enabled ? "Pause task":task.pendingReview==false ? "Resume task":"Enable task").frame(maxWidth:.infinity,minHeight:36)
     }.buttonStyle(.borderedProminent).tint(liveGreen)
      .disabled(model.busy || (!task.enabled && model.runtime?.configured != true))
    }else if task.trigger != nil {Text("Manage this trigger on Mac.").font(.footnote)}
    if task.trigger==nil {Button("Run now",action:startRun).disabled(!canStartRun)}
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
   if task.rrule != nil {
    Button("Delete task",role:.destructive){confirmingDelete=true}.disabled(model.busy)
   }
  }.navigationTitle("Scheduled task").navigationBarTitleDisplayMode(.inline)
   .toolbar{ToolbarItem(placement:.primaryAction){if editableTrigger{Button("Edit"){editing=true}}}}
   .confirmationDialog("Delete this scheduled task?",isPresented:$confirmingDelete,titleVisibility:.visible){
    Button("Delete task",role:.destructive){Task{if await model.removeTask(task.id){dismiss()}}}
   }message:{Text("Future runs will stop. Previous replies stay in Main.")}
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

extension WorkspaceStore {
 // Only replace references already issued by the service, never derive a
 // control from assistant markdown or from a title match.
 func reconcileScheduleCards(_ model:AgentSpaceModel) {
  guard identity != nil,model.owner==identity,model.agentID=="tormie",
    model.runtime?.scheduleRules==true,model.tasksReady,var messages=state?.messages else{return}
  let cards=model.tasks.compactMap(\.card)
  for index in messages.indices {
   guard let prior=messages[index].scheduleCards else{continue}
   messages[index].scheduleCards=prior.compactMap{old in
    guard let card=cards.first(where:{$0.id==old.id})else{return nil}
    return card.version>=old.version ? card:old
   }
  }
  if messages != state?.messages{state?.messages=messages}
 }
}

struct ChatScheduleButton:View {
 let store:WorkspaceStore
 let card:ChatScheduleCard
 @State private var showing=false
 private var status:String {
  switch card.state {case "draft":"Needs review";case "active":"Enabled";case "ended":"Ended";default:"Paused"}
 }
 var body:some View {
  Button{showing=true}label:{
   VStack(alignment:.leading,spacing:7){
    Label(status,systemImage:"calendar.badge.clock").font(.subheadline.weight(.medium)).foregroundStyle(liveGreen)
    Text(card.title).font(.headline).foregroundStyle(liveInk)
    if card.state != "ended",let iso=card.scheduledAt,let date=RecordTimestamp.date(iso){
     Text(taskDate(date,card.timezone)).font(.body).foregroundStyle(liveInk)
    }
    Text(TaskRule.cadence(card.rrule)+" · "+card.timezone).font(.footnote).foregroundStyle(liveReadingAnnotation)
    HStack {Text(card.state=="draft" ? "Review and enable":"Manage task");Spacer();Image(systemName:"chevron.right")}
     .font(.subheadline.weight(.semibold)).foregroundStyle(liveGreen).padding(.top,4)
   }.fixedSize(horizontal:false,vertical:true).padding(15).frame(maxWidth:.infinity,alignment:.leading)
    .background(livePaper,in:RoundedRectangle(cornerRadius:16))
    .overlay(RoundedRectangle(cornerRadius:16).stroke(liveGreen.opacity(0.24)))
  }.buttonStyle(TormiePressStyle()).accessibilityIdentifier("chat-schedule-card")
   .sheet(isPresented:$showing){ScheduleReview(store:store,id:card.id)}
 }
}

private struct ScheduleReview:View {
 let store:WorkspaceStore
 let id:String
 @State private var model=AgentSpaceModel()
 @Environment(\.dismiss) private var dismiss
 var body:some View {
  NavigationStack {
   Group {
    if let item=model.tasks.first(where:{$0.id==id && $0.rrule != nil}),model.owner==store.identity {
     AgentTaskDetail(store:store,model:model,initial:item,agentID:"tormie")
    }else if let error=model.error{
     ContentUnavailableView{Label("Couldn’t refresh task",systemImage:"wifi.exclamationmark")}
      description:{Text(error)} actions:{Button("Try again"){Task{await model.reload()}}}
    }else if model.tasksReady{
     ContentUnavailableView("Task unavailable",systemImage:"calendar.badge.exclamationmark")
    }else{ProgressView("Opening task…")}
   }.toolbar{ToolbarItem(placement:.cancellationAction){Button("Done"){dismiss()}}}
  }.task(id:store.connectionOwnerEpoch){
    guard store.connectionOwnerEpoch != nil else{dismiss();return}
    await model.openTaskReview(owner:store.identity,client:store.client)
   }.onDisappear{store.reconcileScheduleCards(model);model.deactivate()}
 }
}
