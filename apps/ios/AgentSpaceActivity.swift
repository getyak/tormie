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
 func localizedGroup(_ language:InterfaceLanguage)->String {
  switch group {
  case "Ended": return language.text(.agentGroupsEnded)
  case "Needs review": return language.text(.agentGroupsNeedsReview)
  case "Paused": return language.text(.autoPaused)
  case "On new notes": return language.text(.agentGroupsOnNewNotes)
  default: return language.text(.agentGroupsUpcoming)
  }
 }
 func localizedStatus(_ language:InterfaceLanguage)->String {
  ended==true ? language.text(.agentGroupsEnded) : pendingReview==true ? language.text(.agentGroupsNeedsReview) : enabled ? language.text(.agentEnabled) : language.text(.autoPaused)
 }
 func localizedDetailLine(_ language:InterfaceLanguage)->String {
  guard let rrule else{return trigger=="note.created" ? language.text(.iosTaskWhenNoteAdded) : taskDays(draft.weekdays,language)+" · "+taskClock(draft.hour,draft.minute,timezone)}
  var parts=[TaskRule.localizedCadence(rrule,language)]
  if ended != true,let iso=nextRunAt ?? scheduledAt,let date=RecordTimestamp.date(iso){parts.append(taskDate(date,timezone,language))}
  parts.append(timezone)
  return parts.joined(separator:" · ")
 }
}
private extension TaskRule {
 static func localizedCadence(_ rule:String,_ language:InterfaceLanguage)->String {
  let raw=rule.hasPrefix("RRULE:") ? rule:suffix(rule)
  if let index=choices.firstIndex(of:raw){
   return language.text([.agentOnce,.agentHourly,.agentDaily,.agentWeekdays,.agentWeekly,.agentMonthly][index])
  }
  let fields=raw.dropFirst(6).split(separator:";").map{$0.split(separator:"=")}
  if fields.contains(where:{$0==["COUNT","1"]}){return language.text(.agentOnce)}
  let units:[String:InterfaceMessage]=["MINUTELY":.agentUnitMinute,"HOURLY":.agentUnitHour,"DAILY":.agentUnitDay,"WEEKLY":.agentUnitWeek,"MONTHLY":.agentUnitMonth]
  if fields.count==2,let freq=fields.first(where:{$0.first=="FREQ"})?.last,
    let message=units[String(freq)],
    let count=fields.first(where:{$0.first=="INTERVAL"})?.last {return language.text(message).replacingOccurrences(of:"{count}",with:String(count))}
  return language.text(.agentCustomSchedule)
 }
}
private func taskRunStatus(_ status:String,_ language:InterfaceLanguage)->String {
 switch status {
 case "pending": return language.text(.iosTaskStatusPending)
 case "running": return language.text(.iosTaskStatusRunning)
 case "awaiting_approval": return language.text(.iosTaskStatusAwaiting)
 case "waiting_for_agent": return language.text(.notesWorkWaiting)
 case "complete": return language.text(.iosToolCompleted)
 case "succeeded": return language.text(.iosTaskStatusSucceeded)
 case "failed": return language.text(.chatToolFailed)
 case "cancelled","canceled": return language.text(.iosTaskStatusCanceled)
 default: return status.capitalized
 }
}

struct AgentSpaceActivity:View {
 let store:WorkspaceStore
 @Bindable var model:AgentSpaceModel
 @Environment(\.interfaceLanguage) private var language
 var onEdit:(AgentTaskDraft)->Void
 var body:some View {
  VStack(alignment:.leading,spacing:16) {
   HStack {
    Text(language.text(.agentScheduledTasks)).font(.headline)
    Spacer()
    Button {
     var value=AgentTaskDraft()
     value.agentID=model.agentID
     if model.runtime?.scheduleRules==true {value.rrule=TaskRule.make(Date().addingTimeInterval(3600),zone:value.timezone)}
     onEdit(value)
    }label:{Label(language.text(.iosCapabilityAdd),systemImage:"plus").frame(minHeight:44).contentShape(Rectangle())}
     .accessibilityIdentifier("agent-add-task").disabled(!model.tasksReady)
   }
   if model.tasksPaused {
    Label(language.text(.iosTaskPausedBanner),systemImage:"pause.circle").font(.subheadline)
   }
   if let error=model.error {
    Text(error).font(.footnote).foregroundStyle(.secondary)
    Button(language.text(.prefsTryAgain)){Task{await model.reload()}}
   }else if !model.tasksReady {ProgressView()}
   else if model.tasks.isEmpty {
    VStack(spacing:10){
     Image(systemName:"calendar.badge.clock").font(.largeTitle).foregroundStyle(liveGreen)
     Text(language.text(.iosAutoNothingScheduled)).font(.headline)
     Text(language.text(.iosTaskEmptyHint)).font(.subheadline).foregroundStyle(.secondary)
    }.padding(24).multilineTextAlignment(.center).frame(maxWidth:.infinity).background(livePaper,in:RoundedRectangle(cornerRadius:20))
   }
   ForEach(["Needs review","Upcoming","On new notes","Paused","Ended"],id:\.self){group in
    let rows=model.sortedTasks.filter{$0.group==group}
    if !rows.isEmpty {
     Text(rows.first?.localizedGroup(language) ?? group).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
     ForEach(rows){item in
      NavigationLink{AgentTaskDetail(store:store,model:model,initial:item,agentID:item.agentID ?? model.agentID)}label:{
       SpaceRowLabel(symbol:item.pendingReview==true ? "clock.badge.questionmark":item.enabled ? "clock":"pause.circle",title:item.title,detail:item.localizedDetailLine(language))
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
 @Environment(\.interfaceLanguage) private var language
 private var repeatRule:String {TaskRule.suffix(value.rrule ?? "")}
 private var date:Date {TaskRule.start(value.rrule ?? "",zone:value.timezone) ?? Date()}
 var body:some View {
  DatePicker(language.text(.agentScheduleStarts),selection:Binding(get:{date},set:{value.rrule=TaskRule.make($0,zone:value.timezone,repeatRule:repeatRule)}))
   .environment(\.timeZone,TimeZone(identifier:value.timezone) ?? .current)
  Picker(language.text(.agentScheduleRepeat),selection:Binding(get:{repeatRule},set:{value.rrule=TaskRule.make(date,zone:value.timezone,repeatRule:$0)})){
   ForEach(TaskRule.choices,id:\.self){Text(TaskRule.localizedCadence($0,language)).tag($0)}
   if !TaskRule.choices.contains(original){Text(TaskRule.localizedCadence(original,language)).tag(original)}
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
  }label:{LabeledContent(language.text(.iosTimeZone),value:value.timezone)}
 }
}

private let noteTriggers = ["note.created", "digest.daily", "digest.weekly"]
private func triggerLabel(_ trigger: String, _ language: InterfaceLanguage) -> String {
 switch trigger {
 case "note.created": language.text(.iosTaskTriggerAfterNote)
 case "digest.daily": language.text(.agentDailyDigest)
 case "digest.weekly": language.text(.agentWeeklyDigest)
 default: language.text(.autoScheduled)
 }
}
private struct TriggerDisclosure: View {
 let trigger: String
 @Environment(\.interfaceLanguage) private var language
 var body: some View {
  VStack(alignment: .leading, spacing: 6) {
   Text(triggerLabel(trigger, language)).font(.subheadline.weight(.medium))
   Text(language.text(trigger == "note.created" ? .iosTaskTriggerNoteDetail : .iosTaskTriggerDigestDetail))
   Text(language.text(.iosTaskTriggerPrivacy))
  }.font(.footnote).foregroundStyle(.secondary)
 }
}

struct AgentTaskEditor:View {
 @Bindable var model:AgentSpaceModel
 @State private var value:AgentTaskDraft
 @Environment(\.dismiss) private var dismiss
 @Environment(\.interfaceLanguage) private var language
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
    Section{TextField(language.text(.iosTaskName),text:$value.title)}
    Section(language.text(.iosTaskPromptHeading)){TextEditor(text:$value.prompt).frame(minHeight:180).accessibilityLabel(language.text(.agentTaskPrompt))}
    Section(language.text(.cardSchedule)) {
     if value.expectedVersion==0 && model.runtime?.agentTaskTriggers==true {
      Picker(language.text(.agentWhenToRun),selection:triggerChoice) {
       Text(language.text(.autoScheduled)).tag("")
       ForEach(noteTriggers,id:\.self){Text(triggerLabel($0, language)).tag($0)}
      }
     }
     if let trigger=value.trigger {TriggerDisclosure(trigger:trigger)}
     if value.trigger=="note.created" {EmptyView()}
     else if value.rrule != nil {ScheduleFields(value:$value,original:original)} else {
     DatePicker(language.text(.iosTaskTime),selection:time,displayedComponents:.hourAndMinute).environment(\.timeZone,TimeZone(identifier:value.timezone) ?? .current)
     if value.trigger==nil {Picker(language.text(.agentScheduleRepeat),selection:repeatKind){Text(language.text(.iosTaskEveryDay)).tag(0);Text(language.text(.agentWeekdays)).tag(1);Text(language.text(.iosTaskWeekends)).tag(2);Text(language.text(.agentWeekly)).tag(3);if repeatKind.wrappedValue==4{Text(language.text(.iosTaskCustomDays)).tag(4)}}}
     if repeatKind.wrappedValue==3{Picker(language.text(.iosTaskDay),selection:Binding(get:{value.weekdays.first ?? 1},set:{value.weekdays=[$0]})){ForEach(1...7,id:\.self){Text(language.text([.agentMonday,.agentTuesday,.agentWednesday,.agentThursday,.agentFriday,.agentSaturday,.agentSunday][$0-1])).tag($0)}}}
     if repeatKind.wrappedValue==4{Text(taskDays(value.weekdays,language)).font(.footnote).foregroundStyle(.secondary)}
     NavigationLink{AgentTimeZonePicker(selection:$value.timezone)}label:{LabeledContent(language.text(.iosTimeZone),value:value.timezone.replacingOccurrences(of:"_",with:" "))}
     }
    }
    if value.expectedVersion>0{Section{Toggle(language.text(.agentEnabled),isOn:$value.enabled)}}
    Section{Text(language.text(value.expectedVersion==0 ? .iosTaskSavedPaused : .iosTaskPauseNote)).font(.footnote).foregroundStyle(.secondary);if value.trigger==nil {Text(language.text(.iosTaskPromptNote)).font(.footnote).foregroundStyle(.secondary)}}
    if let error=model.error{Text(error).font(.footnote).foregroundStyle(.red)}
   }.disabled(model.busy).navigationTitle(language.text(value.expectedVersion==0 ? .agentNewTask : .agentEditTask)).navigationBarTitleDisplayMode(.inline)
    .toolbar{ToolbarItem(placement:.cancellationAction){Button(language.text(.iosCancel)){dismiss()}.disabled(model.busy)};ToolbarItem(placement:.confirmationAction){Button(language.text(model.busy ? .iosSpaceSaving : .iosSave)){Task{if await model.saveTask(value){dismiss()}}}.disabled(model.busy||value.title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty||value.prompt.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty).accessibilityIdentifier("agent-task-save")}}
  }.tint(liveGreen).interactiveDismissDisabled(model.busy)
 }
}
struct AgentTimeZonePicker:View {
 @Binding var selection:String
 @State private var query=""
 @Environment(\.dismiss) private var dismiss
 @Environment(\.interfaceLanguage) private var language
 private var zones:[String]{TimeZone.knownTimeZoneIdentifiers.filter{query.isEmpty||$0.localizedCaseInsensitiveContains(query)}}
 var body:some View{
  List(zones,id:\.self){zone in Button{selection=zone;dismiss()}label:{HStack{Text(zone.replacingOccurrences(of:"_",with:" "));Spacer();if zone==selection{Image(systemName:"checkmark")}}}}
  .overlay{if zones.isEmpty{ContentUnavailableView(language.text(.iosTaskNoTimeZone),systemImage:"magnifyingglass",description:Text(language.text(.iosTaskTimeZoneHint)))}}
  .safeAreaInset(edge:.bottom){TormieSearchBar(prompt:language.text(.iosTaskSearchTimeZones),query:$query,identifier:"agent-timezone-search")}
  .navigationTitle(language.text(.iosTimeZone))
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
 @Environment(\.interfaceLanguage) private var language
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
   Section(language.text(.cardSchedule)) {
    LabeledContent(language.text(.iosTaskStatus),value:task.localizedStatus(language))
    if let rule=task.rrule {
     LabeledContent(language.text(.agentScheduleRepeat),value:TaskRule.localizedCadence(rule,language))
     LabeledContent(language.text(.iosTimeZone),value:task.timezone)
     if !task.enabled,task.ended != true,let iso=task.scheduledAt,let date=RecordTimestamp.date(iso){
      LabeledContent(language.text(.iosTaskScheduledFor),value:taskDate(date,task.timezone,language))
      if date<Date(){Text(language.text(.iosTaskCheckStart)).foregroundStyle(.secondary)}
     }
     Text(language.text(.iosTaskRepliesInMain)).font(.footnote).foregroundStyle(.secondary)
     DisclosureGroup(language.text(.agentScheduleRule)){Text(rule).font(.caption.monospaced()).textSelection(.enabled)}
     if model.tasksPaused {Text(language.text(.iosTaskPausedAccount)).font(.footnote)}
    }else{
     Text(task.localizedDetailLine(language))
    }
    if let next=task.nextRunAt,let date=RecordTimestamp.date(next){LabeledContent(language.text(.iosTaskNextRun)){Text(taskDate(date,task.timezone,language))}}
    if let trigger=task.trigger,noteTriggers.contains(trigger){TriggerDisclosure(trigger:trigger)}
    if task.ended != true && editableTrigger {
     Button{var value=task.draft;value.enabled.toggle();Task{_=await model.saveTask(value)}} label:{
      Text(language.text(task.enabled ? .agentPauseTask : task.pendingReview==false ? .iosTaskResume : .agentEnableTask)).frame(maxWidth:.infinity,minHeight:36)
     }.buttonStyle(.borderedProminent).tint(liveGreen)
      .disabled(model.busy || (!task.enabled && model.runtime?.configured != true))
    }else if task.trigger != nil {Text(language.text(.iosTaskManageOnMac)).font(.footnote)}
    if task.trigger==nil {Button(language.text(.agentRunNow),action:startRun).disabled(!canStartRun)}
    if model.runtime?.configured != true{Text(language.text(.iosTaskNoAI)).font(.footnote).foregroundStyle(.secondary)}
   }
   Section(language.text(.iosSpaceActivity)) {
    if pendingRunID != nil {Text(language.text(.iosTaskRunRequested)).foregroundStyle(.secondary)}
    else if visibleHistory.isEmpty && historyError==nil{Text(language.text(hasLoadedHistory ? .agentNoRunsYet : .chatActivityLoading)).foregroundStyle(.secondary)}
    if let historyError{Text(historyError).font(.footnote).foregroundStyle(.red)}
    ForEach(visibleHistory){occurrence in VStack(alignment:.leading,spacing:8){HStack{Text(taskRunStatus(occurrence.run.status,language)).font(.subheadline.weight(.medium));Spacer();if let date=RecordTimestamp.date(occurrence.createdAt){Text(date,style:.date).font(.caption).foregroundStyle(.secondary)}}
      if let error=occurrence.run.error?.message{Text(error).font(.footnote).foregroundStyle(.secondary)}
      if let partial=occurrence.run.partialText,!partial.isEmpty{Text(partial).font(.subheadline).lineLimit(5)}
      if let references=occurrence.run.memorySources,!references.isEmpty {
       Text(occurrence.run.spaceVersion.map{language.text(.iosTaskCuratedMemoryVersion).replacingOccurrences(of:"{version}",with:String($0))} ?? language.text(.iosTaskCuratedMemorySources)).font(.caption).foregroundStyle(.secondary)
       SourcePreviewButton(sources: references, heading: language.text(.agentMemoryEvidence), label: language.text(.agentMemoryEvidence)) { reference in
        source = SourcePresentation(reference: reference, originID: "task-memory:" + occurrence.id)
       }
      }
      if ["pending","running","awaiting_approval"].contains(occurrence.run.status),let id=occurrence.run.id {
       Button(language.text(.iosTaskCancelRun)){Task{guard ownsTask(scope)else{return};await model.cancelRun(id);if ownsTask(scope){await refreshHistory(for:historyScope)}}}
      }
     }.padding(.vertical,6)}
   }
   if let error=model.error{Text(error).font(.footnote).foregroundStyle(.red)}
   if task.rrule != nil {
    Button(language.text(.iosTaskDelete),role:.destructive){confirmingDelete=true}.disabled(model.busy)
   }
  }.navigationTitle(language.text(.chatScheduleTask)).navigationBarTitleDisplayMode(.inline)
   .toolbar{ToolbarItem(placement:.primaryAction){if editableTrigger{Button(language.text(.iosRecEdit)){editing=true}}}}
   .confirmationDialog(language.text(.iosTaskDeleteConfirm),isPresented:$confirmingDelete,titleVisibility:.visible){
    Button(language.text(.iosTaskDelete),role:.destructive){Task{if await model.removeTask(task.id){dismiss()}}}
   }message:{Text(language.text(.iosTaskDeleteMessage))}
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
   if isCurrent(){historyError=language.text(.iosTaskRefreshFailed)}
  }
 }
}
private func taskClock(_ hour:Int,_ minute:Int,_ timezone:String)->String{String(format:"%02d:%02d",hour,minute)+" · "+timezone.replacingOccurrences(of:"_",with:" ")}

private func taskDays(_ days:[Int],_ language:InterfaceLanguage)->String{if days==Array(1...7){return language.text(.iosTaskEveryDay)};if days==[1,2,3,4,5]{return language.text(.agentWeekdays)};if days==[6,7]{return language.text(.iosTaskWeekends)};return days.filter{(1...7).contains($0)}.map{shortWeekday($0,language)}.joined(separator:", ")}
private func shortWeekday(_ day:Int,_ language:InterfaceLanguage)->String{let formatter=DateFormatter();formatter.locale=Locale(identifier:language.rawValue);formatter.calendar=Calendar(identifier:.gregorian);let symbols=formatter.shortWeekdaySymbols ?? [];let index=day % 7;return symbols.indices.contains(index) ? symbols[index] : ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][day-1]}
private func taskDate(_ date:Date,_ zone:String,_ language:InterfaceLanguage)->String{var format=Date.FormatStyle(date:.abbreviated,time:.shortened);format.timeZone=TimeZone(identifier:zone) ?? .current;format.locale=Locale(identifier:language.rawValue);return date.formatted(format)}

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
 @Environment(\.interfaceLanguage) private var language
 private var status:String {
  switch card.state {case "draft":language.text(.agentGroupsNeedsReview);case "active":language.text(.agentEnabled);case "ended":language.text(.agentGroupsEnded);default:language.text(.autoPaused)}
 }
 var body:some View {
  Button{showing=true}label:{
   VStack(alignment:.leading,spacing:7){
    Label(status,systemImage:"calendar.badge.clock").font(.subheadline.weight(.medium)).foregroundStyle(liveGreen)
    Text(card.title).font(.headline).foregroundStyle(liveInk)
    if card.state != "ended",let iso=card.scheduledAt,let date=RecordTimestamp.date(iso){
     Text(taskDate(date,card.timezone,language)).font(.body).foregroundStyle(liveInk)
    }
    Text(TaskRule.localizedCadence(card.rrule,language)+" · "+card.timezone).font(.footnote).foregroundStyle(liveReadingAnnotation)
    HStack {Text(language.text(card.state=="draft" ? .chatReviewEnable : .chatManageTask));Spacer();Image(systemName:"chevron.right")}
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
 @Environment(\.interfaceLanguage) private var language
 var body:some View {
  NavigationStack {
   Group {
    if let item=model.tasks.first(where:{$0.id==id && $0.rrule != nil}),model.owner==store.identity {
     AgentTaskDetail(store:store,model:model,initial:item,agentID:"tormie")
    }else if let error=model.error{
     ContentUnavailableView{Label(language.text(.iosTaskRefreshFailedShort),systemImage:"wifi.exclamationmark")}
      description:{Text(error)} actions:{Button(language.text(.prefsTryAgain)){Task{await model.reload()}}}
    }else if model.tasksReady{
     ContentUnavailableView(language.text(.iosTaskUnavailable),systemImage:"calendar.badge.exclamationmark")
    }else{ProgressView(language.text(.iosTaskOpening))}
   }.toolbar{ToolbarItem(placement:.cancellationAction){Button(language.text(.iosDone)){dismiss()}}}
  }.task(id:store.connectionOwnerEpoch){
    guard store.connectionOwnerEpoch != nil else{dismiss();return}
    await model.openTaskReview(owner:store.identity,client:store.client)
   }.onDisappear{store.reconcileScheduleCards(model);model.deactivate()}
 }
}
