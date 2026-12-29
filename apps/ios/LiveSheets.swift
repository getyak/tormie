import AVKit
import CryptoKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

private struct RecordWritingSurface<Content: View, Footer: View>: View {
  @ViewBuilder let content: (CGFloat) -> Content
  @ViewBuilder let toolbar: () -> Footer

  var body: some View {
    VStack(spacing: 0) {
      GeometryReader { geometry in
        ScrollView { content(geometry.size.height) }
          .scrollDismissesKeyboard(.interactively)
          .clipped()
      }
      VStack(alignment: .leading, spacing: 0) { toolbar() }
    }.background(Color(.systemBackground))
  }
}

/// A draft can exceed the server limit while the writer trims or splits it.
/// Never put private text on the clipboard without an explicit tap.
struct NoteSizeNotice: View {
  let text: String
  var control: WritingEditorControl? = nil
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var copied = false

  var body: some View {
    let rejected = control?.rejectedGrowth == true
    if rejected || text.utf8.count > OriginalText.maximumBytes {
      let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
        : AnyLayout(HStackLayout(spacing: 10))
      layout {
        Text(language.text(rejected ? .iosWritingRejected : .iosWritingOverLimit))
          .font(.footnote).foregroundStyle(liveInk).fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityIdentifier("record-size-explanation")
        Button {
          if rejected { control?.rejectedGrowth = false; return }
          let current = control?.view?.text ?? text
          UIPasteboard.general.setItems([[UTType.utf8PlainText.identifier: Data(current.utf8)]],
            options: [.localOnly: true])
          copied = true
        } label: {
          Text(language.text(rejected ? .iosDone : (copied ? .iosCardCopied : .iosWritingCopyAll)))
            .font(.footnote.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
            .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).foregroundStyle(liveGreen)
          .accessibilityIdentifier(rejected ? "record-size-dismiss" : "record-copy-all")
      }
      .onChange(of: text) { _, _ in copied = false }
      .onDisappear { copied = false }
    }
  }
}

struct RecordWritingToolbar<ExtraTools: View>: View {
  let control: WritingEditorControl
  var tagCatalog: [String] = []
  @ViewBuilder let extraTools: () -> ExtraTools
  @Environment(\.interfaceLanguage) private var language

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let completion = control.tagCompletion { tagRail(completion) }
      Divider()
      HStack(spacing: 0) {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 0) {
            WritingTools(control: control, tint: liveGreen)
            extraTools()
          }
        }.scrollClipDisabled()
        WritingHistoryTools(control: control, tint: liveGreen)
      }.frame(maxWidth: .infinity, alignment: .leading)
        .buttonStyle(.plain).padding(.horizontal, 8)
    }
  }

  private struct TagChoice: Identifiable {
    let tag: String
    let create: Bool
    var id: String { (create ? "create:" : "tag:") + tag }
  }

  @ViewBuilder private func tagRail(_ completion: RecordTagCompletion) -> some View {
    let choices = Self.tagChoices(RecordTags.rankedTags(tagCatalog, query: completion.query), query: completion.query)
    if !choices.isEmpty {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 8) {
          ForEach(Array(choices.enumerated()), id: \.element.id) { index, choice in
            Button { control.completeTag(choice.tag) } label: {
              HStack(spacing: 4) {
                if choice.create { Image(systemName: "plus").font(.caption.weight(.semibold)) }
                Text(choice.tag).font(.subheadline.weight(.medium)).lineLimit(1)
              }
              .foregroundStyle(liveGreen)
              .padding(.horizontal, 12).frame(minHeight: 34)
              .background(liveGreen.opacity(choice.create ? 0.05 : 0.11), in: Capsule())
              .overlay(Capsule().stroke(liveGreen.opacity(choice.create ? 0.35 : 0), style: StrokeStyle(lineWidth: 1, dash: [3, 3])))
              .frame(minHeight: 44).contentShape(Rectangle())
            }.buttonStyle(.plain)
              .accessibilityLabel(choice.create
                ? language.text(.captureUseTag).replacingOccurrences(of: "{path}", with: choice.tag)
                : choice.tag)
              .accessibilityIdentifier("writing-tag-suggestion-" + String(index))
          }
        }.padding(.horizontal, 12).padding(.vertical, 4)
      }
      .scrollClipDisabled()
      .accessibilityElement(children: .contain)
      .accessibilityLabel(language.text(.captureSuggestedTags))
    }
  }

  private static func tagChoices(_ matches: [String], query: String) -> [TagChoice] {
    let existing = matches.map { TagChoice(tag: $0, create: false) }
    guard !query.isEmpty, let path = RecordTags.normalize("#" + query),
      query.unicodeScalars.contains(where: { CharacterSet.alphanumerics.contains($0) }),
      !matches.contains(where: { RecordTags.same($0, path) }) else { return existing }
    return Array(existing.prefix(5)) + [TagChoice(tag: path, create: true)]
  }
}

private struct RecordAttachmentRail<Content: View>: View {
  var height: CGFloat = 60
  @ViewBuilder let content: () -> Content
  @Environment(\.interfaceLanguage) private var language

  var body: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 8, content: content)
        .padding(.horizontal, 20)
    }
    .scrollIndicators(.hidden)
    .frame(height: height)
    .padding(.vertical, 6)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(language.text(.chatAttachments))
  }
}

private struct RecordAttachmentRemove: View {
  let label: String
  let remove: () -> Void

  var body: some View {
    Button(action: remove) {
      Image(systemName: "xmark").font(.caption2.weight(.semibold))
        .frame(width: 22, height: 22).background(.regularMaterial, in: Circle())
        .frame(width: 44, height: 44, alignment: .topTrailing)
        .padding(3)
        .contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityLabel(label)
  }
}

private struct RecordAttachmentTool: View {
  let symbol: String
  let label: String
  let identifier: String
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Image(systemName: symbol).font(.system(size: 17, weight: .medium))
        .frame(width: 44, height: 44).contentShape(Rectangle())
    }.accessibilityLabel(label).accessibilityIdentifier(identifier)
  }
}

private struct RecordAttachmentName: View {
  let filename: String
  let kind: String

  var body: some View {
    Label(filename, systemImage: kind == "video" ? "video" : "doc")
      .font(.footnote).lineLimit(1)
      .padding(.leading, 12).padding(.trailing, 44)
      .frame(width: 174, height: 60, alignment: .leading)
      .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10))
  }
}

struct NoteWritingEntry: View {
  enum Entry: Equatable { case photos, files, recent(UUID), resume(UUID) }
  let store: WorkspaceStore
  let entry: Entry
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  @State private var ready = false
  @State private var choosing = false
  @State private var busy = false
  @State private var failed = false
  @State private var session: UUID?

  private var canContinue: Bool {
    switch entry {
    case .files: return store.recordAttachment == nil
    case .resume: return false
    case .recent(let id):
      guard let photo = store.captureDrafts.first(where: { $0.id == id })?.localMedia else { return false }
      if store.recordAttachment?.recordOriginals.contains(where: { $0.sha256 == photo.sha256 }) == true { return false }
      fallthrough
    case .photos:
      guard let draft = store.recordAttachment else { return true }
      return draft.kind == "image" && draft.recordOriginals.count < QueuedCapture.maximumRecordPhotos
    }
  }

  var body: some View {
    Group {
      if ready {
        LiveCaptureSheet(store: store, startWithAttachment: entry == .files && !store.hasActiveWritingRecording,
          startWithPhotos: entry == .photos && !store.hasActiveWritingRecording, focusOnOpen: false)
      } else if store.hasActiveWritingRecording {
        NavigationStack {
          VStack(spacing: 16) {
            Text(language.text(.iosWritingAudioPending)).multilineTextAlignment(.center)
            Button(language.text(.iosWritingReturnAudio)) { ready = true }
              .buttonStyle(.borderedProminent).tint(liveGreen)
          }.padding(24)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(language.text(.notesClose)) { dismiss() } } }
        }
      } else if choosing || failed {
        NavigationStack {
          VStack(alignment: .leading, spacing: 18) {
            if failed {
              Text(language.text(.iosDraftOpenFailed)).foregroundStyle(.secondary)
            } else {
              Text(language.text(.iosUnfinishedNote)).font(.title3.weight(.semibold))
              Text(store.recordDraft.isEmpty ? (store.recordContext.savedLocationLabel ?? language.text(.iosNoteWithAttachments)) : store.recordDraft)
                .lineLimit(3).foregroundStyle(.secondary)
              if canContinue {
                Button(language.text(.iosAddToDraft)) { Task { await open(continuing: true) } }
                  .accessibilityIdentifier("writing-continue")
              }
              Button(language.text(.iosStartNewNote)) { Task { await open(continuing: false) } }
                .accessibilityIdentifier("writing-new")
              Text(language.text(.iosOtherNoteStays)).font(.footnote).foregroundStyle(.secondary)
            }
          }.padding(24).buttonStyle(.bordered).controlSize(.large)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(language.text(.notesClose)) { dismiss() } } }
        }.disabled(busy)
      } else { ProgressView() }
    }
    .interactiveDismissDisabled(busy)
    .task {
      guard session == nil else { return }
      session = store.writingSessionID
      if store.hasActiveWritingRecording { choosing = true; return }
      if case .resume = entry { await open(continuing: false) }
      else if store.hasWritingDraft { choosing = true }
      else { await open(continuing: false) }
    }
    .onChange(of: store.writingSessionID) { _, _ in dismiss() }
  }

  private func open(continuing: Bool) async {
    guard !busy, let session, session == store.writingSessionID else { return }
    busy = true
    defer { busy = false }
    let opened: Bool
    switch entry {
    case .resume(let id), .recent(let id):
      opened = await store.openWritingDraft(id, appendPhoto: continuing, session: session)
    case .photos, .files:
      if continuing || !store.hasWritingDraft { opened = true }
      else { opened = await store.openWritingDraft(nil, session: session) }
    }
    guard session == store.writingSessionID else { return }
    failed = !opened
    ready = opened
  }
}

struct LiveCaptureSheet: View {
  @Bindable var store: WorkspaceStore
  var startWithAttachment = false
  var startWithPhotos = false
  var focusOnOpen = true
  @Environment(\.verticalSizeClass) private var verticalSize
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.interfaceLanguage) private var language
  @State private var started = false
  @State private var voicePresentation: SystemRecordingPresentation?
  @State private var preparingVoice = false
  @State private var returnToTyping = false
  @State private var removingVoice: ChatMediaDraft?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var choosePhoto = false
  @State private var pickedPhotos: [PhotosPickerItem] = []
  @State private var pickerOwner: WorkspaceIdentity?
  @State private var writingSession: UUID?
  @State private var importTask: Task<Void, Never>?
  @State private var importSession = CaptureImportSession()
  @State private var importing = false
  @State private var removingAttachment = false
  @Environment(\.dismiss) private var dismiss
  @State private var saving = false
  @State private var chooseFile = false
  @State private var localError: String?
  @State private var focused = false
  @State private var editorControl = WritingEditorControl(draftByteLimit: OriginalText.maximumDraftBytes)
  @State private var tagCatalog: [String] = []
  @State private var location = CaptureLocation()
  @State private var choosingPlace = false
  @Environment(\.scenePhase) private var scenePhase
  private var stagedAttachment: QueuedCapture? { store.recordAttachment }
  private var voicePending: Bool {
    guard let target = store.writingRecordingTarget else { return false }
    return SystemRecordingCoordinator.shared.writingTarget == target
  }
  private var canOpenVoice: Bool {
    let recorder = SystemRecordingCoordinator.shared
    return !recorder.savingDraft && (voicePending || (!recorder.isActive && recorder.result?.isSaved != false))
  }
  private var originals: [ChatMediaDraft] { stagedAttachment?.recordOriginals ?? [] }
  private var remainingPhotos: Int { max(0, QueuedCapture.maximumRecordPhotos - originals.count) }
  private var canChoosePhotos: Bool { remainingPhotos > 0 && (stagedAttachment == nil || stagedAttachment?.kind == "image") }
  private var writingIsCurrent: Bool { pickerOwner != nil && pickerOwner == store.identity && writingSession == store.writingSessionID }
  var body: some View {
    NavigationStack {
      RecordWritingSurface { height in
        writingContent(height: height)
      } toolbar: {
        writingToolbar
      }
      .navigationTitle(language.text(.iosNewRecord)).navigationBarTitleDisplayMode(.inline).toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button(language.text(.notesClose), systemImage: "xmark") {
            cancelImport(); location.cancel()
            guard writingIsCurrent else { dismiss(); return }
            guard finishWritingInput() else { return }
            Task {
              guard writingIsCurrent else { return }
              let saved = await store.saveWritingDraft()
              guard writingIsCurrent else { return }
              if saved { dismiss() } else { localError = store.error }
            }
          }.labelStyle(.iconOnly).frame(width: 44, height: 44).contentShape(Rectangle())
            .disabled(saving || removingAttachment || preparingVoice)
        }
        ToolbarItem(placement: .topBarTrailing) {
          if stagedAttachment == nil {
            Button(action: recordForWriting) {
              Image(systemName: voicePending ? "waveform" : "mic")
                .foregroundStyle(voicePending ? recordingRed : liveGreen)
                .contentTransition(reduceMotion ? .identity : .symbolEffect(.replace))
                .frame(width: 44, height: 44)
            }.buttonStyle(TormiePressStyle())
              .accessibilityLabel(language.text(voicePending ? .iosWritingReturnAudio : .iosWritingRecord))
              .accessibilityIdentifier("record-attach-voice")
              .disabled(!canOpenVoice || preparingVoice || importing || saving || removingAttachment || location.requesting)
          }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button {
            guard writingIsCurrent, finishWritingInput() else { return }
            localError = nil
            saving = true
            Task {
              defer { saving = false }
              guard writingIsCurrent else { return }
              let saved: Bool
              let attachment = stagedAttachment
              if let capture = attachment {
                saved = await store.resendCapture(capture, text: store.recordDraft, context: store.recordContext, clearsWritingDraft: true)
              } else { saved = await store.saveRecord() }
              guard writingIsCurrent else { return }
              if saved {
                if let capture = attachment, capture.recordedWhileWriting == true {
                  store.reviewedRecordingID = capture.recordID
                }
                dismiss()
              } else {
                localError = store.error
              }
            }
          } label: {
            // The dark appearance lightens the accent, so its label inverts with the background.
            if saving { ProgressView().tint(Color(.systemBackground)) } else { Text(language.text(.iosSave)).inverseFilledLabel() }
          }.disabled(editorControl.rejectedGrowth || store.recordDraft.utf8.count > OriginalText.maximumBytes ||
            saving || preparingVoice || voicePending || importing || removingAttachment || location.requesting || (stagedAttachment == nil && OriginalText.validate(store.recordDraft) == nil))
            .buttonStyle(.borderedProminent).tint(liveGreen)
            .accessibilityIdentifier("record-save")
        }
      }.task {
        guard !started else { return }
        started = true
        pickerOwner = store.identity
        writingSession = store.writingSessionID
        tagCatalog = store.writingTagCatalog
        store.beginWriting()
        if startWithPhotos {
          focused = !canChoosePhotos
          choosePhoto = canChoosePhotos
        } else if startWithAttachment && stagedAttachment == nil {
          focused = false
          chooseFile = true
        } else {
          focused = focusOnOpen
        }
      }
        .photosPicker(isPresented: $choosePhoto, selection: $pickedPhotos, maxSelectionCount: max(1, remainingPhotos),
          selectionBehavior: .ordered, matching: stagedAttachment == nil ? .any(of: [.images, .videos]) : .images,
          preferredItemEncoding: .current)
        .onChange(of: pickedPhotos) { _, items in importPhotos(items) }
        .fileImporter(
          isPresented: $chooseFile, allowedContentTypes: [.data], allowsMultipleSelection: false
        ) { result in
          if case .success(let urls) = result, let url = urls.first, writingIsCurrent {
            importTask = Task { await attach(url) }
          }
        }
        .onChange(of: store.connectionOwnerEpoch) { _, _ in cancelImport(); location.cancel(); dismiss() }
        .onChange(of: store.records.count) { _, _ in tagCatalog = store.writingTagCatalog }
        .onChange(of: scenePhase) { _, next in if next == .background { location.cancel() } }
        .interactiveDismissDisabled(saving || removingAttachment)
        .onChange(of: store.recordDraft) { _, value in
          if localError == "A record can have at most 200 tags." { localError = nil }
          if writingIsCurrent, let draft = stagedAttachment { store.updateUnsentCapture(draft.id, text: value, context: store.recordContext) }
        }
        .sheet(isPresented: $choosingPlace) {
          CapturePlaceSheet(store: store, choose: { selected, text, city in
            guard writingIsCurrent else { return }
            location.cancel()
            store.recordContext.replacePlace(selected, text: text, city: city)
          }, locate: {
            guard writingIsCurrent else { return }
            location.request { place in
              guard writingIsCurrent else { return }
              store.recordContext.replacePlace(city: place)
            }
          })
        }
        .onChange(of: store.recordContext) { _, _ in
          if writingIsCurrent, let draft = stagedAttachment { store.updateUnsentCapture(draft.id, text: store.recordDraft, context: store.recordContext) }
        }
        .onDisappear {
          cancelImport(); location.cancel()
          guard writingIsCurrent else { return }
          Task { if writingIsCurrent { await store.saveWritingDraft() } }
          if let draft = stagedAttachment { store.updateUnsentCapture(draft.id, text: store.recordDraft, immediate: true, context: store.recordContext) }
        }
    }.presentationBackground(Color(.systemBackground))
      .fullScreenCover(item: $voicePresentation, onDismiss: {
        if writingIsCurrent && returnToTyping { focused = true }
      }) { presentation in
        SystemRecordingView(requestedID: presentation.requestedID, startImmediately: presentation.startsRecording,
          destination: .writing, delivery: presentation.delivery, store: store)
      }
      .confirmationDialog(language.text(.iosRemoveWritingRecording), isPresented: Binding(
        get: { removingVoice != nil }, set: { if !$0 { removingVoice = nil } }),
        titleVisibility: .visible, presenting: removingVoice) { media in
        Button(language.text(.iosRemoveAttachment), role: .destructive) { removeOriginal(media) }
        Button(language.text(.iosKeepRecording), role: .cancel) {}
      }
  }

  private func recordForWriting() {
    guard writingIsCurrent, let target = store.writingRecordingTarget, canOpenVoice, !preparingVoice else { return }
    returnToTyping = focused
    focused = false
    localError = nil
    preparingVoice = true
    Task {
      defer { preparingVoice = false }
      guard await store.saveWritingDraft() else { if writingIsCurrent { localError = store.error }; return }
      guard writingIsCurrent, store.writingRecordingTarget == target, canOpenVoice else { return }
      let delivery = SystemRecordingDelivery(writingTarget: target) { [weak store] draft, url, duration, speech, transcribe in
        guard let store, target.owner.origin == draft.account.origin, target.owner.userID == draft.account.userID else { return false }
        let recording = WritingRecording(target: target, id: draft.id,
          createdAt: ISO8601DateFormatter().string(from: draft.createdAt), timezone: draft.timezone,
          duration: duration, transcript: speech, transcribe: transcribe, recordingBytes: draft.finishedBytes)
        return await store.stageWritingRecording(url, recording: recording)
      }
      let recorder = SystemRecordingCoordinator.shared
      let resumeID = voicePending ? recorder.state.id ?? recorder.result?.id : nil
      voicePresentation = .init(requestedID: resumeID, startsRecording: !voicePending,
        destination: .writing, delivery: delivery)
    }
  }

  @ViewBuilder private var placeRow: some View {
    if location.requesting || store.recordContext.savedLocationLabel != nil {
      HStack(spacing: 0) {
        if location.requesting {
          ProgressView(language.text(.iosFindingLocation)).controlSize(.small).font(.footnote)
        } else if let label = store.recordContext.savedLocationLabel {
          Button { choosingPlace = true } label: { RecordPlaceLabel(label: label) }
            .accessibilityIdentifier("record-draft-place")
        }
        Button {
          if location.requesting { location.cancel() }
          else { location.cancel(); store.recordContext.replacePlace() }
        } label: {
          Image(systemName: "xmark").font(.caption.weight(.semibold))
            .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(saving)
        .accessibilityLabel(language.text(location.requesting ? .iosCancelLocationLookup : .desktopRemoveLocation))
        .accessibilityIdentifier("record-clear-location")
      }
      .foregroundStyle(.secondary).padding(.leading, 10)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
  private func writingContent(height: CGFloat) -> some View {
    MarkdownEditor(text: $store.recordDraft, focused: $focused, control: editorControl, tagTint: liveVoiceTint,
      tagCatalog: tagCatalog)
      .padding(.horizontal, 4)
      .overlay(alignment: .topLeading) {
        if store.recordDraft.isEmpty {
          Text(language.text(.iosWhatKeep)).font(.body).foregroundStyle(.tertiary)
            .padding(.horizontal, 9).padding(.top, 8)
            .allowsHitTesting(false).accessibilityHidden(true)
        }
      }
      .frame(height: max(88, height - 16))
      .padding(.horizontal, 20).padding(.vertical, 8)
      .disabled(saving)
  }

  private var previewHeight: CGFloat {
    guard stagedAttachment?.kind == "image" else { return 60 }
    if verticalSize == .compact || typeSize.isAccessibilitySize { return 60 }
    if focused || originals.count > 1 { return 76 }
    return 168
  }

  private func finishWritingInput() -> Bool {
    guard let final = editorControl.finishInput(fallback: store.recordDraft) else {
      localError = language.text(.iosChangesNotSaved)
      return false
    }
    if !store.recordDraft.utf8.elementsEqual(final.utf8) { store.recordDraft = final }
    return true
  }

  @ViewBuilder private var writingToolbar: some View {
    NoteSizeNotice(text: store.recordDraft, control: editorControl).padding(.horizontal, 20)
    if let audio = originals.first, audio.kind == "audio" {
      HStack(spacing: 6) {
        LocalVoicePlayer(store: store, media: audio).id(audio.id)
          .accessibilityIdentifier("writing-voice-player")
        RecordAttachmentRemove(label: language.text(.iosRemoveAttachment)) {
          if stagedAttachment?.recordedWhileWriting == true { removingVoice = audio }
          else { removeOriginal(audio) }
        }.disabled(saving || importing || removingAttachment)
          .accessibilityIdentifier("writing-voice-remove")
      }.padding(.horizontal, 20).padding(.vertical, 8)
        .transition(reduceMotion ? .identity : .opacity.combined(with: .move(edge: .bottom)))
    } else if voicePending {
      Button(action: recordForWriting) {
        Label(language.text(.iosWritingAudioPending), systemImage: "waveform")
          .font(.footnote).foregroundStyle(liveGreen).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      }.padding(.horizontal, 20).disabled(!canOpenVoice || preparingVoice)
        .accessibilityIdentifier("writing-voice-review")
    } else if !originals.isEmpty {
      RecordAttachmentRail(height: previewHeight) {
        ForEach(Array(originals.enumerated()), id: \.element.id) { index, media in
          attachmentPreview(media, index: index)
        }
      }.accessibilityIdentifier("record-attached-photos")
    }
    if let error = localError {
      Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("record-attachment-error")
        .padding(.horizontal, 20).padding(.top, 6)
    }
    if importing { ProgressView(language.text(.iosPreparingAttachments)).font(.footnote).padding(.horizontal, 20).padding(.top, 6) }
    placeRow.padding(.horizontal, 20)
    RecordWritingToolbar(control: editorControl, tagCatalog: tagCatalog) {
      RecordAttachmentTool(symbol: "photo", label: language.text(.iosInsertImage), identifier: "record-insert-image") {
        focused = false; choosePhoto = true
      }.disabled(!canChoosePhotos || voicePending || preparingVoice)
        .accessibilityHint(language.text(remainingPhotos == 0 ? .iosPhotoLimitReached : .iosSelectPhotos))
      RecordAttachmentTool(symbol: "paperclip", label: language.text(.iosInsertFile), identifier: "record-attach") {
        focused = false; chooseFile = true
      }.disabled(stagedAttachment != nil || voicePending || preparingVoice)
      Button {
        choosingPlace = true
      } label: {
        Image(systemName: "location").font(.system(size: 17, weight: .medium))
          .frame(width: 44, height: 44).contentShape(Rectangle())
      }.disabled(location.requesting).accessibilityLabel(language.text(.desktopAddLocation))
        .accessibilityIdentifier("record-insert-location")
    }.disabled(saving || importing || removingAttachment)
    if let error = location.error {
      Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("record-location-error")
        .padding(.horizontal, 20).padding(.bottom, 8)
    }
  }

  private func attachmentPreview(_ media: ChatMediaDraft, index: Int) -> some View {
    Group {
      if media.kind == "image" {
        ChatLocalImage(store: store, media: media, height: previewHeight,
          opensViewer: !importing && !saving && !removingAttachment,
          noteWidthLimit: originals.count == 1 && !focused ? 300 : 152)
          .contextMenu {
            if index > 0 { Button(language.text(.iosMoveEarlier), systemImage: "arrow.left") { movePhoto(media.id, by: -1) } }
            if index + 1 < originals.count { Button(language.text(.iosMoveLater), systemImage: "arrow.right") { movePhoto(media.id, by: 1) } }
          }
          .accessibilityIdentifier(index == 0 ? "record-attached-photo" : "record-attached-photo-\(index + 1)")
      } else {
        RecordAttachmentName(filename: media.filename, kind: media.kind)
      }
    }.overlay(alignment: .topTrailing) {
      RecordAttachmentRemove(label: media.kind == "image" ? language.text(.iosRemovePhotoNumber).replacingOccurrences(of: "{number}", with: String(index + 1)) : language.text(.iosRemoveAttachment)) {
        removeOriginal(media)
      }.disabled(saving || importing || removingAttachment)
    }
  }

  private func removeOriginal(_ media: ChatMediaDraft) {
    guard let owner = pickerOwner, let session = writingSession, writingIsCurrent else { return }
    removingAttachment = true; localError = nil
    Task {
      if !(await store.removeWritingAttachment(media.id, owner: owner, session: session)), writingIsCurrent {
        localError = store.error ?? language.text(.iosAttachmentRemoveFailed)
      }
      removingAttachment = false
    }
  }

  private func movePhoto(_ id: UUID, by offset: Int) {
    guard let session = writingSession, writingIsCurrent, !importing, !saving, !removingAttachment else { return }
    removingAttachment = true
    localError = nil
    Task {
      defer { removingAttachment = false }
      if !(await store.moveWritingPhoto(id, by: offset, session: session)), writingIsCurrent {
        localError = language.text(.iosPhotoOrderFailed)
      }
    }
  }

  private func cancelImport() { importSession.cancel(); importTask?.cancel(); importing = false }
  private func importPhotos(_ items: [PhotosPickerItem]) {
    guard !items.isEmpty, writingIsCurrent else { return }
    pickedPhotos = []
    importTask?.cancel()
    let attempt = importSession.begin()
    let resumeTyping = focusOnOpen || !store.recordDraft.isEmpty
    importing = true; localError = nil; focused = false
    importTask = Task {
      defer { if importSession.accepts(attempt) { importing = false; focused = resumeTyping } }
      var failures = 0
      var singleFailure: String?
      for item in items {
        guard !Task.isCancelled, importSession.accepts(attempt), writingIsCurrent else { return }
        // A record can include a group of photos or a single video. Import
        // photos in their selected order and explicitly report skipped videos.
        if items.count > 1, !item.supportedContentTypes.contains(where: { $0.conforms(to: .image) }) {
          failures += 1; singleFailure = language.text(.iosAttachVideoAlone)
          continue
        }
        do {
          guard let imported = try await item.loadTransferable(type: ImportedCaptureMedia.self) else { throw ChatMediaError.unsupported }
          defer { try? FileManager.default.removeItem(at: imported.url.deletingLastPathComponent()) }
          guard !Task.isCancelled, importSession.accepts(attempt), writingIsCurrent else { return }
          if !(await stageAttachment(imported.url, input: .photoPicker)) { failures += 1; singleFailure = store.error.map(language.workspaceMessageText) }
        } catch {
          failures += 1; singleFailure = language.text(.iosOriginalOpenFailed)
        }
      }
      guard !Task.isCancelled, importSession.accepts(attempt), writingIsCurrent, failures > 0 else { return }
      if items.count == 1 { localError = singleFailure ?? language.text(.iosOriginalAttachFailed) }
      else {
        let summary = failures == 1 ? language.text(.iosAttachFailedOne) : language.text(.iosAttachFailedMany).replacingOccurrences(of: "{count}", with: String(failures))
        localError = [summary, singleFailure].compactMap { $0 }.joined(separator: " ")
      }
    }
  }
  private func attach(_ url: URL) async {
    guard !Task.isCancelled, writingIsCurrent else { return }
    let attempt = importSession.begin()
    let resumeTyping = focusOnOpen || !store.recordDraft.isEmpty
    importing = true; localError = nil; focused = false
    defer { if importSession.accepts(attempt) { importing = false; focused = resumeTyping } }
    if !(await stageAttachment(url, input: .files)), !Task.isCancelled, importSession.accepts(attempt), writingIsCurrent {
      localError = store.error ?? language.text(.iosOriginalAttachFailed)
    }
  }
  private func stageAttachment(_ url: URL, input: AttachmentInput) async -> Bool {
    guard !Task.isCancelled, writingIsCurrent, let owner = pickerOwner, let session = writingSession else { return false }
    let mime = (try? url.resourceValues(forKeys: [.contentTypeKey]).contentType?.preferredMIMEType) ?? "application/octet-stream"
    guard let draft = await store.stageRecordAttachment(url, mime: mime, owner: owner, writingSession: session, input: input),
      !Task.isCancelled, writingIsCurrent else { return false }
    if let imported = WritingFile.read(url), !imported.isEmpty,
      store.recordDraft.utf8.count + imported.utf8.count + (store.recordDraft.isEmpty ? 0 : 2) <= 256_000 {
      store.recordDraft += store.recordDraft.isEmpty ? imported : "\n\n" + imported
      store.updateUnsentCapture(draft.id, text: store.recordDraft, context: store.recordContext)
    }
    return true
  }
}
struct LiveVoiceSheet: View {
  @Bindable var store: WorkspaceStore
  @State private var capture: VoiceCapture
  private let compactReview: Bool
  @State private var freshRecordingID: UUID?
  @State private var recordingTask: Task<Void, Never>?
  @State private var showAllRecordings = false
  @State private var finishedInSheet = false
  @State private var confirmDiscard = false
  @State private var recordingViewport: CGFloat = 560
  @State private var saving = false
  @State private var error: String?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.interfaceLanguage) private var language
  private var showingReview: Bool { (compactReview || finishedInSheet) && !showAllRecordings }

  init(store: WorkspaceStore, capture: VoiceCapture? = nil, compactReview: Bool = false) {
    let capture = capture ?? VoiceCapture()
    self.store = store
    self.compactReview = compactReview
    _capture = State(initialValue: capture)
    _freshRecordingID = State(initialValue: compactReview ? capture.selectedID : nil)
  }
  var body: some View {
    NavigationStack {
      if showingReview, let url = capture.savedURL, let draft = capture.selected, draft.pendingCapture == nil {
        RecordingDraftReview(url: url, duration: capture.duration, transcript: draft.reviewedTranscript,
          preview: draft.transcript, destination: .notes, saving: saving, failure: error ?? capture.error,
          savedEdit: draft.manuallyEdited == true, saveID: "voice-review-save", discardID: "voice-review-discard",
          keep: { try capture.keepReviewedTranscript($0, draft: draft) },
          complete: { await saveOriginal(draft.id) }, minimize: { dismiss() },
          discard: { confirmDiscard = true }).id(draft.id)
      } else {
        recorder
      }
    }.task(id: store.voiceCaptionContextKey) { capture.bind(identity: store.identity, client: store.client, liveCaptionsAvailable: store.canUseLiveCaptions) }
      .task(id: capture.recording ? nil : capture.selectedID) {
        if let draft = capture.selected { await capture.readDuration(of: draft) }
      }
      .onAppear { capture.language = language }
      .onChange(of: language) { _, next in capture.language = next }
      .onDisappear { recordingTask?.cancel(); capture.stop(); capture.restoreSelection() }
      .interactiveDismissDisabled(saving)
      .alert(language.text(.iosRecConfirm), isPresented: $confirmDiscard) {
        Button(language.text(.iosRecDiscard), role: .destructive) {
          guard let draft = capture.selected else { return }
          do { try capture.discardDraft(draft); dismiss() }
          catch { self.error = language.text(.iosRecordingDiscardFailed) }
        }
        Button(language.text(.iosKeepRecording), role: .cancel) {}
      } message: {
        Text(language.text(.iosRecRemove))
      }
      .presentationDetents(typeSize.isAccessibilitySize || showingReview ? [.large] : [.medium, .large])
      .presentationDragIndicator(.visible)
      .presentationBackground(notesCanvas)
  }

  private var recorder: some View {
      ScrollView {
        if showingReview {
          completedRecording
        } else {
        VStack(alignment: .leading, spacing: 24) {
          if capture.recording || capture.starting {
            VoiceRecordingModule(capture: capture, store: store, cancelArmed: false, holding: false,
              locked: true, maximumHeight: max(140, recordingViewport - 48),
              finish: finishRecording, cancel: { recordingTask?.cancel(); capture.cancel(); dismiss() },
              allowAuthorizedOfflineTranscription: true)
          } else {
            TormieCompanion(state: .idle, size: 44, animated: false)
              .frame(maxWidth: .infinity).padding(.top, 24)
            Text(language.text(.iosVoiceRecordTitle)).font(.title2.weight(.medium))
            Text(language.text(.iosOriginalStaysHere)).font(.body).foregroundStyle(.secondary)
            Button {
              recordingTask?.cancel(); recordingTask = Task { await capture.start() }
            } label: {
              Label(language.text(.watchStart), systemImage: "mic.fill").frame(maxWidth: .infinity, minHeight: 52)
            }.buttonStyle(.borderedProminent).disabled(saving)
            LiveCaptionPreview(capture: capture)
            VoiceTranscriptionChoice(store: store, allowAuthorizedOffline: true)
          }
          if !capture.recording, !capture.drafts.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
              Text(language.text(.iosRecordingsOnDevice)).font(.headline)
              ForEach(capture.drafts) { draft in
                Button {
                  error = nil
                  capture.select(draft.id)
                } label: {
                  LocalRecordingLabel(draft: draft, source: capture.source, selected: capture.selectedID == draft.id)
                }.buttonStyle(.plain).disabled(saving)
                  .accessibilityIdentifier("recording-choice-" + draft.id.uuidString)
              }
            }
          }
          if let url = capture.savedURL, let draft = capture.selected, !capture.recording {
            ShareLink(item: url) {
              Label(language.text(.iosShareOriginalRecording), systemImage: "square.and.arrow.up").frame(
                minHeight: 44)
            }
            if draft.pendingCapture != nil {
              Text(language.text(.iosSaveWaiting)).font(
                .footnote
              ).foregroundStyle(.secondary)
            }
            if store.canTranscribeVoice, draft.pendingCapture == nil {
              Button {
                Task { await transcribe(draft, url: url) }
              } label: {
                Label(language.text(.iosSaveAudioTranscribe), systemImage: "text.bubble").frame(
                  maxWidth: .infinity, minHeight: 48)
              }.buttonStyle(.borderedProminent).disabled(saving)
            } else if !store.canTranscribeVoice {
              Text(language.text(.iosTranscriptionUnavailable))
                .font(.footnote).foregroundStyle(.secondary)
            }
            Button(language.text(.iosRecCheck)) { showAllRecordings = false; finishedInSheet = true }
              .buttonStyle(.borderedProminent).disabled(saving).frame(minHeight: 44)
            Text(
              language.text(.iosRecordingStays)
            ).font(.caption).foregroundStyle(.secondary)
          }
          if saving {
            WorkspaceStateView(kind: .loading, title: language.text(.iosSavingRecording), compact: true)
          }
          if let error = error ?? capture.error {
            WorkspaceStateView(
              kind: .error, title: language.text(.iosRecordingAttention), message: language.workspaceMessageText(error), compact: true)
          }
        }.padding(24)
        }
      }.onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { recordingViewport = $0 }
        .navigationTitle(language.text(showingReview ? .iosRecordingReady : .notesTypeAudio)).navigationBarTitleDisplayMode(.inline).toolbar {
        if showingReview {
          ToolbarItem(placement: .topBarLeading) {
            Menu {
              Button(language.text(.iosRecordingsOnDevice), systemImage: "tray", action: openSavedRecordings)
              if let url = capture.savedURL {
                ShareLink(item: url) { Label(language.text(.iosRecShare), systemImage: "square.and.arrow.up") }
              }
            } label: {
              Image(systemName: "ellipsis").frame(width: 44, height: 44)
            }.disabled(saving).accessibilityLabel(language.text(.captureRecordingOptions))
          }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button(language.text(.notesClose)) {
            recordingTask?.cancel(); capture.stop()
            dismiss()
          }.disabled(saving)
        }
      }
  }
  private func finishRecording() {
    recordingTask?.cancel()
    recordingTask = Task {
      guard capture.recording, let id = capture.selectedID else { return }
      saving = true
      await capture.finish()
      saving = false
      if capture.selectedID == id, capture.savedURL != nil {
        freshRecordingID = id
        showAllRecordings = false
        finishedInSheet = true
      }
    }
  }
  private func openSavedRecordings() {
    freshRecordingID = nil
    showAllRecordings = true
  }
  private var completedRecording: some View {
    VStack(alignment: .leading, spacing: 16) {
      if let url = capture.savedURL, let draft = capture.selected {
        ChatAudioPlayer(localURL: url, title: language.text(.iosOriginalRecording),
          durationHint: capture.duration > 0 ? capture.duration : nil, showLocalWaveform: true)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 8).padding(.vertical, 6)
          .background(liveSurface, in: RoundedRectangle(cornerRadius: 16))
        Button {
          Task { await saveOriginal(draft.id) }
        } label: {
          HStack(spacing: 8) {
            if saving { ProgressView().tint(Color(.systemBackground)) }
            Text(language.text(saving ? .notesSaving : .iosRetrySave))
              .inverseFilledLabel()
          }.font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 50)
        }.buttonStyle(.borderedProminent).tint(liveGreen).disabled(saving)
          .accessibilityIdentifier("voice-review-save")
      } else {
        WorkspaceStateView(kind: .error, title: language.text(.iosRecordingOpenFailed),
          message: language.text(.iosCheckSavedRecordings), compact: true,
          actionTitle: language.text(.iosRecordings), action: openSavedRecordings)
      }
      if let error = error ?? capture.error {
        Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.red)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("voice-review-error")
      }
    }.padding(.horizontal, 20).padding(.top, 16).padding(.bottom, 24)
  }
  private func queueCompleted(transcribe: Bool? = nil) async {
    guard let draft = capture.selected, let url = capture.savedURL, !saving else { return }
    saving = true
    defer { saving = false }
    guard await capture.readDuration(of: draft), !Task.isCancelled, store.identity == draft.identity else { return }
    if await store.queueMediaCapture(url, owner: draft.identity, mime: "audio/mp4", id: draft.id, createdAt: draft.createdAt,
      timezone: draft.timezone, text: draft.reviewedTranscript ?? "",
      transcriptProvider: draft.reviewedTranscript.map { _ in draft.manuallyEdited == true ? "user-edited" : draft.streamFinal == true ? "doubao" : FinishedVoiceRecording.transcriptProvider },
      recordingID: draft.id, recordingBytes: draft.handoffBytes,
      transcribe: draft.reviewedTranscript == nil ? transcribe : false, duration: capture.duration,
      recoveredCapture: draft.pendingCapture) {
      if freshRecordingID == draft.id, store.identity == draft.identity {
        store.reviewedRecordingID = draft.id.uuidString.lowercased()
      }
      dismiss()
    } else { error = language.text(.iosOriginalStillHere) }
  }
  private func transcribe(_ draft: AudioDraft, url _: URL) async {
    guard capture.selected?.id == draft.id else { return }
    // A legacy pending save already owns its transcript and request identity.
    // Reopening it never grants permission to invoke ASR again.
    await queueCompleted(transcribe: draft.pendingCapture == nil)
  }
  private func saveOriginal(_ id: UUID) async {
    guard let draft = capture.selected, draft.id == id else { return }
    let transcribe = draft.allowsAutomaticTranscription(freshRecordingID: freshRecordingID)
      && store.shouldTranscribeNewVoice
    await queueCompleted(transcribe: transcribe)
  }

}
/// Owned by the presenting sheet. Previewing a photo also makes an editor
/// disappear, but only dismissing the sheet ends its checkpoint session.
@MainActor final class RecordEditorRegistration {
  private var release: (() -> Void)?
  func register(_ store: WorkspaceStore, slot: RecordEditDraft.Slot, editor: UUID, session: UUID) {
    close()
    release = { [weak store] in store?.closeEditorSession(in: slot, editor: editor, sessionID: session) }
  }
  func close() { release?(); release = nil }
}

private struct RecordWordHistory: View {
  let store: WorkspaceStore
  let current: ServiceRecord
  let versions: [RecordVersion]
  let owner: WorkspaceIdentity?
  let epoch: UUID?
  let editing: Bool
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.timeZone) private var timeZone
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var expanded: Int?
  @State private var review: WordRestoration?
  @State private var confirmed: Int?

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(language.text(.iosPreviousVersions)).font(.headline).accessibilityAddTraits(.isHeader)
      if let confirmed, current.version == confirmed {
        Label(language.text(.iosSavedAsVersion).replacingOccurrences(of: "{version}", with: String(confirmed)),
          systemImage: "checkmark.circle").font(.footnote).foregroundStyle(liveGreen)
          .accessibilityIdentifier("record-history-restored")
      }
      ForEach(versions.reversed()) { snapshot in
        row(snapshot)
        if snapshot.id != versions.first?.id { Divider() }
      }
    }
    .sheet(item: $review) { plan in
      if let owner, let epoch, epoch == store.connectionOwnerEpoch, owner == store.identity {
        WordRestoreReview(store: store, plan: plan, owner: owner, epoch: epoch) {
          confirmed = plan.basis.version + 1
          expanded = nil
          review = nil
        }.presentationDragIndicator(.visible)
      }
    }
    .onChange(of: store.connectionOwnerEpoch) { review = nil }
  }

  @ViewBuilder private func row(_ snapshot: RecordVersion) -> some View {
    let open = expanded == snapshot.version
    let derived = snapshot.meta?.bodyIsDerived(kind: snapshot.kind ?? current.kind, text: snapshot.text) == true
    let speech = derived ? snapshot.text : snapshot.meta?.transcript?.text
    let summary = snapshot.text.isEmpty ? speech ?? language.text(.iosNoWrittenText) : snapshot.text
    let label = language.text(.iosVersionNumber).replacingOccurrences(of: "{version}", with: String(snapshot.version))
    VStack(alignment: .leading, spacing: 4) {
      Button {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) {
          expanded = open ? nil : snapshot.version
        }
      } label: {
        HStack(alignment: .center, spacing: 12) {
          VStack(alignment: .leading, spacing: 4) {
            let layout = typeSize.isAccessibilitySize
              ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
              : AnyLayout(HStackLayout(spacing: 10))
            layout {
              Text(label).font(.subheadline.weight(.medium))
              if let stamp = snapshot.updatedAt, let date = RecordTimestamp.date(stamp) {
                Text(dateLabel(date)).font(.caption).foregroundStyle(.secondary)
              }
            }
            if !open {
              Text(verbatim: summary).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            }
          }.frame(maxWidth: .infinity, alignment: .leading)
          Image(systemName: "chevron.down").font(.footnote.weight(.medium))
            .foregroundStyle(.secondary).rotationEffect(.degrees(open ? -180 : 0)).accessibilityHidden(true)
        }
        .multilineTextAlignment(.leading).padding(.vertical, 6)
        .frame(minHeight: 44).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("record-history-" + String(snapshot.version))
      .accessibilityAddTraits(open ? .isSelected : [])
      if open {
        VStack(alignment: .leading, spacing: 8) {
          if !derived {
            Text(verbatim: snapshot.text.isEmpty ? language.text(.iosNoWrittenText) : snapshot.text)
              .font(.body).textSelection(.enabled)
            action(.text, source: snapshot)
          }
          if let speech {
            Text(language.text(snapshot.meta?.transcript?.edited == true ? .iosCorrectedFromAudio : .iosFromAudio))
              .font(.caption).foregroundStyle(.secondary)
            Text(verbatim: speech).font(.body).textSelection(.enabled)
            action(.transcript, source: snapshot)
          }
        }.fixedSize(horizontal: false, vertical: true)
          .transition(reduceMotion ? .identity : .opacity)
      }
    }
  }

  private func dateLabel(_ date: Date) -> String {
    var format = Date.FormatStyle(date: .abbreviated, time: .shortened, locale: Locale(identifier: language.rawValue))
    format.timeZone = timeZone
    return date.formatted(format)
  }

  @ViewBuilder private func action(_ layer: WordRestoration.Layer, source: RecordVersion) -> some View {
    if store.supportsWordRestoration, owner != nil, epoch != nil,
      let plan = WordRestoration(layer, current: current, source: source) {
      Button { review = plan } label: {
        Label(language.text(layer == .text ? .iosReviewEarlierText : .iosReviewEarlierSpeech),
          systemImage: "rectangle.on.rectangle")
          .font(.subheadline.weight(.medium)).multilineTextAlignment(.leading)
          .frame(minHeight: 44).contentShape(Rectangle())
      }.buttonStyle(.plain).foregroundStyle(liveGreen)
        .disabled(editing).opacity(editing ? 0.5 : 1)
        .accessibilityIdentifier("record-history-compare-" + layer.rawValue)
    }
  }
}

private struct WordRestoreReview: View {
  let store: WorkspaceStore
  let plan: WordRestoration
  let owner: WorkspaceIdentity
  let epoch: UUID
  let onSaved: () -> Void
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var saving = false
  @State private var result: WorkspaceStore.WordRestoreResult?
  @AccessibilityFocusState private var focusNotice: Bool
  private var speech: Bool { plan.layer == .transcript }
  private var message: String? {
    switch result {
    case .reviewLatest: return language.text(.iosHistoryCheckLatest)
    case .localWork: return language.text(.iosHistoryResolveLocal)
    case .unconfirmed: return language.text(.iosHistoryCheckReceipt)
    case .unavailable: return language.text(.iosHistoryUnavailable)
    default: return store.networkPathOffline ? language.text(.iosHistoryOnlineNeeded) : nil
    }
  }
  private var requiresDismissal: Bool {
    result == .localWork || result == .reviewLatest || result == .unavailable
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          Text(language.text(speech ? .iosRestoringSpeechHint : .iosRestoringTextHint))
            .font(.subheadline).foregroundStyle(.secondary)
          section(.iosReviewCurrentWords, version: plan.basis.version, words: plan.current, earlier: false)
          Divider()
          section(.iosReviewEarlierWords, version: plan.fromVersion, words: plan.previous, earlier: true)
          if let message {
            Text(message).font(.callout).foregroundStyle(.secondary)
              .accessibilityIdentifier("word-restore-status").accessibilityFocused($focusNotice)
              .transition(reduceMotion ? .identity : .opacity)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
      }
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if !requiresDismissal {
          Button(action: submit) {
            HStack(spacing: 10) {
              if saving { ProgressView().controlSize(.small).accessibilityHidden(true) }
              Text(language.text(saving ? .iosSavingVersion : result == .unconfirmed ? .iosRetrySave :
                (speech ? .iosUseEarlierSpeech : .iosUseEarlierText)))
                .font(.body.weight(.medium)).fixedSize(horizontal: false, vertical: true)
            }.frame(maxWidth: .infinity, minHeight: 44)
          }.buttonStyle(.borderedProminent).tint(liveGreen)
            .disabled(saving || store.networkPathOffline)
            .accessibilityIdentifier("word-restore-confirm")
            .padding(.horizontal, 20).padding(.vertical, 10)
            .background(.regularMaterial)
        }
      }
      .navigationTitle(language.text(speech ? .iosReviewEarlierSpeech : .iosReviewEarlierText))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(language.text(requiresDismissal || result == .unconfirmed ? .iosDone : .iosCancel)) { dismiss() }
            .disabled(saving)
        }
      }
      .interactiveDismissDisabled(saving)
      .onChange(of: store.connectionOwnerEpoch) { dismiss() }
    }
  }

  private func section(_ title: InterfaceMessage, version: Int, words: String, earlier: Bool) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(language.text(title).replacingOccurrences(of: "{version}", with: String(version)))
        .font(.subheadline.weight(.medium)).foregroundStyle(earlier ? liveGreen : Color.secondary)
        .accessibilityAddTraits(.isHeader)
      Text(verbatim: words.isEmpty ? language.text(.iosNoWrittenText) : words)
        .textSelection(.enabled)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier(earlier ? "word-restore-earlier" : "word-restore-current")
    }
  }

  private func submit() {
    guard !saving, !requiresDismissal, !store.networkPathOffline else { return }
    saving = true
    Task {
      let outcome = await store.restoreWords(plan, owner: owner, epoch: epoch)
      guard epoch == store.connectionOwnerEpoch else { return }
      saving = false
      if outcome == .applied { onSaved(); return }
      withAnimation(reduceMotion ? nil : .easeOut(duration: 0.15)) { result = outcome }
      focusNotice = true
    }
  }
}

struct LiveRecordDetail: View {
  let registration: RecordEditorRegistration
  @State private var bodyRegistration = RecordEditorRegistration()
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.interfaceLanguage) private var agendaLanguage
  @Environment(\.timeZone) private var deviceTimeZone
  private var language: InterfaceLanguage { agendaLanguage }
  @Bindable var store: WorkspaceStore
  let record: ServiceRecord
  var correctOnOpen = false
  @Environment(\.dismiss) private var dismiss
  @State private var saving = false
  @State private var detailOwner: WorkspaceIdentity?
  @State private var detailSession: UUID?
  @State private var shareRequest: RecordShareRequest?
  @State private var showsOriginalPhotos = false
  @State private var isReadingDetail = false
  @State private var reminderTarget: ReminderEditorTarget?
  @State private var editingPlaces = false
  @State private var transcribing = false
  @State private var editingTranscript = false
  @State private var transcriptDraft = ""
  @State private var transcriptFocused = false
  @State private var transcriptControl = WritingEditorControl()
  @State private var editingBasis: ServiceRecord?
  @State private var transcriptBasis: ServiceRecord?
  @State private var correctionEditor = UUID()
  @State private var correctionID = UUID()
  @State private var correctionRecovered = false
  @State private var correctionError: String?
  @State private var discardCorrection = false
  private var correctionSlot: RecordEditDraft.Slot? {
    detailOwner.map { RecordEditDraft.Slot(owner: $0, recordID: record.id, field: .transcript) }
  }
  private var correctionChanged: Bool {
    guard let original = transcriptBasis?.editableTranscript else { return false }
    return !transcriptDraft.utf8.elementsEqual(original.utf8)
  }
  private var needsCorrectionReview: Bool {
    guard let source = transcriptBasis, let original = source.editableTranscript else { return false }
    let latest = current
    guard let updated = latest.editableTranscript else { return true }
    return source.version != latest.version || !original.utf8.elementsEqual(updated.utf8) ||
      source.transcriptSourceIDs != latest.transcriptSourceIDs
  }
  private var keepCorrectionOnClose: Bool {
    editingTranscript && (needsCorrectionReview || transcriptDraft.utf8.count > 256_000)
  }
  private func keepCorrection() {
    guard !saving, let basis = transcriptBasis, let slot = correctionSlot, let session = detailSession,
      session == store.writingSessionID, detailOwner == store.identity,
      let words = transcriptControl.finishInput(fallback: transcriptDraft) else { return }
    updateCorrection(words)
    let draft = correctionChanged
      ? RecordEditDraft(slot: slot, base: basis, text: words, operation: correctionID) : nil
    guard let write = store.checkpointEditorDraft(draft, in: slot, editor: correctionEditor,
      sessionID: session, immediate: true) else { return }
    saving = true
    Task {
      defer { saving = false }
      let saved = await write.value
      guard session == store.writingSessionID else { return }
      if saved { dismiss() } else { correctionError = language.text(.iosEditCheckpointFailed) }
    }
  }
  private func openCorrection() async {
    guard !saving, !editingTranscript, let slot = correctionSlot,
      let session = detailSession, session == store.writingSessionID, detailOwner == store.identity else { return }
    saving = true; correctionError = nil
    defer {
      if !editingTranscript { store.closeEditorSession(in: slot, editor: correctionEditor, sessionID: session) }
      saving = false
    }
    do {
      registration.register(store, slot: slot, editor: correctionEditor, session: session)
      let draft = try await store.openEditorDraft(in: slot, editor: correctionEditor, sessionID: session)
      guard session == store.writingSessionID, !Task.isCancelled else { return }
      let basis = draft?.base ?? current
      guard let words = basis.editableTranscript else { return }
      transcriptBasis = basis
      transcriptDraft = draft?.text ?? words
      correctionID = draft?.operation ?? UUID()
      correctionRecovered = draft != nil
      editingTranscript = true
    } catch is CancellationError { return }
    catch { if session == store.writingSessionID { correctionError = language.text(.iosEditRecoveryFailed) } }
  }
  private func updateCorrection(_ value: String, rebasing: Bool = false) {
    guard !saving, editingTranscript, let basis = transcriptBasis, let session = detailSession,
      session == store.writingSessionID, let slot = correctionSlot, detailOwner == store.identity,
      rebasing || !transcriptDraft.utf8.elementsEqual(value.utf8) else { return }
    transcriptDraft = value
    let operation = UUID()
    correctionID = operation
    let draft = correctionChanged ? RecordEditDraft(slot: slot, base: basis, text: value, operation: operation) : nil
    guard let write = store.checkpointEditorDraft(draft, in: slot, editor: correctionEditor,
      sessionID: session, immediate: rebasing) else { return }
    Task {
      let success = await write.value
      guard session == store.writingSessionID, operation == correctionID, !write.isCancelled else { return }
      correctionError = success ? nil : language.text(.iosEditCheckpointFailed)
    }
  }
  private func saveCorrection(close: Bool = false, discard: Bool = false) {
    guard !saving, let basis = transcriptBasis, let session = detailSession, let slot = correctionSlot,
      session == store.writingSessionID, detailOwner == store.identity else { return }
    if !discard {
      guard !needsCorrectionReview, let words = transcriptControl.finishInput(fallback: transcriptDraft),
        words.utf8.count <= 256_000 else { return }
      updateCorrection(words)
    }
    let submit = !discard && correctionChanged
    let value = transcriptDraft, operation = correctionID
    saving = true
    Task {
      defer { saving = false }
      guard session == store.writingSessionID else { return }
      if submit {
        guard await store.editTranscript(record: basis, text: value, sessionID: session, requestID: operation)
        else { correctionError = language.text(.iosTranscriptUpdateFailed); return }
      }
      guard session == store.writingSessionID else { return }
      if !submit || !store.finishAcceptedEditor(in: slot, editor: correctionEditor,
        sessionID: session, operation: operation) {
        let clearing = store.checkpointEditorDraft(nil, in: slot, editor: correctionEditor, sessionID: session, immediate: true)
        guard await clearing?.value == true else { correctionError = language.text(.iosEditCheckpointFailed); return }
      }
      guard session == store.writingSessionID else { return }
      store.closeEditorSession(in: slot, editor: correctionEditor, sessionID: session)
      editingTranscript = false; transcriptBasis = nil; correctionError = nil
      if close || correctOnOpen { dismiss() }
    }
  }
  @ViewBuilder private var correctionPanel: some View {
    if correctionRecovered && correctionChanged {
      Label(language.text(.iosEditRecovered), systemImage: "clock.arrow.circlepath")
        .font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("transcript-edit-recovered")
    }
    if needsCorrectionReview {
      VStack(alignment: .leading, spacing: 8) {
        Text(language.text(.iosTranscriptReviewChanges)).font(.footnote).foregroundStyle(.secondary)
        if let words = current.editableTranscript {
          Text(words).textSelection(.enabled).accessibilityIdentifier("transcript-review-current")
          if let basis = transcriptBasis, current.canRebaseCorrection(from: basis) {
            Button(language.text(.iosUseDraftNextVersion)) {
              guard current.canRebaseCorrection(from: basis),
                let final = transcriptControl.finishInput(fallback: transcriptDraft) else { return }
              transcriptBasis = current
              updateCorrection(final, rebasing: true)
            }.frame(minHeight: 44).disabled(saving).accessibilityIdentifier("transcript-review-use-draft")
          }
        }
      }.padding(12).background(liveGreen.opacity(0.07), in: RoundedRectangle(cornerRadius: 12))
    }
    MarkdownEditor(text: Binding(get: { transcriptDraft }, set: { updateCorrection($0) }),
      focused: $transcriptFocused, sourceMode: true, control: transcriptControl,
      accessibilityName: language.text(.iosCorrectRecognizedText), accessibilityID: "record-edit-transcript")
      .frame(minHeight: 180).disabled(saving)
    HStack {
      Button(language.text(.iosCancel)) {
        if correctionChanged { discardCorrection = true } else { saveCorrection(discard: true) }
      }.disabled(saving)
      Spacer()
      Button(language.text(.iosSaveCorrectedText)) { saveCorrection() }
        .disabled(saving || needsCorrectionReview || transcriptDraft.utf8.count > 256_000)
        .accessibilityIdentifier("record-edit-transcript-save")
    }.frame(minHeight: 44)
      .alert(language.text(.iosDiscardChangesTitle), isPresented: $discardCorrection) {
        Button(language.text(.iosDiscardChanges), role: .destructive) { saveCorrection(discard: true) }
        Button(language.text(.iosKeepEditing), role: .cancel) {}
      } message: { Text(language.text(.iosEditsNotSaved)) }
  }
  var current: ServiceRecord {
    // An unsynced edit outranks the server version it was based on.
    if let local = store.localNoteCaptures.first(where: { $0.recordID == record.id }) {
      return local.localRecord
    }
    let detail = store.inspectedRecord.flatMap { $0.record.id == record.id ? $0.record : nil } ?? record
    guard let synced = store.records.first(where: { $0.id == detail.id }) else { return detail }
    return RecordMerge.apply(existing: [detail], incoming: [synced]).first ?? detail
  }
  /// Long identifiers must not be hyphenated: a dash inside a hash reads as part of it.
  private func unbrokenIdentifier(_ value: String, monospaced: Bool = false) -> some View {
    ScrollView(.horizontal) {
      Text(value).font(monospaced ? .caption.monospaced() : .caption).fixedSize().textSelection(.enabled)
    }
  }
  /// The wire timestamp is provenance, not the headline a reader wants.
  private var capturedAtLabel: String {
    guard let date = RecordTimestamp.date(current.capturedAt) else { return current.capturedAt }
    var style = Date.FormatStyle(date: .long, time: .shortened, locale: Locale(identifier: language.rawValue))
    style.timeZone = deviceTimeZone
    return date.formatted(style)
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          Text(capturedAtLabel).font(.subheadline).foregroundStyle(.secondary)
          if let location = current.meta?.captureContext?.savedLocationLabel { RecordPlaceLabel(label: location) }
          RecordTaggedText(text: current.text, catalog: current.tags ?? []).textSelection(.enabled)
          if let words = editingTranscript ? transcriptDraft : current.editableTranscript ?? current.attachedTranscriptText {
            VStack(alignment: .leading, spacing: 8) {
              Text(language.text(current.meta?.transcript?.edited == true ? .iosCorrectedFromAudio : .iosFromAudio)).font(.caption).foregroundStyle(.secondary)
              if editingTranscript {
                correctionPanel
              } else {
                if !words.isEmpty { Text(words).font(.body).lineSpacing(5).textSelection(.enabled) }
                if current.editableTranscript != nil {
                  Button(language.text(.iosCorrectRecognizedText)) { Task { await openCorrection() } }
                    .frame(minHeight: 44).disabled(saving).accessibilityIdentifier("record-correct-transcript")
                }
              }
            }
          }
          if let correctionError {
            Text(correctionError).font(.footnote).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
          }
          if current.voiceProcessing?.status == "needs_review", let words = current.voiceProcessing?.resultText {
            VStack(alignment: .leading, spacing: 8) {
              Text(language.text(.iosRecognizedTextReview)).font(.headline)
              Text(language.text(.iosTranscriptionChanged)).font(.caption).foregroundStyle(.secondary)
              Text(words).font(.body).textSelection(.enabled)
              Button(language.text(.iosCopyRecognizedText)) { UIPasteboard.general.string = words }.frame(minHeight: 44)
            }
          }
          let photos = ShareCardDocument.record(current).images
          if !photos.isEmpty {
            RecordPhotoGroup(client: store.client, identity: detailOwner, assets: photos,
              recordID: current.id, maximumHeight: 400)
            DisclosureGroup(language.text(.iosOriginalPhotoFiles), isExpanded: $showsOriginalPhotos) {
              if showsOriginalPhotos {
                ForEach(photos) { asset in
                  LiveAssetView(client: store.client, asset: asset, identity: detailOwner, showsImagePreview: false)
                }
              }
            }
          }
          let voiceSource = current
          let access = store.voiceCardAccess(for: voiceSource)
          if VoiceCardStatus(voiceSource, state: store.voiceTextState(for: voiceSource)) == .noSpeech {
            Label(language.text((voiceSource.voiceProcessing?.sourceAssetIDs.count ?? 0) > 1
              ? .iosVoiceOneUnclear : .iosVoiceNoSpeech), systemImage: "waveform.slash")
              .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          }
          ForEach((voiceSource.assets ?? []).filter { $0.mimeType?.lowercased().hasPrefix("image/") != true }) { asset in
            LiveAssetView(client: store.client, asset: asset, identity: detailOwner, audioStore: store,
              noteID: voiceSource.id,
              audioDuration: voiceSource.recordingIDs.count == 1 ? voiceSource.meta?.audioDurationSeconds : nil,
              passages: editingTranscript || detailSession != store.writingSessionID || detailOwner != store.identity
                ? [] : voiceSource.recordingPassages(for: asset, owner: detailOwner),
              passageVersion: voiceSource.version)
            if access == .choose, let index = voiceSource.recordingIDs.firstIndex(of: asset.id) {
              Button(language.text(.iosTranscribePart).replacingOccurrences(of: "{number}", with: String(index + 1)),
                systemImage: "text.bubble") {
                guard let session = detailSession, session == store.writingSessionID,
                  detailOwner == store.identity, !transcribing else { return }
                transcribing = true
                Task {
                  defer { transcribing = false }
                  guard session == store.writingSessionID, detailOwner == store.identity else { return }
                  _ = await store.transcribeSavedVoice(voiceSource, requestID: UUID(), assetID: asset.id)
                }
              }
              .disabled(transcribing || saving || editingTranscript || store.voiceTextState(for: voiceSource).isPending)
              .frame(minHeight: 44).accessibilityIdentifier("record-transcribe-" + asset.id)
            }
          }
          if access == .available {
            Button(language.text(transcribing ? .iosCardTranscribing : .iosTranscribeDoubao), systemImage: "text.bubble") {
              guard let session = detailSession, session == store.writingSessionID, detailOwner == store.identity else { return }
              let original = voiceSource
              transcribing = true
              Task {
                guard session == store.writingSessionID else { transcribing = false; return }
                _ = await store.transcribeSavedVoice(original, requestID: UUID())
                transcribing = false
              }
            }.disabled(transcribing || saving || editingTranscript || store.voiceTextState(for: current).isPending).frame(minHeight: 44)
              .accessibilityIdentifier("record-transcribe")
          }
          if let meta = current.meta {
            VStack(alignment: .leading, spacing: 8) {
              Text(language.text(.librarySource)).font(.headline)
              if current.bodyIsDerivedTranscript, let provider = meta.transcript?.provider {
                Text(language.text(.iosSpeechToText) + " · " + provider).font(.caption).foregroundStyle(.secondary)
              }
              if let capture = meta.systemCapture {
                Text(language.text(capture.channel == "share" ? .iosSharedOriginal : .iosQuickCapture))
                ForEach(capture.sourceURLs, id: \.self) { raw in
                  if let url = URL(string: raw), ["https", "http"].contains(url.scheme ?? "") {
                    Link(raw, destination: url).font(.footnote)
                  }
                }
                if let supplied = capture.suppliedText, supplied != current.text {
                  DisclosureGroup(language.text(.iosOriginallySuppliedText)) { Text(supplied).textSelection(.enabled) }
                }
              }
              Text(meta.source ?? language.text(.iosUnknownSource))
              if let id = meta.sourceID { unbrokenIdentifier(id) }
              if let hash = meta.sourceHash {
                DisclosureGroup(language.text(.iosSourceFingerprint)) { unbrokenIdentifier(hash, monospaced: true) }
              }
              if let timezone = meta.timezone {
                Text(language.text(.iosTimeZone) + " · " + timezone).font(.caption).foregroundStyle(.secondary)
              }
              if let html = meta.originalHTML {
                DisclosureGroup(language.text(.iosOriginalImportedHTML)) {
                  Text(html).font(.footnote.monospaced()).textSelection(.enabled)
                }
              }
            }
          }
          if current.version > 0 {
            Text(language.text(.iosVersionNumber).replacingOccurrences(of: "{version}", with: String(current.version))).font(.footnote).foregroundStyle(.secondary)
          } else {
            Label(language.text(.iosLiveSavedWaitingSync), systemImage: "clock").font(.footnote).foregroundStyle(.secondary)
          }
          if store.voiceFeedbackNeedsReview(for: current) {
            Text(language.text(.iosFeedbackRecordChanged))
              .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          }
          let versions = previousVersions
          if !versions.isEmpty {
            Divider()
            RecordWordHistory(store: store, current: current, versions: versions, owner: detailOwner,
              epoch: detailSession, editing: saving || transcribing || editingTranscript || editingBasis != nil)
          }
          if store.detailLoading {
            ProgressView().accessibilityLabel(language.text(.iosLoadingPreviousVersions))
          } else if store.detailError != nil {
            WorkspaceRetryControl(title: language.text(.iosRetryVersionHistory)) { Task { await store.open(record) } }
          }
          if let error = store.error {
            WorkspaceStateView(
              kind: .error, title: language.text(.iosActionIncomplete), message: language.workspaceMessageText(error), compact: true)
          }
          if saving {
            WorkspaceStateView(kind: .loading, title: language.text(.iosSavingVersion), compact: true)
          }
          if current.version > 0, store.config?.capabilities.notePlaces == true,
            let detailSession, detailSession == store.connectionOwnerEpoch {
            Button(language.text(.iosPlacesManage), systemImage: "mappin.and.ellipse") { editingPlaces = true }
              .frame(minHeight: 44).accessibilityIdentifier("record-detail-places")
          }
          if current.version > 0, store.config?.capabilities.sharedLibrary == true, detailOwner == store.identity,
            let epoch = store.connectionOwnerEpoch {
            NavigationLink {
              LibraryOrganizationDetail(access: LibraryAccess(store: store, epoch: epoch), record: current)
            } label: { Label(language.text(.iosLibraryOrganization), systemImage: "books.vertical") }
              .frame(minHeight: 44).accessibilityIdentifier("record-library-organization")
          }
          if current.version > 0, let owner = detailOwner, owner == store.identity {
            if current.version > 0, store.onboarding.progress?.proactive != nil {
              NavigationLink { TormieAgenda(store: store, recordID: current.id) } label: {
                Label(agendaLanguage.text(.agendaTitle), systemImage: "calendar.badge.plus")
              }.frame(minHeight: 44).accessibilityIdentifier("record-agenda")
            }
            Button(language.text(.cardRemindMe), systemImage: "bell") {
              if let account = try? SystemCaptureAccount(origin: owner.origin, userID: owner.userID) {
                reminderTarget = ReminderEditorTarget(account: account, recordID: current.id, version: current.version)
              }
            }.frame(minHeight: 44).accessibilityIdentifier("record-remind-me")
          }
          if current.version > 0 {
            Button(language.text(.iosReferenceInMainChat)) {
              store.referenceRecord(current)
              dismiss()
            }.frame(minHeight: 44)
          }
          if current.version > 0, store.config?.capabilities.ai == true {
            Button(language.text(.iosAskAboutRecord)) {
              Task { await store.requestFeedback(current) }
            }.frame(minHeight: 44)
          }
        }.padding(24)
      }.navigationTitle(language.text(.iosOriginalRecord)).navigationBarTitleDisplayMode(.inline)
        .task {
          guard detailSession == nil else { return }
          detailOwner = store.identity; detailSession = store.writingSessionID
          if correctOnOpen { await openCorrection() }
        }
        .onAppear { isReadingDetail = true }
        .onDisappear { isReadingDetail = false }
        .onChange(of: scenePhase == .active && !store.networkPathOffline) { _, ready in
          guard ready, isReadingDetail, !editingTranscript, editingBasis == nil,
            record.version > 0, store.selectedRecord?.id == record.id,
            let session = detailSession, session == store.connectionOwnerEpoch else { return }
          Task { await store.refreshDisplayedRecord(record.id, epoch: session) }
        }
        .sheet(item: $editingBasis, onDismiss: { bodyRegistration.close() }) { basis in
          LiveRecordEditor(store: store, record: basis, registration: bodyRegistration).presentationDragIndicator(.visible)
        }
        .sheet(item: $reminderTarget) { RecordReminderEditor(target: $0) }
        .sheet(isPresented: $editingPlaces) {
          if let detailSession {
            NotePlaceEditor(access: NotePlacesAccess(store: store, epoch: detailSession), recordID: record.id)
          }
        }
        .sheet(item: $shareRequest) { request in
          if request.isCurrent(in: store) {
            ShareCardStudio(document: request.document, client: store.client, owner: request.owner, nearby: { store.records },
              isCurrent: { request.isCurrent(in: store) })
          }
        }
        .modifier(ScreenshotShareSuggestion(enabled: canShareCard && shareRequest == nil,
          session: store.writingSessionID, surface: current.id, bottomInset: 16,
          records: { [current] }, share: presentShare))
        .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button(language.text(keepCorrectionOnClose ? .iosKeepLocalDraft : .iosDone)) {
            if keepCorrectionOnClose { keepCorrection() }
            else if editingTranscript { saveCorrection(close: true) }
            else { dismiss() }
          }.disabled(saving)
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button(language.text(.iosRecEdit)) { editingBasis = current }.disabled(saving || editingTranscript)
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button(language.text(.iosCardShare), systemImage: "square.and.arrow.up") { presentShare(.record(current)) }
            .labelStyle(.iconOnly).disabled(!canShareCard).accessibilityIdentifier("record-detail-share")
        }
      }
    }
    .interactiveDismissDisabled(saving || editingTranscript)
    .onChange(of: store.writingSessionID) { _, _ in shareRequest = nil; dismiss() }
  }
  private var canShareCard: Bool {
    isReadingDetail && detailOwner != nil && detailOwner == store.identity && detailSession == store.writingSessionID && editingBasis == nil
      && !editingTranscript && !saving && reminderTarget == nil && !editingPlaces && ShareCardDocument.record(current).hasContent
  }
  private var previousVersions: [RecordVersion] {
    let known = store.inspectedRecord.flatMap { $0.record.id == record.id ? $0.versions : nil } ?? []
    if current.version > 0 { return known.filter { $0.version < current.version } }
    guard let original = store.localNoteCaptures.first(where: { $0.acknowledgedOriginal?.id == record.id })?.acknowledgedOriginal
      else { return [] }
    let snapshot = RecordVersion(version: original.version, text: original.text, createdAt: original.createdAt,
      assets: original.assets, meta: original.meta, kind: original.kind)
    return known.filter { $0.version < original.version } + [snapshot]
  }
  private func presentShare(_ document: ShareCardDocument) {
    guard canShareCard, let owner = detailOwner, let session = detailSession else { return }
    shareRequest = RecordShareRequest(document: document, owner: owner, session: session)
  }
}
struct SourcePreviewButton: View {
  @Environment(\.interfaceLanguage) private var language
  let sources: [SourceReference]
  var heading = "Sources"
  var label: String? = nil
  var assets: (SourceReference) -> [ServiceAsset] = { $0.assets ?? [] }
  let onOpen: (SourceReference) -> Void
  @Environment(\.beforeOriginalPresentation) private var beforeOriginalPresentation
  @State private var showing = false
  @State private var selected: SourceReference?

  var body: some View {
    if !sources.isEmpty {
      Button {
        beforeOriginalPresentation()
        showing = true
      } label: {
        HStack(spacing: 5) {
          Image(systemName: heading == "Sources" ? "doc.on.doc" : "book")
          Text(label ?? language.text(sources.count == 1 ? .chatOneSource : .chatSourceCount)
            .replacingOccurrences(of: "{n}", with: String(sources.count)))
          Image(systemName: "chevron.forward").imageScale(.small)
        }.font(.caption.weight(.medium)).foregroundStyle(liveGreen)
          .padding(.horizontal, 10).padding(.vertical, 6)
          .background(liveGreen.opacity(0.08), in: Capsule())
          .frame(minHeight: 44).contentShape(Rectangle())
      }.buttonStyle(TormiePressStyle())
        .accessibilityIdentifier("source-preview-trigger")
        .sheet(isPresented: $showing, onDismiss: {
          if let selected {
            self.selected = nil
            onOpen(selected)
          }
        }) {
          SourcePreviewSheet(sources: sources, heading: heading, assets: assets, onClose: { showing = false }) {
            selected = $0
            showing = false
          }
        }
    }
  }
}

struct SourcePreviewSheet: View {
  @Environment(\.interfaceLanguage) private var language
  let sources: [SourceReference]
  var heading = "Sources"
  var assets: (SourceReference) -> [ServiceAsset] = { $0.assets ?? [] }
  let onClose: () -> Void
  let onOpen: (SourceReference) -> Void
  @Environment(\.dynamicTypeSize) private var dynamicTypeSize
  private let ink = Color(uiColor: .label)
  private let annotation = Color(uiColor: .secondaryLabel)
  private var detents: Set<PresentationDetent> {
    dynamicTypeSize.isAccessibilitySize ? [.large] : [.medium, .large]
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 8) {
          ForEach(Array(sources.enumerated()), id: \.offset) { _, source in
            entry(source)
          }
        }.frame(maxWidth: 540).padding(14).frame(maxWidth: .infinity)
      }
      .navigationTitle(heading == "Sources" ? language.text(.chatSources) : heading).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button(language.text(.settingsClose), systemImage: "xmark", action: onClose).labelStyle(.iconOnly)
        }
      }
    }
    .foregroundStyle(ink)
    .tint(ink)
    .presentationBackground(notesCanvas)
    .presentationDetents(detents)
    .presentationDragIndicator(.visible)
  }

  private func entry(_ source: SourceReference) -> some View {
    let transcript = source.coordinate == "derived_transcript"
    let layer = language.text(transcript ? .viewTranscript : source.purpose == "attachment" ? .calendarAttachment : .chatOriginalText)
    let version = language.text(.chatSourceVersion).replacingOccurrences(of: "{n}", with: String(source.version))
    let excerpt = String(source.quote.prefix(420)).trimmingCharacters(in: .whitespacesAndNewlines)
    return Button { onOpen(source) } label: {
      VStack(alignment: .leading, spacing: 9) {
        HStack(spacing: 6) {
          Image(systemName: transcript ? "waveform" : "doc.text").foregroundStyle(liveGreen)
          Text(layer + " · " + version)
          Spacer(minLength: 4)
          Image(systemName: "chevron.forward").imageScale(.small)
        }.font(.caption.weight(.medium)).foregroundStyle(annotation)
        if !excerpt.isEmpty {
          Text(RecordMarkdown.previewText(excerpt)).font(.subheadline).allowsHitTesting(false)
            .lineSpacing(3).lineLimit(5).fixedSize(horizontal: false, vertical: true)
        }
        ForEach(assets(source)) { asset in
          Label(asset.filename ?? language.text(.calendarAttachment), systemImage: "paperclip")
            .font(.caption).foregroundStyle(annotation).lineLimit(2)
        }
      }.multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, minHeight: 30, alignment: .leading).padding(15).noteCardSurface()
    }.buttonStyle(TormiePressStyle())
      .accessibilityHint(language.text(.chatViewSource))
      .accessibilityIdentifier("source-preview-open")
  }
}

struct LiveSourceSheet: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var store: WorkspaceStore
  let source: SourceReference
  var referencedAssets: [ServiceAsset] = []
  var presentedFromChat = false
  var noteEditEpoch: UUID? = nil
  @Environment(\.dismiss) private var dismiss
  @State private var original: ServiceRecord?
  @State private var citedVersion: RecordVersion?
  @State private var originalOwner: WorkspaceIdentity?
  @State private var error: String?
  @State private var draftError: String?
  @State private var loading = true
  @State private var showCurrent = false
  private var unavailable: Bool { !store.canQueueQuote(source) }
  private var currentOriginal: ServiceRecord? {
    !unavailable && originalOwner == store.identity ? original : nil
  }
  private var exactAssets: [ServiceAsset] {
    guard !unavailable else { return [] }
    if originalOwner == store.identity, let citedVersion, let assets = citedVersion.assets { return assets }
    if !referencedAssets.isEmpty { return referencedAssets }
    return currentOriginal?.version == source.version ? (currentOriginal?.assets ?? []) : []
  }
  private var exactText: String {
    guard !unavailable else { return "" }
    guard originalOwner == store.identity, let citedVersion else { return source.quote }
    return citedVersion.text(for: source)
  }
  private var captureDate: String? {
    guard let original = currentOriginal, let date = RecordTimestamp.date(original.capturedAt) else { return nil }
    let style: Date.FormatStyle = .dateTime.year().month().day().hour().minute()
    return date.formatted(style.locale(Locale(identifier: language.rawValue)))
  }
  private var citationHeader: some View {
    let layer = source.coordinate == "derived_transcript" ? language.text(.viewTranscript) : language.text(.chatOriginalText)
    let version = source.localOperation == nil
      ? language.text(.chatSourceVersion).replacingOccurrences(of: "{n}", with: String(source.version))
      : language.text(.notesOnThisDevice)
    return HStack {
      Text(layer + " · " + version)
      Spacer(minLength: 4)
      if let captureDate { Text(captureDate) }
    }.font(.caption.weight(.medium)).foregroundStyle(liveReadingAnnotation)
      .accessibilityIdentifier("source-version")
  }
  private var loadKey: String {
    let owner = store.identity?.storageKey ?? ""
    let network = store.networkPathOffline ? ".offline" : ""
    return source.citationKey + "|" + owner + network
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 14) {
          citationHeader
          if !exactText.isEmpty {
            RecordTaggedText(text: exactText).textSelection(.enabled)
          }
          if let epoch = noteEditEpoch, epoch == store.connectionOwnerEpoch,
            store.noteEditDraftAvailable, let original = currentOriginal, original.version == source.version,
            source.coordinate == nil || source.coordinate == "original_text", let target = original.noteEditSource {
            Button(language.text(.iosDraftNoteUpdate), systemImage: "square.and.pencil") {
              do {
                try store.draftNoteEdit(from: target, epoch: epoch)
                dismiss()
              } catch { draftError = error.localizedDescription }
            }.buttonStyle(.bordered).controlSize(.large).accessibilityIdentifier("source-draft-note-update")
            if let draftError { Text(language.workspaceMessageText(draftError)).font(.footnote).foregroundStyle(.secondary) }
          }
          ForEach(exactAssets) { asset in
            LiveAssetView(client: store.client, asset: asset, identity: store.identity)
          }
          if let original = currentOriginal, original.version != source.version {
            DisclosureGroup(isExpanded: $showCurrent) {
              if showCurrent {
                VStack(alignment: .leading, spacing: 16) {
                  RecordTaggedText(text: original.text).textSelection(.enabled)
                  ForEach(original.assets ?? []) { asset in
                    LiveAssetView(client: store.client, asset: asset, identity: store.identity)
                  }
                }.padding(.top, 12)
              }
            } label: {
              Text(language.text(.iosCurrentOriginalVersion).replacingOccurrences(of: "{version}", with: String(original.version))).foregroundStyle(.secondary)
            }
          }
          if unavailable {
            Label(language.text(.iosPlacesNoteGone), systemImage: "doc")
              .font(.subheadline).foregroundStyle(.secondary)
              .accessibilityIdentifier("source-unavailable")
          } else if loading {
            ProgressView().accessibilityLabel(language.text(.iosLoadingCitedVersion))
          } else if let error {
            WorkspaceStateView(kind: .error, title: language.text(.iosLoadCitedVersionFailed), message: language.workspaceMessageText(error),
              compact: true, actionTitle: language.text(.prefsTryAgain), action: { Task { await loadOriginal() } })
          }
        }.padding(18).noteCardSurface().frame(maxWidth: 640).padding(14)
      }.background(notesCanvas).navigationTitle(language == .english ? "Source" : language.text(.chatView)).navigationBarTitleDisplayMode(.inline).toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          if presentedFromChat {
            Button(language.text(.iosNoteClose)) { dismiss() }
              .accessibilityIdentifier("source-return-to-chat")
          } else {
            Button(language.text(.iosDone), systemImage: "xmark") { dismiss() }.labelStyle(.iconOnly)
          }
        }
      }
    }.tint(.primary)
      .task(id: loadKey) {
        await loadOriginal()
      }
  }
  private func loadOriginal() async {
    guard source.localOperation == nil, source.version > 0 else { loading = false; return }
    let owner = store.identity
    if originalOwner != owner { original = nil; citedVersion = nil; showCurrent = false }
    originalOwner = owner
    loading = true
    error = nil
    defer { if store.identity == owner { loading = false } }
    do {
      let result = try await store.readRecordForDisplay(source.recordID, epoch: store.connectionOwnerEpoch)
      try Task.checkCancellation()
      guard store.identity == owner else { return }
      guard result.record.id.caseInsensitiveCompare(source.recordID) == .orderedSame else { throw WorkspaceError.invalidResponse }
      original = result.record
      if result.record.version == source.version {
        let record = result.record
        citedVersion = RecordVersion(version: record.version, text: record.text, createdAt: record.createdAt,
          assets: record.assets, meta: record.meta, kind: record.kind)
      } else {
        citedVersion = result.versions?.first { $0.version == source.version }
        if citedVersion == nil { error = language.text(.iosSavedQuoteAvailable) }
      }
    } catch {
      if !Task.isCancelled, store.identity == owner {
        if unavailable { original = nil; citedVersion = nil; showCurrent = false }
        self.error = language.text(.iosQuotedVersionStays)
      }
    }
  }
}
struct NoteEditReviewPresentation: Identifiable {
  let message: ServiceMessage
  let epoch: UUID
  var id: String { message.id }
}

struct LiveNoteEditReview: View {
  @Bindable var store: WorkspaceStore
  let presentation: NoteEditReviewPresentation
  @Environment(\.dismiss) private var dismiss
  @State private var proposal: NoteEditProposal?
  @State private var savedVersion: Int?
  @State private var error: String?
  @State private var loading = true
  @State private var saving = false
  @Environment(\.interfaceLanguage) private var language

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          if store.connectionOwnerEpoch == presentation.epoch {
            if let version = savedVersion ?? proposal?.appliedVersion {
              Label(language.text(.iosSavedAsVersion).replacingOccurrences(of: "{version}", with: String(version)), systemImage: "checkmark.circle")
                .accessibilityIdentifier("note-update-saved")
            } else if let proposal {
              comparison(language.text(.iosCurrentOriginalVersionLabel).replacingOccurrences(of: "{version}", with: String(proposal.currentVersion)), words: proposal.currentText)
              comparison(language.text(.iosSuggestedWording), words: proposal.text)
              reviewActions(proposal)
            } else if loading {
              ProgressView().accessibilityLabel(language.text(.iosLoadingNoteUpdate))
            } else {
              WorkspaceStateView(kind: .error, title: language.text(.iosLoadNoteUpdateFailed), message: error,
                compact: true, actionTitle: language.text(.prefsTryAgain), action: { Task { await load() } })
            }
            if proposal != nil, let error { Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.red) }
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(24)
      }.navigationTitle(language.text(.notesReview)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(language.text(.iosDone)) { dismiss() }.disabled(saving) }
        }
    }.task { await load() }
      .onChange(of: store.connectionOwnerEpoch) { _, epoch in
        if epoch != presentation.epoch { dismiss() }
      }
      .interactiveDismissDisabled(saving)
  }

  private func comparison(_ title: String, words: String) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(title).font(.subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader)
      Text(words.isEmpty ? language.text(.iosNoWrittenText) : words).textSelection(.enabled)
    }.frame(maxWidth: .infinity, alignment: .leading).padding(14)
      .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
  }

  @ViewBuilder private func reviewActions(_ proposal: NoteEditProposal) -> some View {
    if proposal.currentVersion != proposal.baseVersion {
      Text(language.text(.iosSuggestionDraftedFor).replacingOccurrences(of: "{version}", with: String(proposal.baseVersion)))
        .font(.footnote).foregroundStyle(.secondary)
      if store.noteEditDraftAvailable, !proposal.currentText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Button(language.text(.iosDraftUpdateCurrent)) {
          let source = SourceReference(recordID: proposal.recordId, version: proposal.currentVersion,
            quote: proposal.currentText, purpose: "reference", coordinate: "original_text")
          do {
            try store.draftNoteEdit(from: source, epoch: presentation.epoch)
            dismiss()
          } catch { self.error = error.localizedDescription }
        }.buttonStyle(.bordered).controlSize(.large)
      }
    } else if proposal.canSave {
      Button {
        saving = true
        Task { await save(proposal) }
      } label: {
        Text(language.text(saving ? .notesSaving : .notesSaveVersion)).inverseFilledLabel()
      }.buttonStyle(.borderedProminent).tint(liveGreen).controlSize(.large).disabled(saving)
        .accessibilityIdentifier("save-note-update-version")
    } else {
      Text(language.text(.iosVersionAlreadyHasWords)).font(.footnote).foregroundStyle(.secondary)
    }
  }

  private func load() async {
    guard store.connectionOwnerEpoch == presentation.epoch else { return }
    loading = true
    proposal = nil
    error = nil
    defer { loading = false }
    do { proposal = try await store.reviewNoteEdit(presentation.message, epoch: presentation.epoch) }
    catch is CancellationError {} catch {
      if store.connectionOwnerEpoch == presentation.epoch { self.error = error.localizedDescription }
    }
  }

  private func save(_ proposal: NoteEditProposal) async {
    defer { saving = false }
    error = nil
    do {
      savedVersion = try await store.saveNoteEdit(proposal, for: presentation.message, epoch: presentation.epoch).version
    } catch let request as ServiceRequestError where request.status == 409 &&
      (request.code == "version_conflict" || request.code == "note_edit_target_changed") {
      await load()
    } catch is CancellationError {} catch {
      if store.connectionOwnerEpoch == presentation.epoch { self.error = error.localizedDescription }
    }
  }
}

struct LiveAssetView: View {
  let client: ServiceClient?
  let asset: ServiceAsset
  var identity: WorkspaceIdentity? = nil
  var showsImagePreview = true
  var audioStore: WorkspaceStore? = nil
  var noteID: String? = nil
  var audioDuration: Double? = nil
  var passages: [RecordingPassage] = []
  var passageVersion: Int = 0
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.recordPhotoLoader) private var recordPhotoLoader
  @State private var previewFailed = false
  @State private var reloadToken = 0
  @Environment(\.interfaceLanguage) private var language
  @State private var url: URL?
  @State private var player: AVPlayer?
  @State private var error: String?
  @State private var loading = false
  @State private var activeRequest = ""
  @State private var loadTask: Task<Void, Never>?
  private var requestKey: String { (identity?.storageKey ?? "") + "|" + asset.id + "|" + (asset.sha256 ?? "") }
  private var readyURL: URL? { activeRequest == requestKey ? url : nil }
  private var readyPlayer: AVPlayer? { activeRequest == requestKey ? player : nil }
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Label(asset.filename ?? language.text(.iosAttachOriginalFile), systemImage: "paperclip")
        .font(.subheadline).lineLimit(2)
      if showsImagePreview, asset.mimeType?.lowercased().hasPrefix("image/") == true {
        LiveImagePreview(client: client, identity: identity, asset: asset, height: 440, adaptive: true, opensViewer: true,
          reloadToken: reloadToken, onFailure: { previewFailed = true })
        if previewFailed {
          WorkspaceRetryControl(title: language.text(.iosReloadImage)) { previewFailed = false; reloadToken += 1 }
        }
      } else if asset.mimeType?.hasPrefix("video/") == true {
        ZStack {
          Color(.tertiarySystemFill)
          if let player = readyPlayer {
            VideoPlayer(player: player).transition(.opacity)
          } else {
            Label(language.text(.iosAttachOriginalVideo), systemImage: "play.rectangle").foregroundStyle(.secondary)
          }
        }.frame(height: 220).clipShape(RoundedRectangle(cornerRadius: 12))
          .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: readyPlayer != nil)
      } else if asset.mimeType?.hasPrefix("audio/") == true {
        if let noteID, let audioStore {
          NoteRecordingPlayer(store: audioStore, recordID: noteID, pending: nil, asset: asset,
            duration: audioDuration, owner: identity, client: client, readAttempt: .constant(0),
            passages: passages, passageVersion: passageVersion)
            .id(audioStore.writingSessionID)
        } else { ChatAudioPlayer(client: client, asset: asset, owner: identity) }
      }
      if let url = readyURL {
        ShareLink(item: url) {
          Label(language.text(.iosOpenExportOriginal), systemImage: "square.and.arrow.up").frame(minHeight: 44)
        }
      } else if activeRequest == requestKey, loading {
        ProgressView().frame(minHeight: 44).accessibilityLabel(language.text(.iosPreparingOriginal))
      } else if activeRequest == requestKey, error != nil {
        WorkspaceRetryControl(title: language.text(.iosReloadAttachment), action: startLoad)
      } else {
        Button(action: startLoad) {
          Label(language.text(.iosLoadOriginal), systemImage: "arrow.down.circle").frame(minHeight: 44)
        }
      }
    }
    .task(id: requestKey) { reset() }
    .onDisappear { loadTask?.cancel(); player?.pause() }
  }
  private func reset() {
    loadTask?.cancel()
    player?.pause()
    player = nil
    url = nil
    error = nil
    previewFailed = false
    loading = false
    activeRequest = requestKey
  }
  private func startLoad() {
    reset()
    loading = true
    loadTask = Task { await load() }
  }
  private func load() async {
    let requested = requestKey
    defer { if activeRequest == requested { loading = false } }
    do {
      guard let identity else { throw WorkspaceError.notAuthenticated }
      var local: Data?
      if asset.mimeType?.lowercased().hasPrefix("image/") == true {
        do { local = try await recordPhotoLoader?(asset, identity) }
        catch is CancellationError { throw CancellationError() }
        catch { if client == nil { throw error } }
      }
      let data: Data
      if let local { data = local }
      else {
        guard let client,
          (try? WorkspaceIdentity(baseURL: client.baseURL, userID: identity.userID)) == identity
        else { throw WorkspaceError.notAuthenticated }
        data = try await client.bytes(asset: asset)
      }
      try Task.checkCancellation()
      guard activeRequest == requested else { return }
      let owner = identity.storageKey
      let filename = URL(fileURLWithPath: asset.filename ?? "attachment").lastPathComponent
      let identifier = SHA256.hash(data: Data(asset.id.utf8)).map { String(format: "%02x", $0) }.joined()
      let file = try await Task.detached(priority: .utility) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Tormie-Asset-Previews/" + owner)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(identifier + "-" + filename)
        try data.write(to: file, options: .atomic)
        try FileManager.default.setAttributes(
          [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path)
        return file
      }.value
      try Task.checkCancellation()
      guard activeRequest == requested else { return }
      url = file
      if asset.mimeType?.hasPrefix("audio/") == true || asset.mimeType?.hasPrefix("video/") == true {
        player = AVPlayer(url: file)
      }
    } catch {
      if !Task.isCancelled, activeRequest == requested {
        self.error = language.text(.iosOriginalUnchanged)
      }
    }
  }
}

/// Editing pins the complete selected version. A sync arriving while typing
/// cannot silently rebase the draft; the server rejects a stale expected version.
struct LiveRecordEditor: View {
  @Bindable var store: WorkspaceStore
  let record: ServiceRecord
  @State private var editorID = UUID()
  @State private var ready = false
  @State private var closing = false
  @State private var recovered = false
  @State private var readFailed = false
  @State private var checkpointFailed = false
  @State private var owner: WorkspaceIdentity?
  @State private var editorSession: UUID
  @State private var base: ServiceRecord
  @State private var captionAssetID: String?
  @State private var latest: ServiceRecord?
  @State private var comparing = false
  @State private var review: NoteEditComparison?
  @State private var omittedAdditions: Set<String> = []
  @State private var proposal: String?
  @State private var showingBase = false
  @State private var savingSeparateNote = false
  @AccessibilityFocusState private var focusComparisonHeading: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var loadingLatest = false
  @State private var originalCheckMessage: InterfaceMessage?
  @State private var draft: String
  @State private var removedPhotos: Set<String> = []
  @State private var lastRemovedPhoto: String?
  @State private var missingPreviews: Set<String> = []
  @State private var addedMedia: [ChatMediaDraft] = []
  @State private var pickedPhotos: [PhotosPickerItem] = []
  @State private var choosePhoto = false
  @State private var chooseFile = false
  @State private var importTask: Task<Void, Never>?
  @State private var importing = false
  @State private var importError: String?
  @State private var requestID = UUID()
  @State private var saving = false
  @State private var failure: String?
  @State private var confirmDiscard = false
  @State private var focused = false
  @State private var editorControl = WritingEditorControl(draftByteLimit: OriginalText.maximumDraftBytes)
  @State private var tagCatalog: [String] = []
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  let registration: RecordEditorRegistration
  init(store: WorkspaceStore, record: ServiceRecord, registration: RecordEditorRegistration) {
    self.registration = registration
    let editable = store.recordForEditing(record)
    self.store = store; self.record = editable
    _owner = State(initialValue: store.identity)
    _editorSession = State(initialValue: store.writingSessionID)
    _draft = State(initialValue: editable.text)
    _base = State(initialValue: editable)
  }
  private var changed: Bool {
    captionAssetID != nil || !draft.utf8.elementsEqual(base.text.utf8) || !removedPhotos.isEmpty || !addedMedia.isEmpty
  }
  private var isCurrent: Bool { owner != nil && store.identity == owner && store.writingSessionID == editorSession }
  private var attachments: [ServiceAsset] { (base.assets ?? []).filter { !removedPhotos.contains($0.id) } }
  private var slot: RecordEditDraft.Slot? {
    owner.map { RecordEditDraft.Slot(owner: $0, recordID: record.id, field: .body) }
  }
  private var photos: [ServiceAsset] { attachments.filter(\.isImage) }
  private var canAppend: Bool {
    isCurrent && store.canQueueAttachmentEdits && store.noteEditComparison(base)?.unavailable != true
  }
  private var capacity: RecordAttachmentCapacity {
    RecordAttachmentCapacity(retaining: attachments, adding: addedMedia)
  }
  private var remainingAttachments: Int { capacity.attachments }
  private var remainingPhotos: Int { capacity.photos }
  private var photoToRestore: ServiceAsset? {
    let removed = (base.assets ?? []).filter { $0.isImage && removedPhotos.contains($0.id) }
    let recentlyRemoved = removed.first { $0.id == lastRemovedPhoto }
    return ([recentlyRemoved].compactMap { $0 } + removed.reversed()).first { photo in
      !addedMedia.contains { $0.sha256 == photo.sha256 } &&
        RecordAttachmentCapacity(retaining: attachments + [photo]).accepts(addedMedia)
    }
  }
  private enum EditHint: Equatable {
    case empty, removedPhoto, full, photosFull, previewUnavailable, onePhotoLeft
  }
  private var editHint: EditHint? {
    if changed && !OriginalText.canSaveEdit(draft, hasSavedAttachment: !attachments.isEmpty || !addedMedia.isEmpty) {
      return .empty
    }
    if photoToRestore != nil { return .removedPhoto }
    if canAppend && remainingAttachments == 0 { return .full }
    if canAppend && remainingPhotos == 0 { return .photosFull }
    if photos.contains(where: { missingPreviews.contains($0.id) }) { return .previewUnavailable }
    return canAppend && remainingPhotos == 1 ? .onePhotoLeft : nil
  }
  private func editHintLabel(_ value: EditHint) -> String {
    switch value {
    case .empty: return language.text(canAppend ? .iosEditNeedsContent : .iosEditNeedsWords)
    case .removedPhoto: return language.text(.iosEditRemovedPhoto)
    case .full: return language.text(.iosStoreRemoveAttachmentFirst)
    case .photosFull: return language.text(.iosEditPhotosFull)
    case .previewUnavailable: return language.text(.iosEditPhotoRetained)
    case .onePhotoLeft: return language.text(.iosEditOnePhotoLeft)
    }
  }
  @ViewBuilder private func guidance(_ value: EditHint) -> some View {
    HStack(alignment: .center, spacing: 10) {
      Text(editHintLabel(value))
        .font(.caption).foregroundStyle(.secondary)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("record-edit-guidance")
      if let photo = photoToRestore {
        Button {
          removedPhotos.remove(photo.id)
          lastRemovedPhoto = nil
          checkpoint(immediate: true)
        } label: {
          Label(language.text(.iosEditRestorePhoto), systemImage: "arrow.uturn.backward")
            .frame(minWidth: 44, minHeight: 44)
        }.accessibilityIdentifier("record-edit-restore-photo")
      } else if value == .empty, OriginalText.validate(base.text) != nil {
        Button {
          draft = base.text
          checkpoint(immediate: true)
        } label: {
          Text(language.text(.iosEditRestoreText)).frame(minWidth: 44, minHeight: 44)
        }.accessibilityIdentifier("record-edit-restore-text")
      }
    }
    .font(.footnote.weight(.medium)).buttonStyle(.plain).foregroundStyle(liveGreen)
    .disabled(saving || importing || closing || loadingLatest)
    .transition(reduceMotion ? .identity : .opacity)
  }

  @ViewBuilder private var attachmentRail: some View {
    if let owner, isCurrent, !attachments.isEmpty || !addedMedia.isEmpty {
      if let audio = attachments.first(where: { $0.mimeType?.hasPrefix("audio/") == true }) {
        if base.version == 0, let media = store.pending.first(where: { $0.localRecord.id == base.id })?.localMedia {
          LocalVoicePlayer(store: store, media: media).padding(.horizontal, 20)
        } else {
          NoteRecordingPlayer(store: store, recordID: base.id, pending: nil, asset: audio,
            duration: base.meta?.audioDurationSeconds, owner: owner, client: store.client, readAttempt: .constant(0))
            .id(store.writingSessionID).frame(minHeight: 58).padding(.horizontal, 20)
        }
      }
      if attachments.count > 1 || !base.hasOriginalAudio || !addedMedia.isEmpty {
      RecordAttachmentRail {
        ForEach(Array(photos.enumerated()), id: \.element.id) { index, photo in
          LiveImagePreview(client: store.client, identity: owner, asset: photo, height: 60,
            compact: true, cropsThumbnail: true, opensViewer: true, allowsRetry: true,
            onFailure: { missingPreviews.insert(photo.id) }, onLoaded: { missingPreviews.remove(photo.id) })
            .frame(width: 78, height: 60)
            .accessibilityIdentifier("record-edit-photo-" + photo.id)
            .overlay(alignment: .topTrailing) {
              RecordAttachmentRemove(label: language.text(.iosRemovePhotoNumber).replacingOccurrences(of: "{number}", with: String(index + 1))) {
                removedPhotos.insert(photo.id)
                lastRemovedPhoto = photo.id
                checkpoint(immediate: true)
              }
                .disabled(saving || importing)
            }
        }
        ForEach(attachments.filter { !$0.isImage && $0.id != attachments.first(where: { $0.mimeType?.hasPrefix("audio/") == true })?.id }) { asset in
          RecordAttachmentName(filename: asset.filename ?? language.text(.iosAttachOriginalFile),
            kind: asset.mimeType?.hasPrefix("video/") == true ? "video" : "file")
        }
        ForEach(addedMedia) { media in
          Group {
            if media.kind == "image" {
              ChatLocalImage(store: store, media: media, height: 60, opensViewer: !importing && !saving)
                .frame(width: 78, height: 60)
            } else {
              RecordAttachmentName(filename: media.filename, kind: media.kind)
            }
          }.overlay(alignment: .topTrailing) {
            RecordAttachmentRemove(label: language.text(.iosRemoveNamed).replacingOccurrences(of: "{name}", with: media.filename)) {
              addedMedia.removeAll { $0.id == media.id }
              checkpoint(retiring: [media], immediate: true)
            }.disabled(saving || importing)
          }
        }
      }
      }
    }
  }

  private func writingContent(height: CGFloat) -> some View {
    MarkdownEditor(text: Binding(get: { draft }, set: { next in
      guard ready, isCurrent, !closing, !saving, !draft.utf8.elementsEqual(next.utf8) else { return }
      draft = next
      if failure == "A record can have at most 200 tags." { failure = nil }
      checkpoint()
    }), focused: $focused, control: editorControl, tagTint: liveVoiceTint,
      tagCatalog: tagCatalog,
      accessibilityName: language.text(.iosEditOriginalRecord), accessibilityID: "record-edit-draft")
      .padding(.horizontal, 4)
      .frame(height: max(88, height - 16))
      .padding(.horizontal, 20).padding(.vertical, 8)
      .disabled(!ready || closing || saving || loadingLatest)
  }

  private func prepareAttachments(_ load: @escaping @MainActor () async -> Int) {
    guard canAppend, !saving, !importing else { return }
    importing = true; importError = nil; focused = false
    importTask = Task {
      let failed = await load()
      guard !Task.isCancelled, isCurrent else { return }
      importing = false; focused = true
      if failed > 0 { importError = failed == 1 ? language.text(.iosAttachmentAddFailedOne) : language.text(.iosAttachmentAddFailedMany).replacingOccurrences(of: "{count}", with: String(failed)) }
    }
  }

  private func restoreEditor() async {
    guard let slot, isCurrent, !ready else { return }
    do {
      registration.register(store, slot: slot, editor: editorID, session: editorSession)
      let saved = try await store.openEditorDraft(in: slot, editor: editorID, sessionID: editorSession)
      guard isCurrent, !Task.isCancelled, !closing else { return }
      if let saved {
        let current = store.recordForEditing(record)
        base = saved.base
        draft = saved.text
        captionAssetID = saved.captionAssetID
        removedPhotos = saved.removedImages
        addedMedia = saved.additions
        requestID = saved.operation
        recovered = true
        if !saved.sameBasis(as: current), !store.pendingTextEditNeedsComparison(current) {
          latest = current
          comparing = true
        }
      }
      ready = true
    } catch is CancellationError { return }
    catch { if isCurrent { readFailed = true } }
  }

  private func checkpoint(retiring: [ChatMediaDraft] = [], immediate: Bool = false) {
    guard ready, !closing, !saving, isCurrent, let slot else { return }
    requestID = UUID()
    let value = changed ? RecordEditDraft(slot: slot, base: base, text: draft, removedImages: removedPhotos,
      additions: addedMedia, operation: requestID, captionAssetID: captionAssetID) : nil
    guard let write = store.checkpointEditorDraft(value, in: slot, editor: editorID, sessionID: editorSession,
      retiring: retiring, immediate: immediate) else { return }
    let ticket = requestID
    Task {
      let success = await write.value
      if isCurrent, !closing, ticket == requestID, !write.isCancelled { checkpointFailed = !success }
    }
  }

  private func closeEditor(afterSave: Bool = false) {
    importTask?.cancel()
    guard !closing else { return }
    guard isCurrent, ready, let slot else { dismiss(); return }
    closing = true
    if afterSave, store.finishAcceptedEditor(in: slot, editor: editorID, sessionID: editorSession,
      operation: requestID, retiring: addedMedia) { dismiss(); return }
    guard let clearing = store.checkpointEditorDraft(nil, in: slot, editor: editorID, sessionID: editorSession,
      retiring: addedMedia, immediate: true) else { dismiss(); return }
    Task {
      if await clearing.value || !isCurrent {
        store.closeEditorSession(in: slot, editor: editorID, sessionID: editorSession)
        dismiss()
      }
      else { closing = false; checkpointFailed = true }
    }
  }

  private func addAttachment(_ url: URL) async throws {
    guard canAppend, let owner, !Task.isCancelled, remainingAttachments > 0 else { throw CancellationError() }
    let mime = (try? url.resourceValues(forKeys: [.contentTypeKey]).contentType?.preferredMIMEType) ?? "application/octet-stream"
    if mime.hasPrefix("image/"), remainingPhotos == 0 { throw ChatMediaError.unsupported }
    let media = try await store.stageEditAttachment(url, mime: mime, owner: owner, sessionID: editorSession)
    guard !Task.isCancelled, isCurrent,
      !attachments.contains(where: { $0.sha256 == media.sha256 }),
      !addedMedia.contains(where: { $0.sha256 == media.sha256 }) else {
      await store.releaseEditAttachments([media], owner: owner)
      throw ChatMediaError.unsupported
    }
    addedMedia.append(media)
    checkpoint(immediate: true)
  }

  private func showComparison() {
    guard isCurrent, !saving, !importing, !loadingLatest else { return }
    guard let final = editorControl.finishInput(fallback: draft) else {
      failure = language.text(.iosChangesNotSaved); return
    }
    if !draft.utf8.elementsEqual(final.utf8) { draft = final; checkpoint(immediate: true) }
    presentComparison()
  }

  private func presentComparison() {
    focused = false
    originalCheckMessage = nil
    let snapshot = store.noteEditComparison(base)
    review = snapshot; latest = nil; proposal = nil; showingBase = false
    omittedAdditions.removeAll()
    if snapshot?.unavailable == true { comparing = true; return }
    guard store.client != nil else {
      failure = language.text(.iosLatestLoadFailed)
      comparing = snapshot != nil
      return
    }
    loadingLatest = true
    Task {
      defer { loadingLatest = false }
      do {
        let loaded = try await store.readRecordForDisplay(record.id, epoch: editorSession).record
        guard isCurrent, loaded.id == base.id else { return }
        showComparedVersion(loaded)
        comparing = true
      } catch {
        guard isCurrent else { return }
        review = store.noteEditComparison(base)
        failure = language.text(.iosLatestLoadFailed)
        // Reviewing or copying local text never requires a new remote read.
        comparing = review != nil
      }
    }
  }

  private func checkForOriginal() {
    guard !saving, !loadingLatest, isCurrent, comparing else { return }
    loadingLatest = true
    originalCheckMessage = nil
    Task {
      defer { loadingLatest = false }
      do {
        let loaded = try await store.reloadMissingOriginal(base, sessionID: editorSession)
        guard isCurrent, comparing else { return }
        review = store.noteEditComparison(base)
        showComparedVersion(loaded)
      } catch {
        guard isCurrent, comparing else { return }
        originalCheckMessage = (error as? ServiceRequestError)?.status == 404 ? .iosOriginalStillMissing : .iosLatestLoadFailed
      }
    }
  }

  private var newerVersion: ServiceRecord? {
    guard let latest else { return nil }
    return store.newerNoteForComparison(than: latest)
  }

  private func showComparedVersion(_ loaded: ServiceRecord) {
    guard isCurrent, loaded.id == base.id, !store.searchDeletedRecordIDs.contains(loaded.id) else { return }
    latest = loaded
    proposal = nil
    failure = nil
    if let review, review.canCopyText, loaded.kind == "text", loaded.assets?.isEmpty != false, addedMedia.isEmpty {
      proposal = NoteEditComparison.proposal(base: review.base, local: draft, latest: loaded.text)
    }
  }

  private func resolveComparison(copy: Bool) {
    guard !saving, isCurrent else { return }
    guard copy || (newerVersion == nil && !store.searchDeletedRecordIDs.contains(base.id)) else { return }
    savingSeparateNote = copy
    saving = true
    Task {
      let saved: Bool
      if copy {
        saved = await store.keepDraftAsSeparateNote(base, text: draft, sessionID: editorSession, requestID: requestID)
      } else if let latest {
        saved = await store.rebasePendingText(base, after: latest, text: draft,
          removingImages: removedPhotos, addingMedia: addedMedia, omittingAdditions: omittedAdditions,
          sessionID: editorSession, requestID: requestID)
      } else { saved = false }
      saving = false
      comparing = false
      if saved { closeEditor(afterSave: true) }
      else { failure = store.error ?? language.text(.iosChangesNotSaved) }
    }
  }

  private var editStatus: some View {
    let conflict = store.pendingTextEditNeedsComparison(base)
    return VStack(alignment: .leading, spacing: 4) {
      if readFailed || checkpointFailed {
        Text(language.text(readFailed ? .iosEditRecoveryFailed : .iosEditCheckpointFailed))
          .font(.footnote).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("record-checkpoint-error")
      } else if recovered && changed {
        Label(language.text(.iosEditRecovered), systemImage: "clock.arrow.circlepath")
          .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("record-edit-recovered")
      }
      if ready, !conflict, failure == nil, !readFailed, !checkpointFailed, let hint = editHint {
        guidance(hint)
      } else if !recovered, !readFailed, !checkpointFailed, !conflict, failure == nil,
        captionAssetID != nil || (base.version == 0 && base.hasOriginalAudio &&
        store.pending.contains(where: { $0.recordID == base.id && $0.canWriteAudioCaption })) {
        Text(language.text(.iosVoiceCaptionSeparate))
          .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("record-caption-explanation")
      }
      if let failure {
        Text(language.workspaceMessageText(failure)).font(.footnote).foregroundStyle(.red)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("record-edit-error")
      }
      if conflict || (failure != nil && failure != "A record can have at most 200 tags.") {
        Button(action: showComparison) {
          Label(language.text(loadingLatest ? .iosLoadingLatestVersion : (conflict ? .iosCompareVersions : .iosCompareLatestVersion)),
            systemImage: "rectangle.on.rectangle")
            .font(.subheadline.weight(.medium)).frame(minHeight: 44)
        }.disabled(loadingLatest || saving || importing)
          .accessibilityIdentifier("record-compare-versions")
      }
    }.padding(.horizontal, 20).padding(.top, failure == nil ? 0 : 8)
  }

  private func reviewTitle(_ title: String) -> some View {
    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
      .accessibilityAddTraits(.isHeader)
  }

  @ViewBuilder private var reviewContent: some View {
    if let rejected = review?.rejectedTagsText {
      Label(language.text(.iosStoreTagLimit), systemImage: "tag").font(.subheadline.weight(.medium))
        .fixedSize(horizontal: false, vertical: true)
      if !rejected.utf8.elementsEqual(draft.utf8) {
        Text(rejected).textSelection(.enabled).accessibilityIdentifier("record-review-rejected-tags")
      }
    }
    if let latest {
      VStack(alignment: .leading, spacing: 8) {
        reviewTitle(language.text(newerVersion == nil ? .iosLatestVersion : .iosComparedVersion)
          .replacingOccurrences(of: "{version}", with: String(latest.version)))
          .accessibilityFocused($focusComparisonHeading)
          .id("compared-note-heading")
        Text(latest.text).textSelection(.enabled).accessibilityIdentifier("record-review-latest")
        if let words = latest.editableTranscript {
          Text(language.text(.iosFromAudio)).font(.caption).foregroundStyle(.secondary)
          Text(words).textSelection(.enabled)
        }
        RecordPhotoGroup(client: store.client, identity: owner, assets: (latest.assets ?? []).filter(\.isImage),
          recordID: latest.id)
      }
    } else {
      Text(language.text(originalCheckMessage ?? (review?.unavailable == true ? .iosRemoteOriginalMissing : .iosLatestLoadFailed)))
        .font(.subheadline).foregroundStyle(.secondary)
      if review?.unavailable == true {
        Button(action: checkForOriginal) {
          Label(language.text(loadingLatest ? .iosLoadingLatestVersion : .iosCheckForOriginal), systemImage: "arrow.clockwise")
            .frame(minHeight: 44, alignment: .leading)
        }.disabled(loadingLatest || saving).accessibilityIdentifier("record-review-check-original")
      }
    }
    Divider()
    VStack(alignment: .leading, spacing: 8) {
      reviewTitle(language.text(.agentYourDraft))
      if review == nil, let latest, draft.utf8.elementsEqual(base.text.utf8),
        !draft.utf8.elementsEqual(latest.text.utf8) {
        Label(language.text(.iosKeepLatestWords), systemImage: "text.alignleft")
          .font(.subheadline).foregroundStyle(.secondary)
          .accessibilityIdentifier("record-review-keeps-words")
      } else {
        Text(draft).textSelection(.enabled).accessibilityIdentifier("record-review-local")
      }
      if let words = base.editableTranscript {
        Text(language.text(.iosCorrectedFromAudio)).font(.caption).foregroundStyle(.secondary)
        Text(words).textSelection(.enabled)
      }
      if review?.unavailable != true {
        let pending = store.reviewableAdditions(base).filter { !removedPhotos.contains($0.previewAsset.id) }
        let previews = Set(pending.map { $0.previewAsset.id })
        RecordPhotoGroup(client: store.client, identity: owner, assets: photos.filter { !previews.contains($0.id) }, recordID: base.id)
        if !pending.isEmpty { pendingFiles(pending) }
      }
      ForEach(addedMedia) { media in
        Label(media.filename, systemImage: media.kind == "image" ? "photo" : "paperclip")
          .font(.caption).lineLimit(2)
      }
    }
    if let review, !review.base.isEmpty {
      VStack(alignment: .leading, spacing: 4) {
        Button { showingBase.toggle() } label: {
          HStack(spacing: 8) {
            Text(language.text(.iosBeforeEdits)).font(.subheadline.weight(.semibold))
              .multilineTextAlignment(.leading)
            Spacer(minLength: 4)
            Image(systemName: "chevron.forward").font(.caption.weight(.semibold))
              .rotationEffect(.degrees(showingBase ? 90 : 0)).accessibilityHidden(true)
          }.foregroundStyle(liveVoiceTint).frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
        }.buttonStyle(TormiePressStyle())
          .accessibilityValue(language.text(showingBase ? .iosExpanded : .iosCollapsed))
          .accessibilityIdentifier("record-review-show-base")
        if showingBase {
          Text(review.base).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 8)
            .accessibilityIdentifier("record-review-base")
            .transition(reduceMotion ? .identity : .opacity)
        }
      }
    }
    if let proposal, newerVersion == nil {
      VStack(alignment: .leading, spacing: 10) {
        reviewTitle(language.text(.iosCombinedDraft))
        Text(proposal).textSelection(.enabled).accessibilityIdentifier("record-review-proposal")
        Button(language.text(.iosEditCombinedDraft)) {
          draft = proposal
          checkpoint()
          failure = nil; comparing = false; focused = true
        }.frame(minHeight: 44).accessibilityIdentifier("record-review-merge")
      }.frame(maxWidth: .infinity, alignment: .leading)
        .padding(16).background(liveGreen.opacity(0.07), in: RoundedRectangle(cornerRadius: 16))
    }
  }

  private func pendingFiles(_ files: [ChatMediaDraft]) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      reviewTitle(language.text(.iosIncludePendingFiles))
      Text(language.text(.iosOmitPendingFilesHint))
        .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      ForEach(files) { file in
        let id = file.previewAsset.id
        let include = !omittedAdditions.contains(id)
        HStack(spacing: 12) {
          if file.kind == "image" {
            ChatLocalImage(store: store, media: file, height: 46, opensViewer: !saving)
              .frame(width: 52, height: 46).clipShape(RoundedRectangle(cornerRadius: 9))
          }
          Button {
            if include { omittedAdditions.insert(id) } else { omittedAdditions.remove(id) }
          } label: {
            HStack(spacing: 10) {
              if file.kind != "image" {
                Image(systemName: file.kind == "audio" ? "waveform" : file.kind == "video" ? "film" : "doc")
                  .foregroundStyle(.secondary).frame(width: 26)
              }
              Text(file.filename).font(.subheadline).lineLimit(2).truncationMode(.middle)
                .multilineTextAlignment(.leading).foregroundStyle(include ? Color.primary : Color.secondary)
              Spacer(minLength: 2)
              Image(systemName: include ? "checkmark.circle.fill" : "circle").font(.title3)
                .foregroundStyle(include ? liveVoiceTint : Color.secondary).accessibilityHidden(true)
            }.frame(minHeight: 46).contentShape(Rectangle())
          }
          .buttonStyle(TormiePressStyle()).disabled(saving || latest == nil)
          .accessibilityLabel(file.filename)
          .accessibilityAddTraits(include ? .isSelected : [])
          .accessibilityIdentifier("record-review-include-" + id)
        }.animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: include)
      }
    }
  }

  private func reviewButton(_ title: InterfaceMessage, primary: Bool = true, copy: Bool = false,
    action: @escaping () -> Void) -> some View {
    let waiting = saving && savingSeparateNote == copy
    let ink = primary ? Color(uiColor: .systemBackground) : liveGreen
    return Button(action: action) {
      Text(language.text(title))
        .font(.body.weight(primary ? .semibold : .medium))
        .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        .opacity(waiting ? 0 : 1)
        .padding(.horizontal, 16).padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: 48)
        .foregroundStyle(ink)
        .background(primary ? liveGreen : Color.clear, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .contentShape(Rectangle())
        .overlay { if waiting { ProgressView().tint(ink).accessibilityHidden(true) } }
    }.buttonStyle(TormiePressStyle())
      .accessibilityLabel(language.text(waiting ? .captureSaving : title))
  }

  @ViewBuilder private var reviewActions: some View {
    if let newerVersion {
      Text(language.text(.iosNewComparisonAvailable))
        .font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      reviewButton(.iosCompareLatestVersion) {
        showComparedVersion(newerVersion)
      }.accessibilityIdentifier("record-review-newer")
    } else if let latest {
      Text(language.text(review == nil ? .iosReviewInEditor : .iosReviewLatestBeforeSaving))
        .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 4)
      if review != nil {
        reviewButton(.iosSyncEditsAfter) { resolveComparison(copy: false) }
          .accessibilityIdentifier("record-review-confirm")
      } else {
        reviewButton(.iosUseDraftNextVersion) {
          let writesCaption = captionAssetID != nil || (base.kind == "audio" && !base.bodyIsDerivedTranscript &&
            !draft.utf8.elementsEqual(base.text.utf8))
          if writesCaption && latest.bodyIsDerivedTranscript {
            guard let source = latest.captionSource(from: base, existing: captionAssetID) else {
              failure = language.text(.iosCaptionRecordingChanged)
              comparing = false
              return
            }
            captionAssetID = source
          } else {
            captionAssetID = nil
          }
          let selected = (base.assets ?? []).filter { removedPhotos.contains($0.id) }
          removedPhotos = Set((latest.assets ?? []).filter { photo in
            photo.isImage && selected.contains { $0.id == photo.id || (base.version == 0 && $0.representsSameUpload(as: photo)) }
          }.map(\.id))
          if !writesCaption { draft = RecordEditDraft.reviewedBody(draft, from: base, on: latest) }
          base = latest; failure = nil; comparing = false
          checkpoint(immediate: true)
        }.accessibilityIdentifier("record-review-use-draft")
      }
    }
    if review?.canCopyText == true && addedMedia.isEmpty && removedPhotos.isEmpty {
      reviewButton(.iosKeepTextAsCopy, primary: latest == nil, copy: true) { resolveComparison(copy: true) }
        .accessibilityIdentifier("record-review-copy")
    }
  }

  private var comparisonSheet: some View {
    NavigationStack {
      ScrollViewReader { proxy in
        ScrollView {
          if isCurrent {
            VStack(alignment: .leading, spacing: 18) {
              reviewContent
              Divider()
              VStack(alignment: .leading, spacing: 8) { reviewActions }.disabled(loadingLatest)
            }.disabled(saving).frame(maxWidth: 608, alignment: .leading).padding(20)
              .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: showingBase)
          }
        }
        .onChange(of: latest) { _, next in
          guard next != nil else { return }
          withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) {
            proxy.scrollTo("compared-note-heading", anchor: .top)
          }
          focusComparisonHeading = true
        }
        .onChange(of: store.searchDeletedRecordIDs.contains(base.id)) { _, unavailable in
          if unavailable {
            latest = nil; proposal = nil; originalCheckMessage = .iosOriginalStillMissing
            review = store.noteEditComparison(base)
          }
        }
      }.navigationTitle(language.text(.iosCompareVersions)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(language.text(.libraryBack)) { comparing = false }.disabled(saving)
              .accessibilityIdentifier("record-review-back")
          }
        }
    }.tint(liveGreen).interactiveDismissDisabled(saving)
  }

  var body: some View {
    // A pending conflict has its own recovery path for the user's local text.
    // Never display a revoked server snapshot while the sheet animates out.
    let withdrawn = record.version > 0 && store.searchDeletedRecordIDs.contains(record.id)
    return Group {
      if withdrawn { Color.clear } else { editorContent }
    }
    .onChange(of: withdrawn, initial: true) { _, revoked in
      guard revoked else { return }
      importTask?.cancel()
      // Do not use closeEditor(), which would discard the personal draft.
      if changed { checkpoint(immediate: true) }
      dismiss()
    }
  }

  private var editorContent: some View {
    NavigationStack {
      RecordWritingSurface { height in
        writingContent(height: height)
      } toolbar: {
        attachmentRail
        if importing { ProgressView(language.text(.iosPreparingAttachments)).font(.footnote).padding(.horizontal, 20).padding(.top, 6) }
        if let importError { Text(importError).font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 20).padding(.top, 6) }
        NoteSizeNotice(text: draft, control: editorControl).padding(.horizontal, 20)
        editStatus
        RecordWritingToolbar(control: editorControl, tagCatalog: tagCatalog) {
          RecordAttachmentTool(symbol: "photo", label: language.text(.iosInsertImage), identifier: "record-insert-image") {
            focused = false; choosePhoto = true
          }.disabled(!canAppend || remainingPhotos == 0)
          RecordAttachmentTool(symbol: "paperclip", label: language.text(.iosInsertFile), identifier: "record-attach") {
            focused = false; chooseFile = true
          }.disabled(!canAppend || remainingAttachments == 0)
          if base.version == 0 && !canAppend {
            Text(language.text(.notesOnThisDevice)).font(.caption).foregroundStyle(.secondary).padding(.leading, 8)
              .accessibilityHint(language.text(.iosMoreAttachmentsAfterSync))
          }
        }.disabled(!ready || closing || saving || importing)
      }
      .navigationTitle(language.text(.iosCardEditRecord)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(language.text(.iosCancel)) { if changed || importing { confirmDiscard = true } else { closeEditor() } }
              .disabled(saving || closing)
          }
          ToolbarItem(placement: .confirmationAction) {
            Button {
              guard ready, !closing, !saving, !importing, !loadingLatest, isCurrent else { return }
              guard let final = editorControl.finishInput(fallback: draft) else {
                failure = language.text(.iosChangesNotSaved)
                return
              }
              if !draft.utf8.elementsEqual(final.utf8) { draft = final; checkpoint(immediate: true) }
              guard changed, OriginalText.canSaveEdit(final,
                hasSavedAttachment: !attachments.isEmpty || !addedMedia.isEmpty) else { return }
              if store.pendingTextEditNeedsComparison(base) { presentComparison(); return }
              let operation = requestID
              saving = true; failure = nil
              Task {
                if await store.edit(record: base, text: final, removingImages: removedPhotos,
                  addingMedia: addedMedia, requestID: operation, sessionID: editorSession,
                  captionAssetID: captionAssetID) { closeEditor(afterSave: true) }
                else { failure = store.error ?? language.text(.iosVersionSaveFailed) }
                saving = false
              }
            } label: {
              if saving { ProgressView().tint(Color(.systemBackground)) } else { Text(language.text(.iosSave)).inverseFilledLabel() }
            }.disabled(editorControl.rejectedGrowth || draft.utf8.count > OriginalText.maximumBytes ||
              !ready || closing || !isCurrent || saving || importing || loadingLatest || !changed ||
              !OriginalText.canSaveEdit(draft, hasSavedAttachment: !attachments.isEmpty || !addedMedia.isEmpty))
              .buttonStyle(.borderedProminent).tint(liveGreen)
              .keyboardShortcut(.return, modifiers: .command)
              .accessibilityIdentifier("record-edit-save")
          }
        }.alert(language.text(.iosDiscardChangesTitle), isPresented: $confirmDiscard) {
          Button(language.text(.iosDiscardChanges), role: .destructive) { closeEditor() }
          Button(language.text(.iosKeepEditing), role: .cancel) {}
        } message: {
          Text(language.text(.iosEditsNotSaved))
        }.sheet(isPresented: $comparing) { comparisonSheet }
        .photosPicker(isPresented: $choosePhoto, selection: $pickedPhotos, maxSelectionCount: max(1, remainingPhotos),
          selectionBehavior: .ordered, matching: .images, preferredItemEncoding: .current)
        .onChange(of: pickedPhotos) { _, items in
          guard !items.isEmpty else { return }
          pickedPhotos = []
          prepareAttachments {
            var failed = 0
            for item in items {
              guard !Task.isCancelled else { break }
              do {
                guard let original = try await item.loadTransferable(type: ImportedCaptureMedia.self) else { throw ChatMediaError.unsupported }
                defer { try? FileManager.default.removeItem(at: original.url.deletingLastPathComponent()) }
                try await addAttachment(original.url)
              } catch { failed += 1 }
            }
            return failed
          }
        }
        .fileImporter(isPresented: $chooseFile, allowedContentTypes: [.data], allowsMultipleSelection: false) { result in
          if case .success(let urls) = result, let url = urls.first {
            prepareAttachments {
              do { try await addAttachment(url); return 0 }
              catch { return 1 }
            }
          }
        }
        .onChange(of: store.records.first(where: { $0.id == base.id })?.version, initial: true) {
          guard isCurrent, !saving, !changed, !importing, base.version > 0, base.text.isEmpty,
            base.meta?.transcript == nil, editorControl.view?.markedTextRange == nil,
            let next = store.records.first(where: { $0.id == base.id }), next.version == base.version + 1,
            next.bodyIsDerivedTranscript, next.meta?.transcript?.edited != true,
            let assetID = next.meta?.transcript?.originalAssetID, attachments.contains(where: { $0.id == assetID })
          else { return }
          base = next; draft = next.text
        }
        .onChange(of: store.connectionOwnerEpoch) {
          importTask?.cancel()
          dismiss()
        }
        .interactiveDismissDisabled(changed || closing || saving || importing)
        .task {
          await restoreEditor()
          guard ready, isCurrent, !comparing, !closing, !Task.isCancelled else { return }
          tagCatalog = store.writingTagCatalog
          if store.pendingTextEditNeedsComparison(base) {
            // UIKit can still display the pre-restoration text until the
            // next update. Compare the recovered model without reading it back.
            presentComparison()
            return
          }
          // Focus requested while the sheet is still being presented is dropped,
          // because the editor is not in a window yet.
          try? await Task.sleep(for: .milliseconds(350))
          focused = true
        }
    }
  }
}

private struct CapturePlaceSheet: View {
  let store: WorkspaceStore
  let choose: (SelectedCapturePlace?, String?, CapturePlace?) -> Void
  let locate: () -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  @State private var query = ""
  @State private var remote: [SelectedCapturePlace] = []
  @State private var completed = ""
  @State private var searching = false
  @State private var unavailable = false
  @FocusState private var focused: Bool

  private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var canSearch: Bool { store.config?.capabilities.notePlaces == true && (2...120).contains(term.count) }

  var body: some View {
    let local = recentMatches()
    let ids = Set(local.compactMap { $0.selectedPlace?.id })
    let additional = completed == term ? remote.filter { !ids.contains($0.id) } : []
    NavigationStack {
      List {
        Section {
          TextField(language.text(.desktopPlaceNameAddress), text: $query)
            .focused($focused).autocorrectionDisabled().textContentType(.location)
          if term.isEmpty {
            Button { dismiss(); locate() } label: { Label(language.text(.desktopUseCurrentLocation), systemImage: "location") }
          }
        }
        if !local.isEmpty {
          Section(language.text(.iosRecentPlaces)) {
            ForEach(local, id: \.recentPlaceID) { context in
              Button {
                choose(context.selectedPlace, context.placeText, context.place)
                dismiss()
              } label: { placeLabel(context.savedLocationLabel ?? "", context.selectedPlace?.detail) }
            }
          }
        }
        if !additional.isEmpty {
          Section(language.text(.navPlaces)) {
            ForEach(additional.prefix(6)) { place in
              Button { choose(place, nil, nil); dismiss() } label: { placeLabel(place.label, place.detail) }
            }
          }
        }
        if !term.isEmpty {
          Section {
            if canSearch && searching { ProgressView(language.text(.desktopSearchingPlaces)) }
            else if canSearch && completed == term && additional.isEmpty && local.isEmpty {
              Text(language.text(unavailable ? .iosOnlineSearchUnavailable : .iosPlacesNoMatches)).foregroundStyle(.secondary)
            }
            Button(language.text(.desktopAddAsText)) { choose(nil, term, nil); dismiss() }.disabled(term.utf16.count > 180)
          } footer: {
            if store.config?.capabilities.notePlaces == true {
              Text(language.text(.iosPlaceSearchCredit))
            }
          }
        }
      }
      .navigationTitle(language.text(.desktopAddLocation)).navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(language.text(.iosCancel)) { dismiss() } } }
      .onAppear { focused = true }
      .task(id: term) { await lookup(term) }
    }
  }

  private func placeLabel(_ name: String, _ detail: String?) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(name).foregroundStyle(.primary)
      if let detail, !detail.isEmpty { Text(detail).font(.subheadline).foregroundStyle(.secondary) }
    }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
  }

  private func recentMatches() -> [RecordCaptureContext] {
    var seen = Set<String>()
    var matches: [RecordCaptureContext] = []
    for record in store.records.prefix(500) {
      guard let context = record.meta?.captureContext,
        context.selectedPlace != nil || context.placeText != nil || context.place != nil,
        let label = context.savedLocationLabel,
        term.isEmpty || label.localizedStandardContains(term) || context.selectedPlace?.matches(term) == true,
        seen.insert(context.recentPlaceID).inserted else { continue }
      matches.append(context)
      if matches.count == 5 { break }
    }
    return matches
  }

  private func lookup(_ text: String) async {
    searching = false
    completed = ""
    remote = []
    unavailable = false
    guard canSearch, let epoch = store.connectionOwnerEpoch else { return }
    if recentMatches().contains(where: { $0.savedLocationLabel?.localizedCaseInsensitiveCompare(text) == .orderedSame }) {
      completed = text
      return
    }
    let access = NotePlacesAccess(store: store, epoch: epoch)
    guard let client = access.client else { return }
    searching = true
    do {
      try await Task.sleep(for: .milliseconds(300))
      try access.checkCurrent()
      let response = try await client.searchNotePlaces(query: text, discover: true)
      try access.checkCurrent()
      guard text == term else { return }
      remote = response.places.map {
        SelectedCapturePlace(id: $0.id, label: $0.label, detail: $0.detail, latitude: $0.latitude,
          longitude: $0.longitude, precision: $0.precision.rawValue, aliases: $0.aliases, category: $0.category)
      }
      unavailable = response.discoveryUnavailable == true || !response.discoveryAvailable
    } catch {
      guard !Task.isCancelled, access.isCurrent, text == term else { return }
      unavailable = true
    }
    completed = text
    searching = false
  }
}

private extension RecordCaptureContext {
  var recentPlaceID: String { selectedPlace?.id ?? "label:" + (savedLocationLabel ?? "") }
}

/// A proposed note has no record ID yet. Share the native writing surface but
/// keep the approval bound to its tool request, separate from normal capture.
struct NewNoteReviewEditor: View {
  let store: WorkspaceStore
  let runID: String
  let requestID: String
  let sessionID: UUID
  let initialText: String
  @Environment(\.dismiss) private var dismiss
  @Environment(\.interfaceLanguage) private var language
  @State private var focused = false
  @State private var control = WritingEditorControl()
  @State private var tagCatalog: [String] = []
  @State private var submitting = false
  private var key: String { runID + ":" + requestID }
  private var locked: Bool { store.submittedNoteReviews[key] != nil }
  private var busy: Bool { submitting || store.toolDecisionBusy.contains(key) }
  private var current: Bool {
    store.writingSessionID == sessionID &&
      (store.discussionToolRuns[runID] ?? store.conversationToolRuns[runID])?.toolRequests?.contains { $0.id == requestID && $0.needsApproval } == true
  }
  private var draft: Binding<String> {
    Binding(get: { store.submittedNoteReviews[key] ?? store.noteReviewDrafts[key] ?? initialText },
      set: { store.keepNoteReviewDraft(runID: runID, requestID: requestID, sessionID: sessionID, text: $0) })
  }
  var body: some View {
    let text = draft.wrappedValue
    NavigationStack {
      RecordWritingSurface { height in
        MarkdownEditor(text: draft, focused: $focused, control: control,
          tagTint: liveVoiceTint, tagCatalog: tagCatalog,
          accessibilityName: language.text(.iosNoteDraft), accessibilityID: "chat-note-review-text")
          .padding(.horizontal, 4).frame(height: max(88, height - 16))
          .padding(.horizontal, 20).padding(.vertical, 8)
          .disabled(locked || busy || !current)
      } toolbar: {
        if text.utf8.count > 16_384 {
          Text(language.text(.iosNoteTooLong)).font(.footnote).foregroundStyle(.red).padding(.horizontal, 20)
        } else if locked && !busy {
          Text(language.text(.iosNoteUnknown)).font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 20)
        }
        RecordWritingToolbar(control: control, tagCatalog: tagCatalog) { EmptyView() }
          .disabled(locked || busy)
      }
      .navigationTitle(language.text(.notesNew)).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(language.text(.iosNoteClose), systemImage: "xmark") { dismiss() }
            .labelStyle(.iconOnly).disabled(busy).accessibilityIdentifier("chat-note-back")
        }
        ToolbarItem(placement: .confirmationAction) {
          Button {
            guard current, !busy else { return }
            focused = false
            submitting = true
            Task {
              defer { submitting = false }
              guard current else { return }
              await store.decideTool(runID: runID, requestID: requestID, approved: true, noteText: text)
              if !current { dismiss() }
            }
          } label: {
            if busy { ProgressView() }
            else { Text(language.text(locked ? .iosNoteRetry : .captureSave)).inverseFilledLabel() }
          }.buttonStyle(.borderedProminent).tint(liveGreen)
            .disabled(!current || busy || text.utf8.count > 16_384 || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier("chat-note-save")
        }
      }
    }
    .interactiveDismissDisabled(busy)
    .presentationBackground(Color(.systemBackground))
    .task { tagCatalog = store.writingTagCatalog; await Task.yield(); if current && !locked { focused = true } }
    .onChange(of: current) { _, active in if !active { dismiss() } }
  }
}
