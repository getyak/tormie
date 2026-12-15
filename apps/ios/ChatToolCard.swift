import SwiftUI

/// A disclosure row in a List makes the whole row its toggle, so touching a card inside the
/// group closed the group again and the research cards could never be read. This keeps the
/// toggle on the label alone and leaves the cards below it as ordinary content.
struct ToolActivityGroup<Label: View, Content: View>: View {
 let label: Label
 let content: Content
 @State private var expanded = false
 @Environment(\.accessibilityReduceMotion) private var reduceMotion
 init(@ViewBuilder label: () -> Label, @ViewBuilder content: () -> Content) {
  self.label = label(); self.content = content()
 }
 var body: some View {
  Button {
   withAnimation(reduceMotion ? nil : .snappy) { expanded.toggle() }
  } label: {
   HStack(spacing: 8) {
    label
    Spacer(minLength: 0)
    Image(systemName: "chevron.right")
     .font(.subheadline.weight(.semibold))
     .foregroundStyle(.tertiary)
     .rotationEffect(.degrees(expanded ? 90 : 0))
     .accessibilityHidden(true)
   }
   .frame(minHeight: 44)
   .contentShape(Rectangle())
  }
  .buttonStyle(.plain)
  .accessibilityValue(expanded ? "Expanded" : "Collapsed")
  if expanded { content }
 }
}

struct ChatRunToolCards: View {
 let activity: ChatRunActivity
 let store: WorkspaceStore

 var body: some View {
  let reading = activity.requests.filter { $0.noteReadingTitle != nil && !$0.needsApproval }
  let other = activity.requests.filter { $0.noteReadingTitle == nil || $0.needsApproval }
  let receipts = other.filter { $0.status == "complete" && $0.noteProposal == nil }
  ForEach(other.filter { $0.status != "complete" || $0.noteProposal != nil }) { request in
   ChatToolCard(runID: activity.id, request: request, store: store)
  }
  if !receipts.isEmpty {
   ToolActivityGroup {
    Label("Tools used (\(receipts.count))", systemImage: "wrench.and.screwdriver")
      .font(.caption).foregroundStyle(.secondary)
   } content: {
    ForEach(receipts) { request in
     ChatToolCard(runID: activity.id, request: request, store: store)
    }
   }
  }
  if !reading.isEmpty {
   ToolActivityGroup {
    Label("Notes research (\(reading.count))", systemImage: "magnifyingglass").font(.caption).foregroundStyle(.secondary)
   } content: {
    ForEach(reading) { request in
     ChatToolCard(runID: activity.id, request: request, store: store)
    }
   }
   .accessibilityIdentifier("chat-note-research-activity")
  }
 }
}

/// Earlier runs use the same group, so their cards stay readable too.
struct EarlierToolActivity: View {
 let history: [ChatRunActivity]
 let store: WorkspaceStore
 var body: some View {
  ToolActivityGroup {
   Text("Earlier tool activity")
  } content: {
   ForEach(history) { entry in
    ChatRunToolCards(activity: entry, store: store)
   }
  }
 }
}

struct ChatToolCard:View {
 let runID:String
 let request:ChatToolRequest
 let store:WorkspaceStore
 @State private var detailsExpanded: Bool?
 @State private var editedNote:String?
 @State private var showSavedNote=false
 private var identity:String{runID+":"+request.id}
 /// Several research cards in one run can share a title, so the searched words tell them apart.
 private var searchedWords:String?{
  guard request.noteReadingTitle != nil, case .object(let fields)=request.arguments else{return nil}
  for key in ["query","date"]{
   if case .string(let value)=fields[key], !value.isEmpty{return value}
  }
  return nil
 }
 @ViewBuilder private var decisionButtons: some View {
  Button{Task{await store.decideTool(runID:runID,requestID:request.id,approved:true)}}label:{Text("Allow once").inverseFilledLabel()}
   .buttonStyle(.borderedProminent).tint(liveGreen).accessibilityIdentifier("chat-tool-allow")
  Button("Decline"){Task{await store.decideTool(runID:runID,requestID:request.id,approved:false)}}
   .buttonStyle(.bordered).accessibilityIdentifier("chat-tool-decline")
 }
 var body:some View {
  VStack(alignment:.leading,spacing:12) {
   if let proposal=request.noteProposal { noteReview(proposal) }
   else {
    Text(request.noteReadingTitle ?? request.tool).font(.subheadline.weight(.semibold)).textSelection(.enabled)
    if let searchedWords{
     Text(searchedWords).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
      .accessibilityIdentifier("chat-tool-keywords")
    }
    let status = request.noteReadingTitle != nil && request.status == "complete" ? "Completed" : request.statusLabel
    Label("\(request.service) · \(status)", systemImage: request.noteReadingTitle == nil ? "link" : "magnifyingglass")
     .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
     .accessibilityIdentifier("chat-tool-status")
    DisclosureGroup(isExpanded: Binding(
      get: { detailsExpanded ?? request.needsApproval },
      set: { detailsExpanded = $0 }
    )) {
     VStack(alignment:.leading,spacing:8) {
      Text("Arguments").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
      ScrollView {
       Text(request.arguments.pretty).font(.footnote.monospaced())
        .frame(maxWidth:.infinity,alignment:.leading).textSelection(.enabled)
      }.frame(maxHeight:220)
      if let result=request.result {
       Text("Result from \(request.service)").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
       // Unbounded, one research result grew the row to thousands of points and buried the conversation.
       ScrollView {
        Text(result.pretty).font(.footnote.monospaced())
         .frame(maxWidth:.infinity,alignment:.leading).textSelection(.enabled)
       }.frame(maxHeight:220)
      }
      if let error=request.error {
       Text(error.pretty).font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)
      }
     }.padding(.top,8)
    } label: {
     // A one-line label is a 19pt target; the row is the control, so it gets the full 44pt.
     Text("Details").frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
    }.font(.subheadline).accessibilityIdentifier("chat-tool-details")
    if request.needsApproval {
     Text("Send these exact arguments to \(request.service) and run this tool once.")
      .font(.footnote).foregroundStyle(.secondary)
     ViewThatFits(in:.horizontal) {
      HStack { decisionButtons }.fixedSize(horizontal:true,vertical:false)
      VStack(alignment:.leading) { decisionButtons }
     }.controlSize(.large).disabled(store.toolDecisionBusy.contains(identity))
    }
   }
   if let error=store.toolDecisionErrors[identity]{Text(error).font(.footnote).foregroundStyle(.secondary)}
  }.padding(16).frame(maxWidth:.infinity,alignment:.leading)
   .background(liveSurface,in:RoundedRectangle(cornerRadius:16))
   .overlay(RoundedRectangle(cornerRadius:16).strokeBorder(Color.secondary.opacity(0.2)))
   .accessibilityElement(children:.contain).accessibilityIdentifier("chat-tool-card")
 }
 @ViewBuilder private func noteReview(_ proposal:String) -> some View {
  let retained=store.submittedNoteReviews[identity]
  let text=retained ?? editedNote ?? proposal
  let busy=store.toolDecisionBusy.contains(identity)
  if request.needsApproval {
   Text("Review new note").font(.headline)
   TextEditor(text:Binding(get:{ retained ?? editedNote ?? proposal },set:{ editedNote=$0 }))
    .frame(minHeight:112,maxHeight:180).accessibilityLabel("Note text").accessibilityIdentifier("chat-note-review-text")
    .disabled(busy || retained != nil)
   let actions = Group {
    Button {Task{await store.decideTool(runID:runID,requestID:request.id,approved:true,noteText:text)}} label: {Text("Save note").inverseFilledLabel()}
     .buttonStyle(.borderedProminent).tint(liveGreen).accessibilityIdentifier("chat-note-save")
     .disabled(busy || text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || text.utf8.count>16384)
    Button("Cancel") {Task{await store.decideTool(runID:runID,requestID:request.id,approved:false)}}
     .buttonStyle(.bordered).accessibilityIdentifier("chat-note-cancel").disabled(busy || retained != nil)
   }
   ViewThatFits(in: .horizontal) {
    HStack { actions }.fixedSize(horizontal: true, vertical: false)
    VStack(alignment: .leading) { actions }
   }.controlSize(.large)
  } else if let saved=request.savedNote {
   Text("Saved to Notes").font(.headline)
   // The conversation list applies .buttonStyle(.plain), which left this action as plain
   // body text. It now carries the same bordered language as the card's other decisions.
   Button("Open saved note") {showSavedNote=true}
    .buttonStyle(.bordered).tint(liveGreen).controlSize(.large)
    .sheet(isPresented:$showSavedNote) {LiveSourceSheet(store:store,source:saved,referencedAssets:[],presentedFromChat:true)}
  } else {
   Text(request.status=="denied" ? "Note cancelled" : request.statusLabel).font(.headline)
  }
 }
}
