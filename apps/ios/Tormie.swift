import SwiftUI
import Observation
import AVKit
import PhotosUI
import UniformTypeIdentifiers
import CoreTransferable

private let paper = Color.white
private let cardPaper=Color(red:0.969,green:0.969,blue:0.961)
private let cardLine=Color(red:0.902,green:0.902,blue:0.890)
private let sourceInk=Color(white:0.082)
private let stampInk=Color(red:0.55,green:0.55,blue:0.53)
private func prototypeFont(_ size:CGFloat,medium:Bool=false)->Font{.system(size:size,weight:medium ? .medium:.regular)}
private let clay = Color(red:0.71,green:0.30,blue:0.13)
private let moss = Color(white:0.32)
private let dim = Color.secondary
private func clock(_ t:Double)->String{let s=max(0,Int(t));return String(format:"%d:%02d",s/60,s%60)}

enum Kind:String,Codable {case video,voice,text,file,photo}
struct Record:Identifiable,Codable {
 let id:String
 var kind:Kind
 var time:String
 var date:String
 var words:String
 var url:URL?
 var filename:String = ""
 var poster:Data?
 var duration:Double? = nil
 var pinned:Bool? = nil
}
struct MemorySnapshot:Codable {
 var sourceIDs:[String]=[]
 var appointment="Next Monday · November 2"
 var location="Riverside Books"
 var carry="The photography book"
}
enum Route:Hashable {case record(String),memory}
enum Modal:String,Identifiable {case composer,chat,about,sources,profile,functions,memory,edit,original,search;var id:String{rawValue}}
enum InputMode {case voice,text}

struct ImportedMovie:Transferable {
 let url:URL
 static var transferRepresentation:some TransferRepresentation {
  FileRepresentation(importedContentType:.movie){received in
   let dir=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask).first!
   let out=dir.appendingPathComponent(UUID().uuidString+".mov")
   try FileManager.default.copyItem(at:received.file,to:out)
   return ImportedMovie(url:out)
  }
 }
}

struct AgentSkill:Identifiable,Codable,Equatable {
 var id:String;var title:String;var detail:String;var enabled:Bool
}
struct AgentLink:Identifiable,Codable,Equatable {
 var id=UUID().uuidString;var name="";var url=""
}
struct AgentProfile:Codable,Equatable {
 var name="Tormie"
 var bio="Keep the original. Return when you are ready."
 var useHistory=true
 var autoFeedback=true
 var endpoint=""
 var links:[AgentLink]=[]
 var skills:[AgentSkill]=[
  AgentSkill(id:"relate",title:"Connect past records",detail:"Return to related people, moments and places",enabled:true),
  AgentSkill(id:"brief",title:"Brief replies",detail:"Start with a short reply; continue when you choose",enabled:true),
  AgentSkill(id:"files",title:"Read files",detail:"Reference file excerpts in the conversation",enabled:true)]
 func enabled(_ id:String)->Bool{skills.first{$0.id==id}?.enabled ?? false}
}
struct ThreadMessage:Identifiable,Codable,Equatable {
 var id=UUID().uuidString
 var role:String
 var text:String
 var noteID:String?
 var sourceQuote:String?=nil
 var time:String
}
struct NoteRevision:Codable {
 var noteID:String;var before:String;var after:String;var at:String
}
enum CaptureTarget {case record,conversation}
struct ConversationState:Codable {var messages:[ThreadMessage];var queue:ReplyQueue}


extension TormieModel {
 var supportFolder:URL {FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask).first!.appendingPathComponent(demo ? "Tormie-Prototype-Demo":"Tormie-Prototype")}
 func loadLongTermState(){
  if !demo {
   if let data=try? Data(contentsOf:supportFolder.appendingPathComponent("profile.json")),let p=try? JSONDecoder().decode(AgentProfile.self,from:data){profile=p}
   if let data=try? Data(contentsOf:supportFolder.appendingPathComponent("conversation-state.json")),let state=try? JSONDecoder().decode(ConversationState.self,from:data){messages=state.messages;replyQueue=state.queue;thinking = !replyQueue.isEmpty}
   else if let data=try? Data(contentsOf:supportFolder.appendingPathComponent("conversation.json")),let m=try? JSONDecoder().decode([ThreadMessage].self,from:data){messages=m}
   if let data=try? Data(contentsOf:supportFolder.appendingPathComponent("revisions.json")),let v=try? JSONDecoder().decode([NoteRevision].self,from:data){revisions=v}
  }
  if messages.isEmpty {
   messages=[ThreadMessage(id:"seed-user",role:"user",text:"Help me keep the connections between these moments.",noteID:nil,time:"Yesterday 20:11"),ThreadMessage(id:"seed-agent",role:"assistant",text:"Okay. Your original words stay here. People, plans and changes are kept separately. We can return to this later.",noteID:nil,time:"Yesterday 20:11")]
  }
  persistConversation();saveProfile()
 }
 func saveProfile(){
  if profile.name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {profile.name="Tormie"}
  try? FileManager.default.createDirectory(at:supportFolder,withIntermediateDirectories:true)
  if let data=try? JSONEncoder().encode(profile){try? data.write(to:supportFolder.appendingPathComponent("profile.json"),options:.atomic)}
 }
 func persistConversation(){
  let state=ConversationState(messages:messages,queue:replyQueue)
  if let data=try? JSONEncoder().encode(state){try? data.write(to:supportFolder.appendingPathComponent("conversation-state.json"),options:.atomic)}
  if let data=try? JSONEncoder().encode(messages){try? data.write(to:supportFolder.appendingPathComponent("conversation.json"),options:.atomic)}
 }
 func audit(_ event:String,_ detail:[String:Any]=[:]) {
  guard auditEnabled else{return}
  var row:[String:Any]=["event":event,"uptime":ProcessInfo.processInfo.systemUptime,"page":page,"chatOffset":chatOffset,"bottomDistance":following.distance,"following":following.following,"userScrolling":following.userScrolling,"unread":unreadReplies,"messages":messages.count,"dockCollapsed":dockCollapsed,"feedOffset":feedOffset,"reduceMotion":reduceMotionEnabled]
  row.merge(detail){_,new in new}
  guard var data=try? JSONSerialization.data(withJSONObject:row,options:.sortedKeys) else{return};data.append(10)
  let url=supportFolder.appendingPathComponent("audit.jsonl")
  if !FileManager.default.fileExists(atPath:url.path){try? data.write(to:url)}
  else if let h=try? FileHandle(forWritingTo:url){defer{try? h.close()};_ = try? h.seekToEnd();try? h.write(contentsOf:data)}
 }

 func jumpToConversation(){palette=false;if chatScrollTarget=="bottom"{following.resume();unreadReplies=0}else{following.pause()};withAnimation(.smooth(duration:0.32)){page=1};chatScrollToken+=1}
 func focusNote(_ id:String){
  activeContextID=id;palette=false
  if let existing=messages.last(where:{$0.role=="note" && $0.noteID==id && $0.text==entry(id).words}) {chatScrollTarget=existing.id}
  else {
   let r=entry(id);let m=ThreadMessage(role:"note",text:r.words,noteID:id,time:r.date+" "+r.time);messages.append(m);chatScrollTarget=m.id
   if profile.autoFeedback {
    let response=processedReply(id)
    enqueueReply(response, context:id)
   }
   persistConversation()
  }
  jumpToConversation()
 }
 func processedReply(_ id:String)->String {
  if !profile.enabled("relate"){return "This record stays intact. We can return to it whenever you choose."}
  if entry(id).kind == .file && !profile.enabled("files"){return "The original file stays intact. Enable file reading to explore its contents."}
  let text=homeFull(id)
  if profile.enabled("brief"){return ReplyText.chunks(text).first ?? text}
  return text
 }
 func sendConversation(){
  let clean=conversationDraft.trimmingCharacters(in:.whitespacesAndNewlines)
  guard !clean.isEmpty,!thinking else{return}
  let context=activeContextID ?? (profile.useHistory ? messages.last(where:{$0.noteID != nil})?.noteID:nil)
  let message=ThreadMessage(role:"user",text:clean,noteID:context,time:"Today")
  following.resume();messages.append(message);conversationDraft="";thinking=true;chatScrollTarget=message.id;chatScrollToken+=1;persistConversation()
  let answer:String
  if profile.enabled("relate") && (clean.lowercased().contains("later") || clean.lowercased().contains("time") || clean.lowercased().contains("date")) {answer="You first said Friday, then changed it to next Monday. The bookshop and photography book stayed the same. Both versions remain in the original records."}
  else if let context {answer=processedReply(context)}
  else {answer="I am here. We can start from the moment you just saved."}
  enqueueReply(answer,context:context)
 }
 func enqueueReply(_ text:String, context:String?) {
  replyQueue.enqueue(text,noteID:context,sourceQuote:context.map{entry($0).words});thinking = !replyQueue.isEmpty;persistConversation();resumeReplies()
 }
 func resumeReplies(){
  guard replyTask == nil,!replyQueue.isEmpty else{return}
  thinking=true
  let workerID=UUID();replyWorkerID=workerID
  replyTask=Task { @MainActor in
   defer{if replyWorkerID==workerID{replyTask=nil;thinking = !replyQueue.isEmpty}}
   while !replyQueue.isEmpty {
    do{try await Task.sleep(for:.milliseconds(1400))}catch{return}
    guard !Task.isCancelled,let (chunk,context,quote)=replyQueue.next() else{return}
    messages.append(ThreadMessage(role:"assistant",text:chunk,noteID:context,sourceQuote:quote,time:"Today"))
    if !following.mayFollow || page != 1{unreadReplies+=1}
    persistConversation();audit("reply-arrived",["messageID":messages.last!.id,"noteID":context ?? "","pendingJobs":replyQueue.jobs.count]);incomingToken+=1
   }
  }
 }
 func pauseReplies(){replyTask?.cancel();replyWorkerID=UUID();replyTask=nil;persistConversation()}

 func presentNoteMenu(_ id:String){noteMenuRecordID=id;noteActionsID=id}
 func togglePin(_ id:String){guard let i=records.firstIndex(where:{$0.id==id}) else{return};withAnimation(.spring(response:0.38,dampingFraction:0.95)){records[i].pinned = !(records[i].pinned ?? false)};compileMemory()}
 func beginEdit(_ id:String){editingID=id;editorDraft=entry(id).words;noteActionsID=nil;Task{try? await Task.sleep(for:.milliseconds(350));modal = .edit}}
 func saveEdit(){
  guard let id=editingID,let i=records.firstIndex(where:{$0.id==id}) else{return}
  guard let clean=OriginalText.validate(editorDraft) else{return}
  if clean != records[i].words {
   revisions.append(NoteRevision(noteID:id,before:records[i].words,after:clean,at:ISO8601DateFormatter().string(from:Date())))
   records[i].words=clean;replies[id]=nil;if !demo{UserDefaults.standard.set(replies,forKey:"tormie.prototype.record-replies")};compileMemory();observe(id)
   if let data=try? JSONEncoder().encode(revisions){try? data.write(to:supportFolder.appendingPathComponent("revisions.json"),options:.atomic)}
  }
  modal=nil;editingID=nil
 }
 func openOriginal(_ id:String,citedSnapshot:String?=nil){inspectingID=id;inspectingSnapshot=citedSnapshot;modal = .original}
}

@MainActor @Observable final class TormieModel {
 var tab=0
 var page=0
 var profile=AgentProfile()
 var profileTab=0
 var messages:[ThreadMessage]=[]
 var conversationDraft=""
 var chatScrollTarget=""
 var chatScrollToken=0
 var thinking=false
 var dockCollapsed=false
 var feedScrolling=false
 var chatNearBottom=true
 var chatUserScrolling=false
 var unreadReplies=0
 var incomingToken=0
 var replyQueue=ReplyQueue()
 var following=ChatFollowPolicy()
 var dockPolicy=DockPolicy()
 var chatHasAppeared=false
 @ObservationIgnored var replyTask:Task<Void,Never>?
 @ObservationIgnored var replyWorkerID=UUID()
 @ObservationIgnored var chatOffset=0.0
 @ObservationIgnored var feedOffset=0.0
 @ObservationIgnored var reduceMotionEnabled=false
 let auditEnabled=ProcessInfo.processInfo.arguments.contains("-audit")
 var noteMenuRecordID="pack"
 var noteActionsID:String?
 var editingID:String?
 var inspectingID:String?
 var inspectingSnapshot:String?
 var editorDraft=""
 var revisions:[NoteRevision]=[]
 var captureTarget:CaptureTarget = .record
 var path:[Route]=[]
 var modal:Modal?
 var inputMode:InputMode = .voice
 var palette=false
 var draft=""
 var recording=true
 var captureStart=Date()
 var photosPresented=false
 var filesPresented=false
 var pickerItem:PhotosPickerItem?
 var importing=false
 var error:String?
 var replies:[String:String]=[:]
 var observing:Set<String>=[]
 var expandedTranscript:Set<String>=[]
 var memorySourcesExpanded=false
 var homeTarget=""
 var detailTarget=""
 var memoryTarget=""
 var chatScope="All records"
 var chatDraft=""
 var chatAnswered=false
 var records:[Record]=[]
 var memory=MemorySnapshot()
 var previewReply=""
 var expandedReplyID:String?
 var activeContextID:String?
 var touch:CGPoint?
 @ObservationIgnored var demoTask:Task<Void,Never>?
 let masonry=ProcessInfo.processInfo.arguments.contains("-masonry")
 let demo=ProcessInfo.processInfo.arguments.contains("-demo")
 static let image=UIImage(contentsOfFile:Bundle.main.path(forResource:"bookshop",ofType:"png") ?? "")
 static let movie=Bundle.main.url(forResource:"window",withExtension:"mp4")!
 init(){
  let notes=Bundle.main.url(forResource:"photobook-notes",withExtension:"txt")!
  records=[
   Record(id:"pack",kind:.text,time:"15:46",date:"Today",words:"Meet Alex at Riverside Books next time. Put the photography book in my bag so I remember it.",url:nil),
   Record(id:"window",kind:.video,time:"14:32",date:"Today",words:"I still like the seat by the window.",url:Self.movie),
   Record(id:"voice",kind:.voice,time:"11:06",date:"Today",words:"Friday does not work. Meet Alex at Riverside Books next Monday and bring the photography book.",url:nil),
   Record(id:"light",kind:.text,time:"09:12",date:"Today",words:"After three, the light from the riverside window falls across the pages.",url:nil),
   Record(id:"old",kind:.photo,time:"15:20",date:"October 26",words:"We talked about a photography book by the riverside window.",url:nil),
   Record(id:"file",kind:.file,time:"09:18",date:"October 26",words:"Bring the photography book when I next meet Alex.",url:notes,filename:"photobook-notes.txt")]
  if !demo {
   replies=UserDefaults.standard.dictionary(forKey:"tormie.prototype.record-replies") as? [String:String] ?? [:]
   if let data=UserDefaults.standard.data(forKey:"tormie.prototype.originals"),let saved=try? JSONDecoder().decode([Record].self,from:data){records=saved;for i in records.indices{if records[i].id=="window"{records[i].url=Self.movie};if records[i].id=="file"{records[i].url=notes}}}
  }
  compileMemory()
  let font: UIFont? = UIFont.systemFont(ofSize:15.5)
  let fontInfo=["requested":"system","resolved":font?.fontName ?? "missing","family":font?.familyName ?? "missing"]
  let caches=FileManager.default.urls(for:.cachesDirectory,in:.userDomainMask).first!
  try? FileManager.default.createDirectory(at:caches,withIntermediateDirectories:true)
  if let data=try? JSONSerialization.data(withJSONObject:fontInfo,options:.prettyPrinted){try? data.write(to:caches.appendingPathComponent("font-check.json"))}
  let docs=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask).first!
  let target=docs.appendingPathComponent("photobook-notes.txt")
  if !FileManager.default.fileExists(atPath:target.path){try? FileManager.default.copyItem(at:notes,to:target)}
  loadLongTermState()
 }
 var sources:[Record]{records.filter{memory.sourceIDs.contains($0.id)}}
 func compileMemory(){
  memory.sourceIDs=records.filter{$0.id == "window" || $0.id == "old" || $0.id == "voice" || $0.words.contains("photography book")}.map(\.id)
  if !demo,let data=try? JSONEncoder().encode(records){UserDefaults.standard.set(data,forKey:"tormie.prototype.originals")}
  let support=supportFolder
  try? FileManager.default.createDirectory(at:support,withIntermediateDirectories:true)
  if let raw=try? JSONEncoder().encode(records){try? raw.write(to:support.appendingPathComponent("originals.json"),options:.atomic)}
  if let compiled=try? JSONEncoder().encode(memory){try? compiled.write(to:support.appendingPathComponent("memory.json"),options:.atomic)}
 }
 func entry(_ id:String)->Record{records.first{$0.id == id} ?? records[0]}
 func compose(_ mode:InputMode,target:CaptureTarget = .record){captureTarget=target;palette=false;inputMode=mode;draft=mode == .voice ? "Simulated transcript: Walking past the bookshop reminded me of that window.":"";recording=true;captureStart=Date();modal = .composer}
 func saveDraft(){
  guard let clean=OriginalText.validate(draft) else{return}
  if captureTarget == .conversation {conversationDraft=CaptureDraft.merge(existing:conversationDraft,capture:clean);modal=nil;draft="";recording=false;return}
  let r=Record(id:UUID().uuidString,kind:inputMode == .voice ? .voice:.text,time:"16:10",date:"Today",words:clean,url:nil,duration:inputMode == .voice ? Date().timeIntervalSince(captureStart):nil)
  withAnimation(.smooth(duration:0.4)){records.insert(r,at:0)}
  compileMemory();modal=nil;draft="";recording=false
 }
 func observe(_ id:String){
  guard profile.autoFeedback,replies[id] == nil,!observing.contains(id) else{return}
  observing.insert(id)
  let r=entry(id)
  Task {try? await Task.sleep(for:.milliseconds(900));let reply:String
   if r.id == "pack" {reply="Put it in your bag first. Your next meeting with Alex is connected to that photography book."}
   else if r.id == "old" {reply="The same window appears in today's video. You can revisit it alongside the earlier record."}
   else if r.id == "light" {reply="You wrote about the light after three. The video kept the same window. You can revisit them together."}
   else if r.id == "window" {reply="You also mentioned the riverside window on October 26. These two records are connected."}
   else if r.kind == .voice && r.words.contains("next Monday") {reply="The bookshop and book stayed the same. The plan now follows your later words, next Monday. Friday remains in the earlier record."}
   else if r.kind == .file && r.words.contains("photography book") {reply="This excerpt mentions the photography book. It is connected to your bookshop record."}
   else if r.words.contains("photography book") {reply="The photography book connects to your plan with Alex. You can return to this later."}
   else {reply="This stays intact. There is no need to draw a conclusion now."}
   guard entry(id).words==r.words else {observing.remove(id);observe(id);return}
   withAnimation(.easeInOut(duration:0.4)){replies[id]=reply;observing.remove(id)}
   if !demo{UserDefaults.standard.set(replies,forKey:"tormie.prototype.record-replies")}
  }
 }
 func chat(_ scope:String){palette=false;chatScope=scope;modal=nil;chatScrollTarget="bottom";jumpToConversation()}

 func homeBrief(_ id:String)->String {
  switch id {
   case "pack":return "Put it in your bag first."
   case "window":return "You also wrote about this riverside window on October 26."
   case "voice":return "The bookshop and book stayed the same; the date moved."
   case "light":return "The same window, this time remembered through its light."
   case "old":return "The same window appears in today's video."
   case "file":return "The photography book appears in both the original words and this excerpt."
   default:return replies[id].flatMap{ReplyText.chunks($0).first} ?? "This stays here."
  }
 }
 func homeFull(_ id:String)->String {
  if id == "light" {return "You wrote about the light after three. The video kept the same window. You can revisit them together."}
  return replies[id] ?? homeBrief(id)
 }
 func evidence(_ id:String?)->[Record] {
  let ids:[String]
  switch id {
   case "window":ids=["old"]
   case "old":ids=["window"]
   case "light":ids=["window","old"]
   case "voice":ids=["voice","pack"]
   case "pack","file":ids=["voice","file"]
   default:ids=memory.sourceIDs
  }
  return ids.compactMap{id in records.first{$0.id==id}}.filter{profile.enabled("files") || $0.kind != .file}
 }
 func chatFor(_ id:String){activeContextID=id;let r=entry(id);chat("This record · "+r.time)}
 func openCorner(){if let id=activeContextID{chatFor(id)}else{chat(tab==0 ? "Today's records":"Recent Memory")}}
 func importFile(_ url:URL){
  let access=url.startAccessingSecurityScopedResource();defer{if access {url.stopAccessingSecurityScopedResource()}}
  do {let folder=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask).first!;let out=folder.appendingPathComponent(UUID().uuidString+"-"+url.lastPathComponent);try FileManager.default.copyItem(at:url,to:out)
   let words=(try? String(contentsOf:out,encoding:.utf8)) ?? ""
   records.insert(Record(id:UUID().uuidString,kind:.file,time:"16:12",date:"Today",words:words,url:out,filename:url.lastPathComponent),at:0)
  compileMemory()
  }catch{self.error="The file was not imported. You can try again."}
 }
 func importMedia(_ item:PhotosPickerItem) async {
  importing=true;defer{importing=false}
  do {
   if item.supportedContentTypes.contains(where:{$0.conforms(to:.movie)}) {
    guard let movie=try await item.loadTransferable(type:ImportedMovie.self) else{throw CocoaError(.fileReadUnknown)}
    let generator=AVAssetImageGenerator(asset:AVURLAsset(url:movie.url));generator.appliesPreferredTrackTransform=true;generator.maximumSize=CGSize(width:1000,height:1000)
    let image=try? await generator.image(at:.zero)
    let poster=image.map{UIImage(cgImage:$0.image).jpegData(compressionQuality:0.8)} ?? nil
    records.insert(Record(id:UUID().uuidString,kind:.video,time:"16:12",date:"Today",words:"",url:movie.url,poster:poster),at:0)
   }else{
    guard let data=try await item.loadTransferable(type:Data.self),UIImage(data:data) != nil else{throw CocoaError(.fileReadUnknown)}
    records.insert(Record(id:UUID().uuidString,kind:.photo,time:"16:12",date:"Today",words:"",url:nil,poster:data),at:0)
   }
  compileMemory()
  }catch{self.error="This media was not imported. You can choose it again."}
 }
}

@main struct TormieApp:App {
 var body:some Scene {WindowGroup{if ProcessInfo.processInfo.arguments.contains("-demo"){TormieDemoHost()}else{LiveWorkspace()}}}
}
struct TormieDemoHost:View {
 @State private var model=TormieModel()
 var body:some View{TormieRoot(model:model).preferredColorScheme(.light)}
}
struct Photo:View {
 var data:Data?=nil
 var body:some View {GeometryReader{g in if let image=data.flatMap({UIImage(data:$0)}) ?? TormieModel.image {Image(uiImage:image).resizable().scaledToFill().frame(width:g.size.width,height:g.size.height).clipped()}}.clipped()}
}
struct Wave:View {
 var live=false
 @Environment(\.accessibilityReduceMotion) var reduceMotion
 var body:some View {TimelineView(.periodic(from:.now,by:live && !reduceMotion ? 0.16:60)){context in
  let t=live && !reduceMotion ? context.date.timeIntervalSinceReferenceDate:0
  HStack(spacing:3){ForEach(0..<26,id:\.self){i in let h=7.0+abs(sin(Double(i)*1.7+t*4))*23
   Capsule().fill(clay.opacity(i>20 ? 0.35:0.8)).frame(width:2.4,height:h)
  }}.frame(height:32)
 }}
}

struct TormieRoot:View {
 @Bindable var model:TormieModel
 @Namespace private var zoom
 @State private var dockHeight:CGFloat=70
 @Environment(\.scenePhase) private var scenePhase
 @Environment(\.accessibilityReduceMotion) var reduceMotion
 var body:some View {
  NavigationStack {
   TabView(selection:$model.page){
    OriginalFeed(model:model,zoom:zoom).padding(.bottom,dockHeight).tag(0)
    ConversationRoom(model:model).padding(.bottom,dockHeight).tag(1)
   }.tabViewStyle(.page(indexDisplayMode:.never))
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
     ToolbarItem(placement:.topBarLeading){Button{model.modal = .functions}label:{Image(systemName:"line.3.horizontal").font(.system(size:18,weight:.regular))}.accessibilityLabel("Open menu")}
     ToolbarItem(placement:.principal){Button{model.modal = .profile}label:{HStack(spacing:7){TormieMark(size:29);VStack(spacing:3){HStack(spacing:5){Text(model.profile.name).font(.system(size:17,weight:.semibold));Image(systemName:"chevron.down").font(.system(size:9,weight:.medium)).foregroundStyle(.secondary)};HStack(spacing:4){Capsule().fill(model.page==0 ? Color.primary:Color.primary.opacity(0.18)).frame(width:14,height:2);Capsule().fill(model.page==1 ? Color.primary:Color.primary.opacity(0.18)).frame(width:14,height:2)}}}}.buttonStyle(.plain).accessibilityLabel("Tormie, open companion profile and settings")}
     ToolbarItem(placement:.topBarTrailing){Button{if model.page==0{model.chatScrollTarget="bottom";model.jumpToConversation()}else{withAnimation(.smooth(duration:0.42)){model.page=0}}}label:{Image(systemName:model.page==0 ? "bubble.left.and.text.bubble.right":"rectangle.stack").font(.system(size:17))}.accessibilityLabel(model.page==0 ? "Open the ongoing conversation":"Back to records")}
    }
  }
  .tint(sourceInk)
  .safeAreaInset(edge:.bottom,spacing:0){Group{if model.page==0{InputDock(model:model)}else{ConversationComposer(model:model)}}.padding(.bottom,8).padding(.top,7).onGeometryChange(for:CGFloat.self,of:{$0.size.height}){dockHeight=$0}.animation(reduceMotion ? nil:.easeInOut(duration:0.22),value:model.page)}
  .background(paper)
  .transaction{if reduceMotion{$0.animation=nil}}
  .sheet(item:$model.modal){item in sheet(item)}
  .photosPicker(isPresented:$model.photosPresented,selection:$model.pickerItem,matching:.any(of:[.images,.videos]))
  .onChange(of:model.pickerItem){_,item in if let item{Task{await model.importMedia(item)}}}
  .fileImporter(isPresented:$model.filesPresented,allowedContentTypes:[.data],allowsMultipleSelection:false){result in switch result {case .success(let urls):if let url=urls.first{model.importFile(url)};case .failure(let e):if (e as? CocoaError)?.code != .userCancelled{model.error="The file was not imported."}}}
  .alert("Unable to import",isPresented:Binding(get:{model.error != nil},set:{if !$0{model.error=nil}})){Button("Okay"){model.error=nil}}message:{Text(model.error ?? "")}
  .task{model.reduceMotionEnabled=reduceMotion;model.audit("launch");model.resumeReplies();if model.demo && model.demoTask == nil {model.demoTask=Task{_ = try? await demo()}}}
  .onChange(of:scenePhase){_,phase in if phase == .active{model.resumeReplies()}else if phase == .background{model.pauseReplies()}}
  .onChange(of:reduceMotion){_,value in model.reduceMotionEnabled=value;model.audit("reduce-motion-changed")}

 }
 @ViewBuilder func sheet(_ item:Modal)->some View {
  switch item {
   case .composer:CaptureComposer(model:model)
   case .profile:AgentProfileView(model:model)
   case .functions:FunctionsView(model:model)
   case .memory:NavigationStack{MemoryIndex(model:model).navigationTitle("Memory").navigationBarTitleDisplayMode(.inline).navigationDestination(for:Route.self){route in switch route {case .memory:CompiledMemory(model:model);case .record(let id):NoteOriginalView(model:model,id:id)}}}
   case .edit:EditNoteView(model:model)
   case .original:NoteOriginalView(model:model,id:model.inspectingID ?? "window",citedSnapshot:model.inspectingSnapshot)
   case .search:NoteSearchView(model:model)
   case .chat:ConversationRoom(model:model).safeAreaInset(edge:.bottom){ConversationComposer(model:model)}
   case .sources:TormieSources(model:model)
   case .about:Text("Tormie is a companion for your records.\n\nThis is a local interaction prototype with synthetic examples. Replies and Skills use rules. Settings and conversations are saved locally. No AI service, sync or microphone is connected.").font(prototypeFont(16)).lineSpacing(6).padding(28).presentationDetents([.medium])
  }
 }
 @MainActor func demo() async throws {
  let caches=FileManager.default.urls(for:.cachesDirectory,in:.userDomainMask).first!
  try? FileManager.default.createDirectory(at:caches,withIntermediateDirectories:true)
  try? String(Date().timeIntervalSince1970).write(to:caches.appendingPathComponent("demo-start.txt"),atomically:true,encoding:.utf8)
  var previous=0.0
  func at(_ t:Double) async throws {try await Task.sleep(for:.seconds(max(0,t-previous)));previous=t;let p=caches.appendingPathComponent("demo-phases.txt");let old=(try? String(contentsOf:p,encoding:.utf8)) ?? "";try? (old+"\(t) \(Date().timeIntervalSince1970)\n").write(to:p,atomically:true,encoding:.utf8)}
  try await at(3);model.modal = .profile
  try await at(7);model.profileTab=1
  try await at(9);if let i=model.profile.skills.firstIndex(where:{$0.id=="brief"}){model.profile.skills[i].enabled=false}
  try await at(11);model.profileTab=2
  try await at(15);model.modal=nil
  try await at(18);model.focusNote("window")
  try await at(23);model.conversationDraft="How did this plan change later?"
  try await at(25);model.sendConversation()
  try await at(30);withAnimation(.smooth(duration:0.42)){model.page=0}
  try await at(33);model.presentNoteMenu("pack")
  try await at(37);model.noteActionsID=nil;model.togglePin("pack")
  try await at(41);model.presentNoteMenu("pack")
  try await at(45);model.noteActionsID=nil;model.beginEdit("pack")
  try await at(48);model.editorDraft="Meet Alex at Riverside Books next time. Put the photography book in my bag so I remember it. Check again before leaving."
  try await at(51);model.saveEdit()
  try await at(55);model.focusNote("window");model.chatScrollTarget="bottom";model.chatScrollToken+=1
  try await at(60)
  try? String(Date().timeIntervalSince1970).write(to:caches.appendingPathComponent("demo-done.txt"),atomically:true,encoding:.utf8)
 }
}

struct InputDock:View {
 @Bindable var model:TormieModel
 @Environment(\.accessibilityReduceMotion) var reduceMotion
 var body:some View {
  HStack(alignment:.center,spacing:28){
   if !model.dockCollapsed {
    Button{model.compose(.text)}label:{Image(systemName:"keyboard").font(.system(size:21)).frame(width:48,height:48).glassEffect(.regular,in:.circle)}.accessibilityLabel("Write a record")
   }
   Button{model.dockPolicy.restore();model.dockCollapsed=false;model.compose(.voice)}label:{
    HStack(spacing:10){Image(systemName:"mic.fill").font(.system(size:22));if !model.dockCollapsed{Text("Voice demo").font(prototypeFont(15,medium:true))}}
     .foregroundStyle(.white).frame(width:model.dockCollapsed ? 52:132,height:52).background(sourceInk,in:Capsule())
   }.accessibilityLabel("Open voice capture, simulated").accessibilityHint("Open capture; save only after confirmation")
   if !model.dockCollapsed {
    Menu{Button("Photo or video",systemImage:"photo.on.rectangle"){model.photosPresented=true};Button("File",systemImage:"paperclip"){model.filesPresented=true}}label:{Image(systemName:"plus").font(.system(size:20)).frame(width:48,height:48).glassEffect(.regular,in:.circle)}.accessibilityLabel("Add a photo, video or file")
   }
  }.buttonStyle(.plain).frame(maxWidth:.infinity)
   .animation(reduceMotion ? nil:.snappy(duration:0.23),value:model.dockCollapsed)
 }
}

struct ConversationRoom:View {
 @Bindable var model:TormieModel
 @Environment(\.accessibilityReduceMotion) var reduceMotion
 @State private var position=ScrollPosition(edge:.bottom)
 var body:some View {ScrollViewReader{proxy in
  ScrollView{
   LazyVStack(alignment:.leading,spacing:10){
    HStack{Text("Tormie · Ongoing conversation");Spacer();Text("Simulated replies")}.font(prototypeFont(10.5)).foregroundStyle(.secondary).padding(.vertical,12)
    if model.messages.isEmpty {VStack(alignment:.leading,spacing:12){TormieCompanion(state:.wave,size:72,animated:true);Text("A place to return to.").font(.title3.weight(.medium));Text("Start a conversation when you choose. Records remain separate from messages.").font(.body).foregroundStyle(.secondary)}.padding(.vertical,28)}
    ForEach(model.messages){message in MessageRow(model:model,message:message,showIdentity:showIdentity(message)).id(message.id)}
    if model.thinking {HStack(spacing:9){TormieCompanion(state:.thinking,size:35,animated:true);Text("Tormie is replying · simulation").font(prototypeFont(11)).foregroundStyle(.secondary)}.padding(.vertical,8)}
    Color.clear.frame(height:1).id("bottom")
   }.padding(.horizontal,18).padding(.bottom,16)
  }.scrollIndicators(.hidden).background(paper)
   .scrollPosition($position)
   .scrollDismissesKeyboard(.interactively)
   .onScrollGeometryChange(for:ChatMetrics.self,of:{g in ChatMetrics(offset:Double(g.contentOffset.y),content:Double(g.contentSize.height),viewport:Double(g.containerSize.height),bottomInset:Double(g.contentInsets.bottom))}){old,new in
    model.chatOffset=new.offset;model.following.geometry(distance:new.distance);model.chatNearBottom=new.distance<=12
    if model.chatNearBottom && !model.following.userScrolling{model.unreadReplies=0}
    if old.viewport != new.viewport && model.following.mayFollow && model.page==1{scroll(proxy,"bottom",reason:"viewport-resize")}
    if abs(old.offset-new.offset)>1 || old.content != new.content{model.audit("chat-geometry",["contentHeight":new.content,"viewportHeight":new.viewport,"bottomInset":new.bottomInset])}
   }
   .onScrollPhaseChange{_,phase in
    let manual=phase == .interacting || phase == .tracking || phase == .decelerating
    if manual || phase == .idle{model.following.userPhase(scrolling:manual);model.chatUserScrolling=manual}
    model.audit("chat-phase",["phase":String(describing:phase)])
   }
   .onChange(of:model.incomingToken){_,_ in if model.page==1 && model.following.mayFollow{scroll(proxy,"bottom",reason:"incoming-follow")}}
   .onChange(of:model.page){_,page in if page==1 && model.following.mayFollow{scroll(proxy,"bottom",reason:"return-to-tail")}}
   .onChange(of:model.chatScrollToken){_,_ in scroll(proxy,model.chatScrollTarget.isEmpty ? "bottom":model.chatScrollTarget,reason:"explicit-navigation")}
   .onAppear{if !model.chatHasAppeared{model.chatHasAppeared=true;scroll(proxy,model.chatScrollTarget.isEmpty ? "bottom":model.chatScrollTarget,reason:"initial-position")}}
   .overlay(alignment:.bottom){if model.unreadReplies>0{unreadButton(proxy)}}
 }}
 func showIdentity(_ message:ThreadMessage)->Bool {guard let i=model.messages.firstIndex(where:{$0.id==message.id}),i>0 else{return true};return model.messages[i-1].role != message.role || model.messages[i-1].noteID != message.noteID || model.messages[i-1].sourceQuote != message.sourceQuote}
 func unreadButton(_ proxy:ScrollViewProxy)->some View {
  Button(action:{model.unreadReplies=0;model.following.resume();scroll(proxy,"bottom",reason:"new-replies-button")}) {
   HStack{Image(systemName:"arrow.down");Text(String(model.unreadReplies)+" new replies")}.font(prototypeFont(12)).padding(12).background(.regularMaterial,in:Capsule())
  }.padding(.bottom,8)
 }
 func scroll(_ proxy:ScrollViewProxy,_ target:String,reason:String){model.audit("scroll-request",["target":target,"reason":reason]);withAnimation(reduceMotion ? nil:.smooth(duration:0.25)){if target=="bottom"{position.scrollTo(edge:.bottom)}else{proxy.scrollTo(target,anchor:.center)}}}
}
struct ChatMetrics:Equatable {var offset:Double;var content:Double;var viewport:Double;var bottomInset:Double;var distance:Double{max(0,content+bottomInset-offset-viewport)}}
struct MessageRow:View {
 @Bindable var model:TormieModel;let message:ThreadMessage;var showIdentity=true
 var body:some View {
  if message.role == "user" {HStack{Spacer(minLength:48);Text(message.text).font(prototypeFont(15.5)).lineSpacing(5).padding(14).background(Color(white:0.89),in:RoundedRectangle(cornerRadius:19))}.padding(.top,showIdentity ? 10:0).accessibilityLabel("You: "+message.text)}
  else if message.role == "note" {Button{if let id=message.noteID{model.openOriginal(id,citedSnapshot:message.text)}}label:{VStack(alignment:.leading,spacing:8){Label("From record · "+message.time,systemImage:"text.quote").font(prototypeFont(10.5)).foregroundStyle(.secondary);Text(message.text).font(prototypeFont(14)).lineSpacing(4).lineLimit(3)}.padding(13).frame(maxWidth:.infinity,alignment:.leading).background(cardPaper,in:RoundedRectangle(cornerRadius:14)).overlay(RoundedRectangle(cornerRadius:14).stroke(cardLine,lineWidth:0.5))}.buttonStyle(.plain).padding(.vertical,8)}
  else {VStack(alignment:.leading,spacing:7){if showIdentity{HStack(alignment:.top,spacing:6){TormieMark(size:25);VStack(alignment:.leading,spacing:4){Text(model.profile.name+" · AI");if let quote=message.sourceQuote{Text("Reply: "+quote).lineLimit(2)}}.font(prototypeFont(10.5)).foregroundStyle(.secondary)}.padding(.leading,5).padding(.top,10)};HStack{Text(message.text).font(prototypeFont(15.5)).lineSpacing(5).textSelection(.enabled).padding(14).background(Color(white:0.955),in:RoundedRectangle(cornerRadius:19));Spacer(minLength:38)}}.accessibilityLabel(model.profile.name+", AI: "+message.text)}
 }
}
struct ConversationComposer:View {
 @Bindable var model:TormieModel
 @FocusState private var textFocused:Bool
 var body:some View {VStack(spacing:0){
  if let id=model.activeContextID {HStack(spacing:8){Image(systemName:"text.quote").font(.system(size:12));Text(model.entry(id).words).font(prototypeFont(11.5)).lineLimit(1);Spacer(minLength:0);Button{model.activeContextID=nil}label:{Image(systemName:"xmark").font(.system(size:9,weight:.semibold)).frame(width:27,height:29)}.buttonStyle(.plain).accessibilityLabel("Remove reference")}.foregroundStyle(.secondary).padding(.leading,14).padding(.trailing,7).padding(.top,8);Divider().padding(.horizontal,13)}
  HStack(alignment:.bottom,spacing:6){Button{model.compose(.voice,target:.conversation)}label:{Image(systemName:"mic").font(.system(size:20)).frame(width:38,height:45)}.buttonStyle(.plain).accessibilityLabel("Add simulated voice to the conversation draft");TextField("Continue with \(model.profile.name)…",text:$model.conversationDraft,axis:.vertical).focused($textFocused).font(prototypeFont(15)).lineLimit(1...4).padding(.vertical,13);Button{model.sendConversation()}label:{Image(systemName:"arrow.up").font(.system(size:16,weight:.semibold)).foregroundStyle(.white).frame(width:33,height:33).background(model.conversationDraft.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty ? Color(white:0.76):.black,in:Circle()).frame(width:41,height:45)}.buttonStyle(.plain).accessibilityLabel("Send message").disabled(model.conversationDraft.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || model.thinking)}.padding(.horizontal,7).padding(.vertical,4)
 }.glassEffect(.regular.interactive(),in:.rect(cornerRadius:22)).padding(.horizontal,14).onChange(of:model.page){_,page in if page==0{textFocused=false}}}
}

struct OriginalFeed:View {
 @Bindable var model:TormieModel;var zoom:Namespace.ID
 @State private var restoreTask:Task<Void,Never>?
 var today:[Record]{model.records.filter{$0.date=="Today" && $0.pinned != true}}
 var pinned:[Record]{model.records.filter{$0.pinned==true}}
 var older:[Record]{model.records.filter{$0.date != "Today" && $0.pinned != true}}
 var body:some View {ScrollViewReader{proxy in ScrollView{
  LazyVStack(alignment:.leading,spacing:9,pinnedViews:[.sectionHeaders]){
   Text("Local prototype · Synthetic examples").font(.caption).foregroundStyle(.secondary).padding(.horizontal,3).padding(.vertical,6)
   if !pinned.isEmpty {Section{ForEach(pinned){r in HomeCard(model:model,record:r,zoom:zoom).id(r.id)}}header:{dateHeader("Pinned")}}
   Section{ForEach(today){r in HomeCard(model:model,record:r,zoom:zoom).id(r.id)}}header:{dateHeader("Friday, October 30, 2026")}
   Section{ForEach(older){r in HomeCard(model:model,record:r,zoom:zoom).id(r.id)}}header:{dateHeader("Monday, October 26, 2026").padding(.top,8)}
  }.padding(.horizontal,14).padding(.bottom,18)
 }.scrollIndicators(.hidden).background(paper)
 .onScrollGeometryChange(for:CGFloat.self,of:{g in g.contentOffset.y+g.contentInsets.top}){old,new in
  model.feedOffset=Double(new)
  if model.feedScrolling{model.dockPolicy.move(from:Double(old),to:Double(new));model.dockCollapsed=model.dockPolicy.collapsed}
  if abs(old-new)>1{model.audit("feed-geometry")}
 }
 .onScrollPhaseChange{_,phase in
  model.feedScrolling = phase == .tracking || phase == .interacting || phase == .decelerating
  if model.feedScrolling{restoreTask?.cancel();restoreTask=nil}
  if phase == .idle {
   restoreTask?.cancel();restoreTask=Task{do{try await Task.sleep(for:.milliseconds(1100))}catch{return};guard !Task.isCancelled,!model.feedScrolling else{return};model.dockPolicy.restore();model.dockCollapsed=false;model.audit("dock-idle-restore")}
  }
  model.audit("feed-phase",["phase":String(describing:phase)])
 }
 .onDisappear{restoreTask?.cancel();restoreTask=nil}
 .onChange(of:model.homeTarget){_,id in withAnimation(.smooth(duration:0.65)){proxy.scrollTo(id,anchor:.top)}}}}
 func dateHeader(_ date:String)->some View {HStack{Text(date).font(prototypeFont(11.5));Spacer()}.foregroundStyle(Color(white:0.48)).padding(.horizontal,3).padding(.vertical,9).frame(maxWidth:.infinity).background(paper)}
}
struct MiniWave:View {
 var body:some View {HStack(spacing:2){ForEach(0..<18,id:\.self){i in Capsule().fill(Color.black.opacity(i>13 ? 0.22:0.55)).frame(width:2,height:CGFloat([4,8,13,7,15,10,5,9][i%8]))}}.frame(height:16)}
}
struct RecordBody:View {
 let record:Record
 var words:String {record.words}
 var fullDate:String{record.date=="Today" ? "October 30, 2026":"October 26, 2026"}
 var body:some View {VStack(alignment:.leading,spacing:8){
  HStack{Text(record.pinned == true ? (record.date=="Today" ? "2026.10.30 ":"2026.10.26 ")+record.time:record.time).font(.system(size:10.5,weight:.regular)).monospacedDigit().foregroundStyle(stampInk).accessibilityLabel(fullDate+" "+record.time);Spacer();if record.pinned == true {Image(systemName:"pin.fill").font(.system(size:9)).foregroundStyle(stampInk)}}
  switch record.kind {
   case .text:Text(words).font(prototypeFont(15.5)).lineSpacing(3).lineLimit(4).fixedSize(horizontal:false,vertical:true)
   case .voice:
    Text(words).font(prototypeFont(15.5)).lineSpacing(3).lineLimit(3).fixedSize(horizontal:false,vertical:true)
    HStack(spacing:8){Image(systemName:"play.fill").font(.system(size:10)).foregroundStyle(Color(white:0.36));MiniWave();Spacer();Text(clock(record.duration ?? 18)).font(.system(size:10.5)).monospacedDigit().foregroundStyle(stampInk)}.padding(.top,1)
   case .video,.photo:
    HStack(alignment:.center,spacing:12){if !words.isEmpty{Text(words).font(prototypeFont(15.5)).lineSpacing(3).lineLimit(3).frame(maxWidth:.infinity,alignment:.leading)};thumbnail.frame(width:88,height:62)}
   case .file:
    HStack(spacing:10){Image(systemName:"doc.text").font(.system(size:23,weight:.light)).foregroundStyle(Color(white:0.35));Text(record.filename).font(.system(size:13,weight:.medium)).lineLimit(2);Spacer(minLength:0)}
  }
 }.foregroundStyle(sourceInk).frame(maxWidth:.infinity,alignment:.leading)}
 var thumbnail:some View {ZStack{Photo(data:record.poster);if record.kind == .video {Image(systemName:"play.fill").font(.system(size:12,weight:.semibold)).foregroundStyle(.white).frame(width:26,height:26).background(.black.opacity(0.32),in:Circle())}}.clipShape(RoundedRectangle(cornerRadius:9))}
}
struct RawRow:View {
 let record:Record
 var grid=false
 var body:some View {RecordBody(record:record).padding(13).background(cardPaper,in:RoundedRectangle(cornerRadius:16)).overlay(RoundedRectangle(cornerRadius:16).stroke(cardLine,lineWidth:0.6))}
}

struct CaptureComposer:View {
 @Bindable var model:TormieModel
 @Environment(\.dismiss) private var dismiss
 @FocusState private var focused:Bool
 var body:some View {VStack(alignment:.leading,spacing:24){
  HStack{Text(model.inputMode == .voice ? "Voice demo":"Leave a thought.").font(.system(size:25,weight:.semibold)).tracking(-0.6);Spacer();Button{dismiss()}label:{Image(systemName:"xmark").font(.system(size:13,weight:.semibold)).frame(width:31,height:31).glassEffect(.regular,in:.circle)}.buttonStyle(.plain).accessibilityLabel("Close capture")}
  if model.inputMode == .voice {
   Text(model.draft.isEmpty ? "Microphone is not connected. Saving keeps the simulated transcript. Cancel before saving to discard it.":model.draft).font(.system(size:21)).foregroundStyle(model.draft.isEmpty ? .secondary:.primary).lineSpacing(6).frame(maxWidth:.infinity,minHeight:95,alignment:.topLeading)
   HStack(spacing:9){TormieCompanion(state:.listening,size:39,animated:true);VStack(alignment:.leading,spacing:3){Text("Listening preview · no microphone").font(.caption).foregroundStyle(.secondary);Wave(live:true)};Spacer();TimelineView(.periodic(from:model.captureStart,by:1)){c in Text(clock(c.date.timeIntervalSince(model.captureStart))).font(.system(size:11,design:.rounded)).foregroundStyle(.secondary)}}
   HStack{Button{withAnimation(.spring(response:0.4,dampingFraction:0.9)){model.inputMode = .text}}label:{Image(systemName:"keyboard").font(.system(size:21)).frame(width:46,height:46).glassEffect(.regular,in:.circle)}.buttonStyle(.plain).accessibilityLabel("Switch to text");Spacer();Button{model.saveDraft()}label:{Text("Save").font(prototypeFont(15,medium:true)).font(.system(size:18)).foregroundStyle(.white).frame(width:61,height:61)}.buttonStyle(.plain).glassEffect(.regular.tint(clay).interactive(),in:.circle).accessibilityLabel("Save simulated voice record")}
  }else{
   TextEditor(text:$model.draft).focused($focused).font(.system(size:22)).scrollContentBackground(.hidden).frame(minHeight:137).padding(.horizontal,-5)
   HStack{Button{focused=false;withAnimation{model.inputMode = .voice}}label:{Image(systemName:"mic").font(.system(size:21)).frame(width:46,height:46).glassEffect(.regular,in:.circle)}.buttonStyle(.plain);Spacer();Button{model.saveDraft()}label:{Text("Save").font(.system(size:15,weight:.semibold)).padding(.horizontal,22).frame(height:46)}.buttonStyle(.glassProminent).tint(clay)}
  }
 }.padding(.horizontal,25).padding(.top,32).padding(.bottom,25).presentationDetents(model.inputMode == .voice ? [.height(370)]:[.height(385),.large]).presentationDragIndicator(.visible).task{if model.inputMode == .text && !model.demo{focused=true}}.onChange(of:model.inputMode){_,mode in focused = mode == .text}}
}

struct RecordDetail:View {
 @Bindable var model:TormieModel;let id:String
 @State private var player:AVPlayer?
 @State private var continueDraft=""
 var record:Record{model.entry(id)}
 var body:some View {ScrollViewReader{proxy in ScrollView{VStack(alignment:.leading,spacing:24){
  HStack{Text(record.date+" · "+record.time);Spacer();Button{model.modal = .about}label:{Image(systemName:"info.circle")}.buttonStyle(.plain)}.font(.system(size:11)).foregroundStyle(.secondary)
  if record.kind == .video {VideoPlayer(player:player).frame(height:235).clipShape(RoundedRectangle(cornerRadius:24))}
  if record.kind == .photo {Photo(data:record.poster).frame(height:235).clipShape(RoundedRectangle(cornerRadius:24))}
  if record.kind == .voice {HStack(spacing:14){Image(systemName:"play.fill").foregroundStyle(clay);Wave();Spacer();Text(clock(record.duration ?? 18)).font(.system(size:12)).foregroundStyle(.secondary)}.padding(.vertical,12)}
  if record.kind == .file {Label(record.filename,systemImage:"doc.text").font(.system(size:20,weight:.medium))}
  if !record.words.isEmpty {Text(record.words).font(prototypeFont(record.kind == .video ? 21:20)).tracking(-0.4).lineSpacing(7).textSelection(.enabled)}
  Divider().padding(.vertical,2)
  VStack(alignment:.leading,spacing:15){
   HStack(spacing:9){TormieMark();Text("Tormie").font(.system(size:13,weight:.semibold));if model.observing.contains(id){ProgressView().controlSize(.mini)};Spacer()}
   if let reply=model.replies[id] {Text(reply).font(prototypeFont(15)).lineSpacing(6).transition(.opacity);NavigationLink(value:Route.memory){HStack{Text("View this Memory").font(.system(size:13,weight:.medium));Spacer();Image(systemName:"arrow.up.right").font(.system(size:12))}.foregroundStyle(moss).padding(.vertical,12)}.buttonStyle(.plain)}
   else {Text("Reading this record…").font(.system(size:14)).foregroundStyle(.secondary)}
  }.id("mori")
 }.padding(.horizontal,24).padding(.top,15).padding(.bottom,30)}.scrollIndicators(.hidden).background(paper).onChange(of:model.detailTarget){_,target in withAnimation(.smooth(duration:0.9)){proxy.scrollTo(target,anchor:.center)}}}
 .navigationBarTitleDisplayMode(.inline)
 .toolbar{ToolbarItem(placement:.principal){Text("Original record").font(.system(size:13,weight:.medium))};ToolbarItem(placement:.topBarTrailing){Button{model.chat("This record")}label:{Image(systemName:"sparkle")}}}
 .safeAreaInset(edge:.bottom){HStack(spacing:12){TormieMark(size:25);TextField("Continue with Tormie",text:$continueDraft).font(.system(size:15));Button{model.chatDraft=continueDraft;model.chatScope="This record";model.chatAnswered=true;model.modal = .chat}label:{Image(systemName:"arrow.up").font(.system(size:17,weight:.semibold))}.buttonStyle(.plain)}.padding(.horizontal,18).frame(height:53).glassEffect(.regular.interactive(),in:.capsule).padding(.horizontal,22).padding(.bottom,9)}
 .task{model.observe(id);if record.kind == .video,let url=record.url{player=AVPlayer(url:url);player?.isMuted=true;player?.play()}}
 .onDisappear{player?.pause()}
 }
}

struct MemoryIndex:View {
 @Bindable var model:TormieModel
 var body:some View {ScrollView{VStack(alignment:.leading,spacing:11){
  HStack{Text("Recent Memory").font(.system(size:12,weight:.medium));Spacer();Text("October 26–30").font(.system(size:11))}.foregroundStyle(.secondary).padding(.horizontal,3).padding(.top,11).padding(.bottom,3)
  NavigationLink(value:Route.memory){VStack(alignment:.leading,spacing:13){
   HStack(alignment:.top,spacing:13){VStack(alignment:.leading,spacing:9){Text("Next meeting with Alex").font(prototypeFont(18,medium:true)).lineLimit(2).fixedSize(horizontal:false,vertical:true);Text("Next Monday · Riverside Books").font(.system(size:15)).foregroundStyle(.secondary);Text("Bring the photography book.").font(.system(size:15)).foregroundStyle(.secondary)}.frame(maxWidth:.infinity,alignment:.leading);Photo().frame(width:78,height:90).clipShape(RoundedRectangle(cornerRadius:11))}
   HStack(spacing:6){TormieMark(size:18);Text("\(model.sources.count) sources").font(.system(size:11)).foregroundStyle(.secondary);Spacer();Image(systemName:"arrow.up.right").font(.system(size:12)).foregroundStyle(.secondary)}
  }.padding(14).background(cardPaper,in:RoundedRectangle(cornerRadius:16)).overlay(RoundedRectangle(cornerRadius:16).stroke(cardLine,lineWidth:0.6))}.buttonStyle(.plain)
  HStack(spacing:8){Label("Alex",systemImage:"person.crop.circle");Text("·");Label("Riverside Books",systemImage:"mappin")}.font(.system(size:12)).foregroundStyle(.secondary).padding(.horizontal,9).padding(.vertical,9)
  Text("Related records").font(.system(size:12,weight:.medium)).foregroundStyle(.secondary).padding(.horizontal,3).padding(.top,12)
  NavigationLink(value:Route.record("file")){RawRow(record:model.entry("file"))}.buttonStyle(.plain)
 }.padding(.horizontal,15).padding(.bottom,22)}.scrollIndicators(.hidden).background(paper)}
}

struct CompiledMemory:View {
 @Bindable var model:TormieModel
 var body:some View {ScrollViewReader{proxy in ScrollView{VStack(alignment:.leading,spacing:27){
  HStack(spacing:8){TormieMark(size:22);Text("Compiled by Tormie · Simulation").font(.system(size:11,weight:.medium)).foregroundStyle(.secondary);Spacer();Text("October 26–30").font(.system(size:11)).foregroundStyle(.secondary)}.padding(.top,14)
  Text("Next meeting\nwith Alex").font(.system(size:36,weight:.semibold)).tracking(-1.0).lineSpacing(3)
  HStack(alignment:.top,spacing:22){VStack(alignment:.leading,spacing:17){fact("When",model.memory.appointment);fact("Where",model.memory.location);fact("Bring",model.memory.carry)};Spacer(minLength:3);Photo().frame(width:107,height:151).clipShape(RoundedRectangle(cornerRadius:19))}
  Divider()
  VStack(alignment:.leading,spacing:13){Text("How the plan changed").font(.system(size:15,weight:.semibold));Text("On October 26, you talked about the photography book at the bookshop. On October 30, Friday became next Monday. The bookshop and book stayed the same.").font(.system(size:17)).lineSpacing(7);Text("Today's video kept the same riverside window.").font(.system(size:16)).lineSpacing(6).foregroundStyle(.secondary)}
  Button{withAnimation(.spring(response:0.4,dampingFraction:0.9)){model.memorySourcesExpanded.toggle()}}label:{HStack{Text("\(model.sources.count) original records").font(.system(size:14,weight:.medium));Spacer();Image(systemName:model.memorySourcesExpanded ? "chevron.up":"chevron.down").font(.system(size:12))}.padding(.vertical,12)}.buttonStyle(.plain).id("sources")
  if model.memorySourcesExpanded {VStack(alignment:.leading,spacing:22){ForEach(model.sources){r in NavigationLink(value:Route.record(r.id)){HStack(alignment:.top,spacing:13){Image(systemName:r.kind == .video ? "play.rectangle":r.kind == .voice ? "waveform":r.kind == .file ? "doc.text":"photo").font(.system(size:18)).foregroundStyle(moss).frame(width:25);VStack(alignment:.leading,spacing:6){Text(r.words.isEmpty ? r.filename:r.words).font(.system(size:14)).lineSpacing(4).lineLimit(2);Text(r.date+" · "+r.time).font(.system(size:10)).foregroundStyle(.secondary)};Spacer();Image(systemName:"arrow.up.right").font(.system(size:11)).foregroundStyle(.secondary)}}.buttonStyle(.plain)}}.transition(.opacity)}
 }.padding(.horizontal,25).padding(.bottom,35)}.scrollIndicators(.hidden).background(paper).onChange(of:model.memoryTarget){_,target in withAnimation(.smooth(duration:0.8)){proxy.scrollTo(target,anchor:.top)}}}
 .navigationBarTitleDisplayMode(.inline).toolbar{ToolbarItem(placement:.principal){Text("Memory").font(.system(size:13,weight:.semibold))};ToolbarItem(placement:.topBarTrailing){Button{model.chat("This Memory")}label:{Image(systemName:"sparkle")}}}
 }
 func fact(_ key:String,_ value:String)->some View {VStack(alignment:.leading,spacing:5){Text(key).font(.system(size:10,weight:.medium)).foregroundStyle(.secondary);Text(value).font(.system(size:17,weight:.medium))}}
}

struct TormieChat:View {
 @Bindable var model:TormieModel
 var context:Record?{model.activeContextID.map{model.entry($0)}}
 var body:some View {
  VStack(alignment:.leading,spacing:21){
   HStack(spacing:10){TormieMark(size:34);VStack(alignment:.leading,spacing:4){Text("Tormie").font(.system(size:19,weight:.semibold));Menu{Button("All of today's records"){model.activeContextID=nil;model.chatScope="Today's records"}}label:{HStack(spacing:5){Text(model.chatScope);Image(systemName:"chevron.down").font(.system(size:8))}.font(prototypeFont(10.5)).foregroundStyle(.secondary)}};Spacer();Button{model.modal=nil}label:{Image(systemName:"xmark").font(.system(size:13)).frame(width:32,height:32).glassEffect(.regular,in:.circle)}.buttonStyle(.plain)}
   ScrollView {VStack(alignment:.leading,spacing:21){
    if let r=context {Text(r.words).font(prototypeFont(14)).foregroundStyle(Color(white:0.43)).lineSpacing(4).lineLimit(3).frame(maxWidth:.infinity,alignment:.leading).padding(13).background(cardPaper,in:RoundedRectangle(cornerRadius:12))}
    if model.chatAnswered {
     Text(model.chatDraft).font(prototypeFont(14)).foregroundStyle(.secondary)
     Text(context.map{model.homeFull($0.id)} ?? "The bookshop, Alex and the photography book connect these records. The date follows your later words, next Monday. Friday remains in the original record.").font(prototypeFont(17)).lineSpacing(7)
     Button{model.modal=nil;Task{try? await Task.sleep(for:.milliseconds(450));model.path=[.memory]}}label:{HStack{Text("Back to this Memory").font(prototypeFont(13));Spacer();Image(systemName:"arrow.up.right").font(.system(size:12))}.padding(14).background(cardPaper,in:RoundedRectangle(cornerRadius:12))}.buttonStyle(.plain)
    }else{
     Text(context.map{model.homeBrief($0.id)} ?? "The bookshop and photography book appear again in today's records.").font(prototypeFont(18)).lineSpacing(6)
     VStack(alignment:.leading,spacing:1){suggestion(context == nil ? "How are these records connected?":"How does this connect to earlier records?");suggestion("What is this Memory based on?")}
    }
   }.frame(maxWidth:.infinity,alignment:.leading)}.scrollIndicators(.hidden)
   HStack{TextField("Talk with Tormie",text:$model.chatDraft).font(prototypeFont(15));Button{model.chatAnswered=true}label:{Image(systemName:"arrow.up").font(.system(size:17,weight:.semibold)).frame(width:30,height:36)}.buttonStyle(.plain)}.padding(.horizontal,16).frame(height:50).glassEffect(.regular.interactive(),in:.capsule)
  }.foregroundStyle(sourceInk).padding(.horizontal,22).padding(.top,30).padding(.bottom,19).presentationDetents(model.chatAnswered ? [.large]:[.height(450),.large]).presentationDragIndicator(.visible)
 }
 func suggestion(_ title:String)->some View {Button{model.chatDraft=title;withAnimation(.easeInOut(duration:0.3)){model.chatAnswered=true}}label:{HStack{Text(title).font(prototypeFont(13));Spacer();Image(systemName:"arrow.up.left").font(.system(size:11))}.padding(.vertical,14)}.buttonStyle(.plain)}
}
struct TormieSources:View {
 @Bindable var model:TormieModel
 var body:some View {VStack(alignment:.leading,spacing:20){HStack{TormieMark(size:27);Text("Sources for this reply").font(prototypeFont(17,medium:true));Spacer();Button{model.modal=nil}label:{Image(systemName:"xmark").font(.system(size:13)).frame(width:30,height:30).glassEffect(.regular,in:.circle)}.buttonStyle(.plain)}
  if let id=model.activeContextID {Text(model.homeBrief(id)).font(prototypeFont(14)).foregroundStyle(.secondary).lineSpacing(4)}
  ForEach(model.evidence(model.activeContextID).prefix(3)){r in Button{model.modal=nil;Task{try? await Task.sleep(for:.milliseconds(450));model.path=[.record(r.id)]}}label:{HStack(alignment:.top,spacing:11){Text(r.date=="Today" ? "30":"26").font(.system(size:21,weight:.medium,design:.rounded)).foregroundStyle(.secondary).frame(width:30);VStack(alignment:.leading,spacing:5){Text(r.words).font(prototypeFont(14)).lineLimit(2).lineSpacing(4);Text("October 2026 · "+r.time).font(.system(size:10.5)).foregroundStyle(stampInk)};Spacer();Image(systemName:"arrow.up.right").font(.system(size:10)).foregroundStyle(.secondary)}}.buttonStyle(.plain)}
  Spacer(minLength:0)
 }.foregroundStyle(sourceInk).padding(.horizontal,24).padding(.top,33).padding(.bottom,20).presentationDetents([.medium,.large]).presentationDragIndicator(.visible)}
}


struct AgentProfileView:View {
 @Bindable var model:TormieModel
 @Environment(\.dismiss) private var dismiss
 var body:some View {NavigationStack{VStack(spacing:0){
  Picker("Profile",selection:$model.profileTab){Text("About").tag(0);Text("Skills").tag(1);Text("Connections").tag(2)}.pickerStyle(.segmented).padding(.horizontal,23).padding(.top,12).padding(.bottom,13)
  Form {
   if model.profileTab==0 {
    Section {HStack(alignment:.top,spacing:16){TormieCompanion(state:.wave,size:69,animated:true);VStack(alignment:.leading,spacing:9){TextField("Name",text:$model.profile.name).font(prototypeFont(24,medium:true));Text("Companion").font(prototypeFont(11)).foregroundStyle(.secondary);TextField("A short introduction",text:$model.profile.bio,axis:.vertical).font(prototypeFont(14)).lineLimit(2...4).foregroundStyle(.secondary)}}.padding(.vertical,9)}.listRowBackground(cardPaper)
    Section("The little paper companion") {TormieCompanionPreview()}.listRowBackground(cardPaper)
    Section("Preferences") {Toggle("Use past conversations",isOn:$model.profile.useHistory);Toggle("Brief replies beside records",isOn:$model.profile.autoFeedback)}.listRowBackground(cardPaper)
    Section {Text("One companion and one ongoing conversation. Opening a record adds its reference context.").font(prototypeFont(12)).foregroundStyle(.secondary).lineSpacing(4)}.listRowBackground(Color.clear)
   } else if model.profileTab==1 {
    Section("Tormie Skills") {ForEach($model.profile.skills){$skill in Toggle(isOn:$skill.enabled){VStack(alignment:.leading,spacing:6){Text(skill.title).font(prototypeFont(15,medium:true));Text(skill.detail).font(prototypeFont(12)).foregroundStyle(.secondary).lineSpacing(3)}.padding(.vertical,5)}}}.listRowBackground(cardPaper)
    Section {Label("Originals stay intact. Interpretations are stored separately.",systemImage:"lock.shield").font(prototypeFont(12)).foregroundStyle(.secondary);Text("Skills control replies and referenced records. This prototype uses local simulation.").font(prototypeFont(12)).foregroundStyle(.secondary).lineSpacing(4)}.listRowBackground(Color.clear)
   } else {
    Section("Agent service") {TextField("https://service.example",text:$model.profile.endpoint).font(.system(size:14)).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL);HStack{Text("Status");Spacer();Text("Not connected").foregroundStyle(.secondary)}}.listRowBackground(cardPaper)
    Section("Reference links") {ForEach($model.profile.links){$link in VStack(alignment:.leading,spacing:10){TextField("Link name",text:$link.name).font(prototypeFont(14));TextField("https://…",text:$link.url).font(.system(size:13)).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)}.padding(.vertical,5)};Button{model.profile.links.append(AgentLink())}label:{Label("Add a link",systemImage:"plus")}}.listRowBackground(cardPaper)
    Section {Text("Configuration is saved only on this device. This prototype does not connect to services.").font(prototypeFont(12)).foregroundStyle(.secondary).lineSpacing(4)}.listRowBackground(Color.clear)
   }
  }.scrollContentBackground(.hidden).background(paper).font(prototypeFont(15)).tint(sourceInk)
 }.background(paper).navigationTitle(model.profile.name).navigationBarTitleDisplayMode(.inline).toolbar{ToolbarItem(placement:.topBarTrailing){Button("Done"){model.saveProfile();dismiss()}.font(prototypeFont(14,medium:true))}}}.presentationDetents([.large]).onDisappear{model.saveProfile()}}
}
struct FunctionsView:View {
 @Bindable var model:TormieModel
 var body:some View {NavigationStack{VStack(alignment:.leading,spacing:5){
  row("rectangle.stack","Original records","Return to what you left here"){model.modal=nil;withAnimation(.smooth){model.page=0}}
  row("square.stack.3d.up","Memory","Compiled connections and their sources"){model.modal = .memory}
  row("magnifyingglass","Search records","Search the original words"){model.modal = .search}
  Divider().padding(.vertical,12)
  row("person.crop.circle","Tormie profile","Identity, Skills and connections"){model.profileTab=0;model.modal = .profile}
  row("info.circle","About this prototype","Synthetic examples and local storage"){model.modal = .about}
  Spacer(minLength:0)
 }.padding(.horizontal,23).padding(.top,18).background(paper).navigationTitle("Menu").navigationBarTitleDisplayMode(.inline).toolbar{ToolbarItem(placement:.topBarTrailing){Button{model.modal=nil}label:{Image(systemName:"xmark")}}}}.presentationDetents([.height(430),.large])}
 func row(_ icon:String,_ title:String,_ detail:String,action:@escaping()->Void)->some View {Button(action:action){HStack(spacing:15){Image(systemName:icon).font(.system(size:21,weight:.regular)).frame(width:27);VStack(alignment:.leading,spacing:5){Text(title).font(prototypeFont(16,medium:true));Text(detail).font(prototypeFont(11.5)).foregroundStyle(.secondary)};Spacer();Image(systemName:"chevron.right").font(.system(size:11)).foregroundStyle(.secondary)}.padding(.vertical,16)}.buttonStyle(.plain)}
}
struct EditNoteView:View {
 @Bindable var model:TormieModel
 @FocusState private var focused:Bool
 var body:some View {NavigationStack{VStack(alignment:.leading,spacing:18){TextEditor(text:$model.editorDraft).focused($focused).font(prototypeFont(18)).scrollContentBackground(.hidden).frame(minHeight:250);Text("You are editing the original record. Saving retains the previous version.").font(prototypeFont(11.5)).foregroundStyle(.secondary)}.padding(22).background(paper).navigationTitle("Edit record").navigationBarTitleDisplayMode(.inline).toolbar{ToolbarItem(placement:.topBarLeading){Button("Cancel"){model.modal=nil}};ToolbarItem(placement:.topBarTrailing){Button("Save"){model.saveEdit()}.font(prototypeFont(14,medium:true)).disabled(model.editorDraft.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)}}}.presentationDetents([.large]).task{if !model.demo{focused=true}}}
}
struct NoteOriginalView:View {
 @Bindable var model:TormieModel;let id:String
 var citedSnapshot:String?=nil
 @State private var player:AVPlayer?
 var record:Record{model.entry(id)}
 var inspectedText:String{OriginalText.inspectionText(current:record.words,citedSnapshot:citedSnapshot)}
 var body:some View {NavigationStack{ScrollView{VStack(alignment:.leading,spacing:24){
  if citedSnapshot != nil {
   Text("Referenced original · saved snapshot").font(prototypeFont(13,medium:true))
   Text(inspectedText).font(prototypeFont(20)).lineSpacing(7).textSelection(.enabled)
   Text("The text saved when this reference was added.").font(prototypeFont(12)).foregroundStyle(.secondary)
   Divider()
   Text("Current original").font(prototypeFont(13,medium:true))
  }
  Text((record.date=="Today" ? "October 30, 2026":"October 26, 2026")+" · "+record.time).font(prototypeFont(11)).foregroundStyle(stampInk)
  if record.kind == .video{VideoPlayer(player:player).frame(height:235).clipShape(RoundedRectangle(cornerRadius:19))}
  if record.kind == .photo{Photo(data:record.poster).frame(height:235).clipShape(RoundedRectangle(cornerRadius:19))}
  if record.kind == .voice{HStack{Image(systemName:"play.fill");Wave();Spacer();Text(clock(record.duration ?? 18)).font(.system(size:11))}.foregroundStyle(.secondary)}
  Text(citedSnapshot == nil ? inspectedText:record.words).font(prototypeFont(20)).lineSpacing(7).textSelection(.enabled)
  if model.revisions.contains(where:{$0.noteID==id}){Divider();Text("Previous versions").font(prototypeFont(13,medium:true));ForEach(Array(model.revisions.filter{$0.noteID==id}.enumerated()),id:\.offset){_,v in Text(v.before).font(prototypeFont(14)).foregroundStyle(.secondary).lineSpacing(4)}}
 }.padding(24)}.background(paper).navigationTitle("Original record").navigationBarTitleDisplayMode(.inline).toolbar{ToolbarItem(placement:.topBarTrailing){Button("Done"){model.modal=nil}}}}.presentationDetents([.large]).task{if record.kind == .video,let url=record.url{player=AVPlayer(url:url)}}.onDisappear{player?.pause()}}
}
struct NoteSearchView:View {
 @Bindable var model:TormieModel
 @State private var query=""
 var results:[Record]{query.isEmpty ? model.records:model.records.filter{$0.words.localizedCaseInsensitiveContains(query) || $0.filename.localizedCaseInsensitiveContains(query)}}
 var body:some View {NavigationStack{List(results){r in Button{model.modal=nil;Task{try? await Task.sleep(for:.milliseconds(400));model.focusNote(r.id)}}label:{VStack(alignment:.leading,spacing:7){Text(r.words.isEmpty ? r.filename:r.words).font(prototypeFont(14)).lineLimit(3);Text(r.date+" · "+r.time).font(.system(size:10.5)).foregroundStyle(stampInk)}.padding(.vertical,6)}.buttonStyle(.plain)}.listStyle(.plain).searchable(text:$query,prompt:"Search original words or files").navigationTitle("Search records").navigationBarTitleDisplayMode(.inline).toolbar{ToolbarItem(placement:.topBarTrailing){Button("Done"){model.modal=nil}}}}.presentationDetents([.large])}
}

struct HomeCard:View {
 @Bindable var model:TormieModel;let record:Record;var zoom:Namespace.ID
 var body:some View {Button{model.focusNote(record.id)}label:{VStack(alignment:.leading,spacing:0){
  RecordBody(record:record).padding(.horizontal,13).padding(.top,11).padding(.bottom,9)
  if model.profile.autoFeedback {
   VStack(spacing:0){Rectangle().fill(cardLine).frame(height:0.5).padding(.horizontal,12);HStack(alignment:.firstTextBaseline,spacing:7){Text("Tormie").font(.system(size:10.5,weight:.medium)).foregroundStyle(Color(white:0.35));if model.replies[record.id] != nil{Text(model.homeBrief(record.id)).font(prototypeFont(12)).foregroundStyle(Color(white:0.41)).lineLimit(1)}else{Text("···").font(.system(size:12)).foregroundStyle(.secondary)};Spacer(minLength:0)}.padding(.horizontal,13).padding(.vertical,8)}.background(Color(red:0.949,green:0.949,blue:0.937))
  }
 }.background(cardPaper).clipShape(RoundedRectangle(cornerRadius:16)).overlay(RoundedRectangle(cornerRadius:16).stroke(cardLine,lineWidth:0.6)).contentShape(RoundedRectangle(cornerRadius:16))
 }.buttonStyle(.plain)
 .contextMenu {
  Button(record.pinned == true ? "Unpin":"Pin",systemImage:"pin"){model.togglePin(record.id)}
  Button("Edit record",systemImage:"square.and.pencil"){model.beginEdit(record.id)}
  Button("View original and revision history",systemImage:"doc.text"){model.openOriginal(record.id)}
  Button("Copy original",systemImage:"doc.on.doc"){UIPasteboard.general.string=model.entry(record.id).words}
 }

 .accessibilityElement(children:.ignore).accessibilityLabel("Record, "+record.words).accessibilityHint("Tap to reference in the conversation; hold for actions").accessibilityAddTraits(.isButton).accessibilityAction{model.focusNote(record.id)}.accessibilityAction(named:Text("Pin or unpin")){model.togglePin(record.id)}.accessibilityAction(named:Text("Edit record")){model.beginEdit(record.id)}.task{if model.profile.autoFeedback{model.observe(record.id)}}}
}
