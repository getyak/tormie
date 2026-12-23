import SwiftUI

/// A disclosure row in a List makes the whole row its toggle, so touching a card inside the
/// group closed the group again and the research cards could never be read. This keeps the
/// toggle on the label alone and leaves the cards below it as ordinary content.
struct ToolActivityGroup<Label: View, Content: View>: View {
 let label: Label
 let content: Content
 @State private var expanded = false
 @Environment(\.interfaceLanguage) private var language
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
  .accessibilityValue(language.text(expanded ? .iosExpanded : .iosCollapsed))
  if expanded { content }
 }
}

struct ChatRunToolCards: View {
 let activity: ChatRunActivity
 let store: WorkspaceStore
 @Environment(\.interfaceLanguage) private var language

 var body: some View {
  let reading = activity.requests.filter { $0.noteReadingTitle != nil && !$0.needsApproval }
  let other = activity.requests.filter { $0.noteReadingTitle == nil || $0.needsApproval }
  let receipts = other.filter { $0.status == "complete" && $0.noteProposal == nil }
  ForEach(other.filter { $0.status != "complete" || $0.noteProposal != nil }) { request in
   ChatToolCard(runID: activity.id, request: request, store: store)
  }
  if !receipts.isEmpty {
   ToolActivityGroup {
    Label("\(language.text(.writingTools)) (\(receipts.count))", systemImage: "wrench.and.screwdriver")
      .font(.caption).foregroundStyle(.secondary)
   } content: {
    ForEach(receipts) { request in
     ChatToolCard(runID: activity.id, request: request, store: store)
    }
   }
  }
  if !reading.isEmpty {
   ToolActivityGroup {
    Label("\(language.text(.notesInquiry)) (\(reading.count))", systemImage: "magnifyingglass").font(.caption).foregroundStyle(.secondary)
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
 @Environment(\.interfaceLanguage) private var language
 var body: some View {
  ToolActivityGroup {
   Text(language.text(.iosEarlierTools))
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
 @Environment(\.interfaceLanguage) private var language
 @State private var detailsExpanded: Bool?
 private func localizedTitle(_ raw: String) -> String {
  switch raw {
  case "Search notes": return language.text(.iosSearch)
  case "Browse notes": return language.text(.pluginsToolList)
  case "Read a note": return language.text(.iosToolReadNote)
  case "Find notes by date": return language.text(.iosToolNotesByDate)
  case "Count notes": return language.text(.pluginsToolStats)
  case "Find related notes": return language.text(.iosToolNotesRelated)
  case "Find matching terms": return language.text(.iosToolNotesTerms)
  case "Compare note versions": return language.text(.iosToolNotesVersions)
  case "Build note context": return language.text(.iosToolContextBuild)
  case "Preview note groups": return language.text(.iosToolGroupsPreview)
  case "Check note evidence": return language.text(.iosToolNoteEvidence)
  default: return raw
  }
 }
 private func localizedToolStatus(_ raw: String) -> String {
  switch raw {
  case "Permission needed": return language.text(.iosToolStatusPermission)
  case "Allowed · waiting for service": return language.text(.iosToolStatusAllowed)
  case "Running on connected service…": return language.text(.iosToolStatusRunning)
  case "Waiting for delegated Agent…": return language.text(.iosToolStatusDelegated)
  case "External result": return language.text(.iosToolStatusExternal)
  case "Cancelled · no further tool will run": return language.text(.iosToolStatusCancelled)
  case "Declined · no tool was run": return language.text(.iosToolStatusDeclined)
  case "Tool failed": return language.text(.iosToolStatusFailed)
  case "Outcome unconfirmed · check the external service before trying again": return language.text(.iosToolStatusUncertain)
  case "Status unavailable": return language.text(.chatStatusUnavailable)
  default: return raw
  }
 }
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
  Button{Task{await store.decideTool(runID:runID,requestID:request.id,approved:true)}}label:{Text(language.text(.approvalOnce)).inverseFilledLabel()}
   .buttonStyle(.borderedProminent).tint(liveGreen).accessibilityIdentifier("chat-tool-allow")
  Button(language.text(.approvalDecline)){Task{await store.decideTool(runID:runID,requestID:request.id,approved:false)}}
   .buttonStyle(.bordered).accessibilityIdentifier("chat-tool-decline")
 }
 var body:some View {
  if let proposal = request.noteProposal {
   ChatNoteReviewCard(store: store, runID: runID, request: request, proposal: proposal)
     .id(identity)
  } else {
   standardTool
  }
 }
 private var standardTool: some View {
  VStack(alignment:.leading,spacing:12) {
    Text(request.noteReadingTitle.map(localizedTitle) ?? request.tool).font(.subheadline.weight(.semibold)).textSelection(.enabled)
    if let searchedWords{
     Text(searchedWords).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
      .accessibilityIdentifier("chat-tool-keywords")
    }
    let status = request.noteReadingTitle != nil && request.status == "complete" ? language.text(.iosToolCompleted) : localizedToolStatus(request.statusLabel)
    Label("\(request.service) · \(status)", systemImage: request.noteReadingTitle == nil ? "link" : "magnifyingglass")
     .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
     .accessibilityIdentifier("chat-tool-status")
    DisclosureGroup(isExpanded: Binding(
      get: { detailsExpanded ?? request.needsApproval },
      set: { detailsExpanded = $0 }
    )) {
     VStack(alignment:.leading,spacing:8) {
      Text(language.text(.iosToolArguments)).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
      ScrollView {
       Text(request.arguments.pretty).font(.footnote.monospaced())
        .frame(maxWidth:.infinity,alignment:.leading).textSelection(.enabled)
      }.frame(maxHeight:220)
      if let result=request.result {
       Text(language.text(.iosToolResultFrom).replacingOccurrences(of: "{service}", with: request.service)).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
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
     Text(language.text(.iosToolDetails)).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
    }.font(.subheadline).accessibilityIdentifier("chat-tool-details")
    if request.needsApproval {
     Text(language.text(.iosToolApprovalPrompt).replacingOccurrences(of: "{service}", with: request.service))
      .font(.footnote).foregroundStyle(.secondary)
     ViewThatFits(in:.horizontal) {
      HStack { decisionButtons }.fixedSize(horizontal:true,vertical:false)
      VStack(alignment:.leading) { decisionButtons }
     }.controlSize(.large).disabled(store.toolDecisionBusy.contains(identity))
    }
   if let error=store.toolDecisionErrors[identity]{Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.secondary)}
  }.padding(16).frame(maxWidth:.infinity,alignment:.leading)
   .background(liveSurface,in:RoundedRectangle(cornerRadius:16))
   .overlay(RoundedRectangle(cornerRadius:16).strokeBorder(Color.secondary.opacity(0.2)))
   .accessibilityElement(children:.contain).accessibilityIdentifier("chat-tool-card")
 }
}

private struct ChatNoteReviewCard: View {
  let store: WorkspaceStore
  let runID: String
  let request: ChatToolRequest
  let proposal: String
  @Environment(\.interfaceLanguage) private var language
  @State private var editing = false
  @State private var showingSource = false

  private var key: String { runID + ":" + request.id }
  private var text: String { store.submittedNoteReviews[key] ?? store.noteReviewDrafts[key] ?? proposal }
  private var busy: Bool { store.toolDecisionBusy.contains(key) }
  private func localizedToolStatus(_ raw: String) -> String {
    switch raw {
    case "Permission needed": return language.text(.iosToolStatusPermission)
    case "Allowed · waiting for service": return language.text(.iosToolStatusAllowed)
    case "Running on connected service…": return language.text(.iosToolStatusRunning)
    case "Waiting for delegated Agent…": return language.text(.iosToolStatusDelegated)
    case "External result": return language.text(.iosToolStatusExternal)
    case "Cancelled · no further tool will run": return language.text(.iosToolStatusCancelled)
    case "Declined · no tool was run": return language.text(.iosToolStatusDeclined)
    case "Tool failed": return language.text(.iosToolStatusFailed)
    case "Outcome unconfirmed · check the external service before trying again": return language.text(.iosToolStatusUncertain)
    case "Status unavailable": return language.text(.chatStatusUnavailable)
    default: return raw
    }
  }

  var body: some View {
    if request.needsApproval {
      Button { editing = true } label: {
        VStack(alignment: .leading, spacing: 0) {
          HStack(spacing: 6) {
            Image(systemName: "note.text").font(.subheadline)
            Text(language.text(.iosNoteDraft)).font(.caption.weight(.medium))
            Spacer()
          }.foregroundStyle(liveReadingAnnotation).frame(minHeight: 44)
          if !text.isEmpty {
            RecordTaggedText(text: text, layout: .card(lineLimit: 5), proseFont: .subheadline)
              .allowsHitTesting(false).accessibilityHidden(true)
          }
          HStack(spacing: 6) {
            Image(systemName: "square.and.pencil")
            Text(language.text(store.submittedNoteReviews[key] == nil ? .iosNoteEdit : .iosNoteRetry))
            Spacer()
            Image(systemName: "chevron.right").font(.caption.weight(.medium))
          }.font(.subheadline.weight(.medium)).foregroundStyle(liveGreen).frame(minHeight: 44)
          if let error = store.toolDecisionErrors[key] {
            Text(store.submittedNoteReviews[key] == nil ? language.workspaceMessageText(error) : language.text(.iosNoteUnknown))
              .font(.footnote).foregroundStyle(.secondary).padding(.bottom, 12)
          }
        }
        .padding(.horizontal, 16).padding(.bottom, 2)
        .noteCardSurface()
      }.buttonStyle(.plain).disabled(busy)
        .accessibilityLabel(language.text(.iosNoteReview)).accessibilityValue(String(text.prefix(300)))
        .accessibilityIdentifier("chat-note-review")
        .overlay(alignment: .topTrailing) {
          if busy {
            ProgressView().controlSize(.small).frame(width: 44, height: 44)
          } else if store.submittedNoteReviews[key] == nil {
            Menu {
              Button(language.text(.iosNoteDiscard), systemImage: "trash", role: .destructive) {
                Task { await store.decideTool(runID: runID, requestID: request.id, approved: false) }
              }.accessibilityIdentifier("chat-note-cancel")
            } label: {
              Image(systemName: "ellipsis.circle").font(.body).frame(width: 44, height: 44)
            }.buttonStyle(.borderless).tint(liveReadingAnnotation)
              .accessibilityLabel(language.text(.iosNoteActions)).accessibilityIdentifier("chat-note-actions")
              .padding(.trailing, 6)
          }
        }
      .sheet(isPresented: $editing) {
        NewNoteReviewEditor(store: store, runID: runID, requestID: request.id,
          sessionID: store.writingSessionID, initialText: text)
      }
    } else if let saved = request.savedNote {
      Button { showingSource = true } label: {
        HStack(spacing: 8) {
          Label(language.text(.iosGuideSaved), systemImage: "checkmark.circle")
          Spacer()
          Image(systemName: "chevron.right").font(.caption.weight(.medium))
        }.font(.subheadline.weight(.medium)).foregroundStyle(liveGreen)
          .padding(.horizontal, 16).frame(minHeight: 50).noteCardSurface()
      }.buttonStyle(.plain).accessibilityLabel(language.text(.iosNoteOpen))
        .accessibilityIdentifier("chat-note-open")
        .sheet(isPresented: $showingSource) {
          LiveSourceSheet(store: store, source: saved, referencedAssets: [], presentedFromChat: true)
        }
    } else {
      Text(request.status == "denied" ? language.text(.iosNoteCancelled) : localizedToolStatus(request.statusLabel))
        .font(.footnote).foregroundStyle(.secondary)
    }
  }
}
