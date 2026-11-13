import SwiftUI

struct ChatToolCard:View {
 let runID:String
 let request:ChatToolRequest
 let store:WorkspaceStore
 @State private var showArguments=true
 private var identity:String{runID+":"+request.id}
 var body:some View {
  VStack(alignment:.leading,spacing:12) {
   Label("Connected service · \(request.service)",systemImage:"link").font(.caption).foregroundStyle(.secondary)
   Text(request.tool).font(.headline).textSelection(.enabled)
   Text(request.statusLabel).font(.subheadline).foregroundStyle(.secondary).accessibilityIdentifier("chat-tool-status")
   DisclosureGroup("Arguments",isExpanded:$showArguments){
    ScrollView{Text(request.arguments.pretty).font(.footnote.monospaced()).frame(maxWidth:.infinity,alignment:.leading).textSelection(.enabled)}.frame(maxHeight:220)
   }.font(.subheadline)
   if request.needsApproval {
    Text("Send these exact arguments to \(request.service) and run this tool once.").font(.footnote).foregroundStyle(.secondary)
    HStack {
     Button("Allow once"){Task{await store.decideTool(runID:runID,requestID:request.id,approved:true)}}.buttonStyle(.borderedProminent).tint(liveGreen).accessibilityIdentifier("chat-tool-allow")
     Button("Decline"){Task{await store.decideTool(runID:runID,requestID:request.id,approved:false)}}.buttonStyle(.bordered).accessibilityIdentifier("chat-tool-decline")
    }.controlSize(.large).disabled(store.toolDecisionBusy.contains(identity))
   }
   if let result=request.result {
    DisclosureGroup("Result from \(request.service)") { Text(result.pretty).font(.footnote.monospaced()).textSelection(.enabled) }
   }
   if let error=request.error{Text(error.pretty).font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)}
   if let error=store.toolDecisionErrors[identity]{Text(error).font(.footnote).foregroundStyle(.secondary)}
  }.padding(16).frame(maxWidth:.infinity,alignment:.leading)
   .background(liveSurface,in:RoundedRectangle(cornerRadius:16))
   .overlay(RoundedRectangle(cornerRadius:16).strokeBorder(Color.secondary.opacity(0.2)))
   .accessibilityElement(children:.contain).accessibilityIdentifier("chat-tool-card")
 }
}
