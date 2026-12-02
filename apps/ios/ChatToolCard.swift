import SwiftUI

struct ChatToolCard:View {
 let runID:String
 let request:ChatToolRequest
 let store:WorkspaceStore
 @State private var detailsExpanded: Bool?
 @State private var editedNote:String?
 @State private var showSavedNote=false
 private var identity:String{runID+":"+request.id}
 @ViewBuilder private var decisionButtons: some View {
  Button("Allow once"){Task{await store.decideTool(runID:runID,requestID:request.id,approved:true)}}
   .buttonStyle(.borderedProminent).tint(liveGreen).accessibilityIdentifier("chat-tool-allow")
  Button("Decline"){Task{await store.decideTool(runID:runID,requestID:request.id,approved:false)}}
   .buttonStyle(.bordered).accessibilityIdentifier("chat-tool-decline")
 }
 var body:some View {
  VStack(alignment:.leading,spacing:12) {
   if let proposal=request.noteProposal { noteReview(proposal) }
   else {
    Text(request.tool).font(.subheadline.weight(.semibold)).textSelection(.enabled)
    Label("\(request.service) · \(request.statusLabel)", systemImage: "link")
     .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
     .accessibilityIdentifier("chat-tool-status")
    DisclosureGroup("Details", isExpanded: Binding(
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
       Text(result.pretty).font(.footnote.monospaced()).textSelection(.enabled)
      }
      if let error=request.error {
       Text(error.pretty).font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)
      }
     }.padding(.top,8)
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
   HStack {
    Button("Save note") {Task{await store.decideTool(runID:runID,requestID:request.id,approved:true,noteText:text)}}
     .buttonStyle(.borderedProminent).tint(liveGreen).accessibilityIdentifier("chat-note-save")
     .disabled(busy || text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || text.utf8.count>16384)
    Button("Cancel") {Task{await store.decideTool(runID:runID,requestID:request.id,approved:false)}}
     .buttonStyle(.bordered).accessibilityIdentifier("chat-note-cancel").disabled(busy || retained != nil)
   }.controlSize(.large)
  } else if let saved=request.savedNote {
   Text("Saved to Notes").font(.headline)
   Button("Open saved note") {showSavedNote=true}
    .sheet(isPresented:$showSavedNote) {LiveSourceSheet(store:store,source:saved,referencedAssets:[],presentedFromChat:true)}
  } else {
   Text(request.status=="denied" ? "Note cancelled" : request.statusLabel).font(.headline)
  }
 }
}
