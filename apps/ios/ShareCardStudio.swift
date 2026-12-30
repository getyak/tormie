import SwiftUI
import UIKit
import Photos
import PhotosUI
import AVFoundation
import UniformTypeIdentifiers

private struct ShareCardPreviewKey: Equatable {
  let draft: ShareDraft
  let options: ShareCardOptions
  let page: Int
  let photoIDs: [String]
  let stats: ServiceShareStats?
}

private enum SharePhotoResult: Sendable {
  case loaded(String, UIImage), unavailable, deadline
}

struct ShareCardStudio: View {
  let source: ShareCardDocument
  let nearby: (@MainActor () -> [ServiceRecord])?
  @State private var draft: ShareDraft
  @State private var panel: SharePanel?
  @State private var past: [ShareDraft] = []
  @State private var future: [ShareDraft] = []
  @State private var recording: ShareRecording?
  @State private var player: ShareAudition?
  @State private var loadedAudioID: String?
  @State private var audioTask: Task<Void, Never>?
  @State private var audioBusy = false
  @State private var audioError = false
  @State private var postcardPick: PhotosPickerItem?
  @State private var postcardID: String?
  @State private var pickingPhoto = false
  private var visibleSource: ShareCardDocument {
    var value = source
    if draft.edition == .voice, let id = postcardID, photos[id] != nil {
      value.images = [ServiceAsset(id:id,mimeType:"image/jpeg")]
    }
    return value
  }
  private var document: ShareCardDocument { draft.project(visibleSource, language: language, dates: options.showsDate) }
  private var editDraft: Binding<ShareDraft> {
    Binding(get: { draft }, set: { next in
      if next == draft { return }
      past = Array((past + [draft]).suffix(32)); future = []
      var updated = next
      if next.replacements != draft.replacements || next.blocks.count < draft.blocks.count || draft.blocks.contains(where: { old in !next.blocks.contains { $0.origin == old.origin } }) {
        updated.cover = ""
      }
      if !next.blocks.contains(where: { $0.origin == source.blocks.first?.origin }) {
        if next.edition == .voice { updated.edition = .continuous }
        updated.audioID = nil; updated.bins = []; player?.stop(); player = nil
      }
      draft = updated
    })
  }
  var client: ServiceClient? = nil
  var owner: WorkspaceIdentity? = nil
  var isCurrent: @MainActor () -> Bool = { true }
  @Environment(\.scenePhase) private var scenePhase
  @State private var readingLinksAvailable = false
  @State private var linkCheckFailed = false
  @State private var linkCheck = 0
  @State private var journeyStats: ServiceShareStats?
  @State private var statsStatus = "Loading statistics…"
  @State private var statsRetry = 0
  @State private var photos: [String: UIImage] = [:]
  @State private var photoLoadFinished = false
  @State private var photoRetry = 0
  @State private var preparedKey: ShareCardPreviewKey?
  @State private var previewRevision = 0
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @Environment(\.recordPhotoLoader) private var recordPhotoLoader
  @State private var options: ShareCardOptions
  @State private var layout: ShareCardLayout?
  @State private var preview: UIImage?
  @State private var page = 0
  @State private var rendering = false
  @State private var exporting = false
  @State private var error: String?
  @State private var destination: ShareCardDestination = .system
  @State private var handoffStatus: String?
  @State private var customizing = false
  @State private var export: ShareCardExport?
  @State private var exportTask: Task<Void, Never>?
  init(document: ShareCardDocument, client: ServiceClient? = nil, owner: WorkspaceIdentity? = nil,
    nearby: (@MainActor () -> [ServiceRecord])? = nil, isCurrent: @escaping @MainActor () -> Bool = { true }) {
    self.source = document; self.nearby = nearby; _draft = State(initialValue: ShareDraft.initial(document)); self.client = client; self.owner = owner; self.isCurrent = isCurrent
    var initial = ShareCardOptions.recommended(for: document)
    if let owner, let saved = UserDefaults.standard.dictionary(forKey: "tormie.share-information.v1:" + owner.storageKey) {
      if let value = saved["showsDate"] as? Bool { initial.showsDate = value }
      if let value = saved["showsTime"] as? Bool { initial.showsTime = value }
      if let value = saved["showsCount"] as? Bool { initial.showsCount = value }
      if let value = saved["showsSignature"] as? Bool { initial.showsSignature = value }
      if let value = saved["showsName"] as? Bool { initial.showsName = value }
      initial.displayName = String((saved["displayName"] as? String ?? "").prefix(40))
      if document.isNote {
        if let value = saved["showsNotes"] as? Bool { initial.showsNotes = value }
        if let value = saved["showsDays"] as? Bool { initial.showsDays = value }
      }
    }
    _options = State(initialValue: initial)
  }
  private var missingPhotos: Bool {
    options.includesImages && document.images.contains { photos[$0.id] == nil }
  }
  private var waitingForPhotos: Bool { missingPhotos && !photoLoadFinished }
  private var renderKey: ShareCardPreviewKey {
    let ids = options.includesImages ? document.images.compactMap { photos[$0.id] == nil ? nil : $0.id } : []
    var effectiveOptions = draft.settings(options)
    effectiveOptions.format = destination.format(effectiveOptions.format)
    if ids.isEmpty { effectiveOptions.includesImages = false }
    return ShareCardPreviewKey(draft: draft, options: effectiveOptions, page: page, photoIDs: ids, stats: journeyStats)
  }
  private var canExport: Bool { !pickingPhoto && draft.hasPair && (draft.edition != .voice || (!audioBusy && !draft.bins.isEmpty && recording != nil && draft.audioID == loadedAudioID)) && preview != nil && preparedKey == renderKey && !rendering && !exporting }
  private var canSaveImages: Bool { canExport && !waitingForPhotos }
  private var pageCount: Int { layout?.pages.count ?? 0 }
  private var sharesAllPagesByDefault: Bool { !document.images.isEmpty && pageCount > 1 }
  private var action: ShareCardAction {
    if draft.edition == .voice { return .shareImages }
    return destination.action(for: document, includesPhotos: options.includesImages && !document.images.isEmpty)
  }
  private var primaryTitle: String {
    if exporting { return language.text(.iosSharePreparing) }
    if draft.edition == .voice { return language.text(.shareStill) }
    switch action {
    case .shareImages: return exportTitle
    case .saveImages: return saveTitle
    case .copyText: return language.text(.shareCopyText)
    case .openThreads: return language.text(.iosShareOpenDraft)
    }
  }
  private var canPerformAction: Bool {
    if !draft.hasPair { return false }
    return switch action {
    case .shareImages: canExport
    case .saveImages: canSaveImages
    case .copyText, .openThreads: document.hasWords && !exporting
    }
  }
  private var saveTitle: String {
    if waitingForPhotos { return language.text(.iosShareWaitingPhotos) }
    if missingPhotos {
      return language.text(renderKey.photoIDs.isEmpty ? .iosShareSaveTextOnly : .iosShareSaveAvailable)
    }
    return pageCount > 1
      ? language.text(.iosShareSaveCount).replacingOccurrences(of: "{count}", with: "\(pageCount)")
      : language.text(.iosShareSaveToPhotos)
  }
  private var exportTitle: String {
    if destination != .system && pageCount > 1 {
      return missingPhotos ? language.text(.iosShareAvailablePages)
        : language.text(.iosShareCountImages).replacingOccurrences(of: "{count}", with: "\(pageCount)")
    }
    if !document.images.isEmpty {
      if renderKey.photoIDs.isEmpty, document.hasWords {
        return language.text(sharesAllPagesByDefault ? .iosShareTextOnlyPages : .iosShareTextOnlyCard)
      }
      if missingPhotos && !renderKey.photoIDs.isEmpty {
        return language.text(sharesAllPagesByDefault ? .iosShareAvailablePages : .iosShareAvailablePhotos)
      }
    }
    if sharesAllPagesByDefault {
      return language.text(.iosShareAllPages).replacingOccurrences(of: "{count}", with: "\(pageCount)")
    }
    return language.text(.shareShareImage)
  }

  var body: some View {
    NavigationStack {
      VStack(spacing: 0) {
        if source.hasContent && customizing { pinnedPreview }
        ScrollView {
        VStack(spacing: 18) {
          if source.hasContent {
            if !customizing { previewCard }
            if waitingForPhotos {
              Label {
                Text(language.text(.iosShareLoadingPhotos))
              } icon: {
                ProgressView().controlSize(.small)
              }.font(.footnote).foregroundStyle(.secondary)
                .accessibilityIdentifier("share-card-photos-loading")
            } else if missingPhotos {
              VStack(spacing: 4) {
                Text(language.text(.iosSharePhotosFailed)).font(.footnote).foregroundStyle(.secondary)
                  .accessibilityIdentifier("share-card-photos-unavailable")
                Button(language.text(.iosShareRetryPhotos)) { photoRetry += 1 }.frame(minHeight: 44)
              }
            }
            if pageCount > 1 && !customizing { pageControls }
            editionTools
            stylePicker
            Button(language.text(customizing ? .iosShareDoneCustomizing : .shareCustomize)) { customizing.toggle() }
              .font(.subheadline).foregroundStyle(.secondary).frame(minHeight: 44)
              .accessibilityIdentifier("share-card-customize")
            if customizing {
              VStack(alignment: .leading, spacing: 16) {
                HStack {
                  Text(language.text(.shareFont)); Spacer()
                  Picker(language.text(.shareFont), selection: $options.font) {
                    ForEach(ShareCardFont.allCases) { Text($0.localizedTitle(language: language)).tag($0) }
                  }.labelsHidden()
                }.frame(minHeight: 44)
                HStack {
                  Text(language.text(.shareAlignment)); Spacer()
                  Picker(language.text(.shareAlignment), selection: $options.alignment) {
                    ForEach(ShareCardAlignment.allCases) { Text($0.localizedTitle(language: language)).tag($0) }
                  }.pickerStyle(.segmented).labelsHidden().accessibilityLabel(language.text(.shareAlignment))
                }.frame(minHeight: 44)
                HStack {
                  Text(language.text(.shareFormat)); Spacer()
                  Picker(language.text(.shareFormat), selection: $options.format) {
                    ForEach(ShareCardFormat.allCases) { format in
                      Text(format == .auto && destination != .system
                        ? language.text(.iosShareRecommended)
                        : format.localizedTitle(language: language)).tag(format)
                    }
                  }.pickerStyle(.menu).labelsHidden().accessibilityIdentifier("share-card-format")
                }.frame(minHeight: 44)
                Toggle(language.text(.shareAutoTextSize), isOn: Binding(get: { options.textSize == 0 }, set: { options.textSize = $0 ? 0 : options.resolvedTextSize(for: document) })).frame(minHeight: 44)
                HStack {
                  Text(language.text(.shareTextSize)).font(.subheadline)
                  Slider(value: Binding(get: { options.resolvedTextSize(for: document) }, set: { options.textSize = $0 }), in: 32...72, step: 2).accessibilityLabel(language.text(.iosShareCardTextSize))
                }
                if !document.images.isEmpty { Toggle(language.text(.shareIncludePhotos), isOn: $options.includesImages).frame(minHeight: 44) }
                if !draft.anonymous {
                  VStack(alignment: .leading, spacing: 0) {
                  Text(language.text(.shareInformation)).font(.caption).foregroundStyle(.secondary)
                  if document.title != "Library entry" { Toggle(language.text(.shareRecordDate), isOn: $options.showsDate).frame(minHeight: 44) }
                  Toggle(language.text(.shareTormieSignature), isOn: $options.showsSignature).frame(minHeight: 44)
                  if document.title != "Library entry" { Toggle(language.text(.shareRecordTime), isOn: $options.showsTime).frame(minHeight: 44) }
                  if let place = document.locationLabel, !place.isEmpty {
                    Toggle(language.text(.shareIncludeLocation), isOn: $options.showsLocation)
                      .frame(minHeight: 44).accessibilityIdentifier("share-card-include-location")
                  }
                  Toggle(language.text(.shareSelectionCount), isOn: $options.showsCount).frame(minHeight: 44)
                  if document.isNote {
                    Toggle(language.text(.shareTotalNotes), isOn: $options.showsNotes).frame(minHeight: 44)
                    Toggle(language.text(.shareDaysOfNotes), isOn: $options.showsDays).frame(minHeight: 44)
                    Text(language.text(.shareCalendarDaysHint)).font(.footnote).foregroundStyle(.secondary)
                    if journeyStats == nil { Text(language.shareCardMessage(statsStatus)).font(.footnote).foregroundStyle(.secondary) }
                    if journeyStats == nil { Button(language.text(.shareRetryStats)) { statsRetry += 1 }.frame(minHeight: 44) }
                  }
                  Toggle(language.text(.shareShowName), isOn: $options.showsName).frame(minHeight: 44)
                  if options.showsName {
                    TextField(language.text(.shareDisplayName), text: $options.displayName).textFieldStyle(.roundedBorder).accessibilityLabel(language.text(.shareDisplayName))
                  }
                  if document.title != "Library entry" {
                    Text(language.text(.shareOnlyEnabledInfo))
                      .font(.footnote).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                  }
                }
              }
              }.padding(.top, 8)
            }
            if let error {
              Text(language.shareCardMessage(error)).font(.footnote).foregroundStyle(.red).accessibilityAddTraits(.updatesFrequently)
              Button(language.text(.shareRetryPreview)) { Task { await updatePreview() } }.frame(minHeight: 44)
            }
          } else {
            VStack(spacing: 12) {
              Text(language.text(.iosShareNoContent)).font(.headline)
              Text(language.text(.iosShareNoContentHint)).foregroundStyle(.secondary)
            }.padding(.vertical, 48)
          }
        }.padding(20).frame(maxWidth: 640).frame(maxWidth: .infinity).disabled(exporting)
          .animation(.snappy, value: customizing)
        }.accessibilityIdentifier("share-card-content")
      }.background(studioBackground)
        .navigationTitle(language.text(.shareTitle)).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(language.text(.shareDone)) { dismiss() } }
        }
        .safeAreaInset(edge: .bottom) {
          if source.hasContent {
            shareControls
          }
        }
    }
    .tint(liveGreen)
    .onChange(of: options) { _, next in
      guard isCurrent(), let owner else { return }
      let key = "tormie.share-information.v1:" + owner.storageKey
      var saved = UserDefaults.standard.dictionary(forKey: key) ?? [:]
      saved.merge(["showsDate": next.showsDate, "showsTime": next.showsTime, "showsCount": next.showsCount,
        "showsSignature": next.showsSignature, "showsName": next.showsName, "displayName": String(next.displayName.prefix(40))]) { _, new in new }
      if document.isNote { saved["showsNotes"] = next.showsNotes; saved["showsDays"] = next.showsDays }
      UserDefaults.standard.set(saved, forKey: key)
    }
    .task(id: statsRetry) { await loadStatistics() }
    .task(id: linkCheck) { await checkReadingLinks() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { linkCheck += 1 }
    }
    .task(id: photoRetry) { await loadPhotos() }
    .task(id: renderKey) { await updatePreview() }
    .sheet(item: $export) { payload in
      ShareCardActivity(payload: payload) { message in
        guard export == nil || export?.id == payload.id else { return }
        export = nil
        if isCurrent(), let message { handoffStatus = message }
      }
    }
    .sheet(item: $panel) { target in
      if isCurrent() {
        switch target {
        case .compose, .privacy:
          ShareDraftEditor(draft: editDraft, source: visibleSource, photos: photos, isCurrent: isCurrent, privacy: target == .privacy)
        case .preview:
          if let layout { ShareReader(layout: layout, page: $page) }
        case .notes:
          ShareNotePicker(notes: nearby?() ?? [], originalID: source.blocks.first?.origin, draft: editDraft,isCurrent: isCurrent)
        case .links:
          if let client,let owner { ShareReadingLinks(words:document.copyText,client:client,owner:owner,isCurrent:isCurrent) }
        }
      }
    }
    .onChange(of:draft.edition) { _,mode in
      player?.stop(); player = nil; page = 0
      if mode != .voice { clearPostcard() }
    }
    .task(id: postcardPick) { await loadPostcard() }
    .onDisappear { exportTask?.cancel(); audioTask?.cancel(); player?.stop() }
  }
  private var shareControls: some View {
    VStack(spacing: 8) {
      if let handoffStatus {
        Text(language.shareCardMessage(handoffStatus)).font(.footnote).foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityAddTraits(.updatesFrequently)
      }
      if destination == .wechat && document.hasWords {
        Button(action: copyText) {
          Label(language.text(.iosShareCopyAsQuote), systemImage: "quote.bubble")
            .font(.subheadline).frame(minHeight: 44, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }
          .disabled(exporting)
      }
      HStack(spacing: 12) {
        Menu {
          Picker(language.text(.iosShareDestination), selection: $destination) {
            ForEach(ShareCardDestination.allCases) { target in
              Text(target.localizedTitle(language: language)).tag(target)
            }
          }
          .pickerStyle(.inline)
          Section {
            if document.hasWords && destination != .wechat && action != .copyText {
              Button(language.text(.iosShareCopyTextTitle), systemImage: "doc.on.doc") { copyText() }
            }
            if action != .shareImages {
              Button(language.text(.iosShareShareImages), systemImage: "square.and.arrow.up") { prepareExport(all: true) }
                .disabled(!canExport)
            }
            if destination == .wechat || destination == .threads {
              Button(saveTitle, systemImage: "arrow.down.to.line") {
                prepareExport(all: true, saveToPhotos: true)
              }.disabled(!canSaveImages)
            }
            if pageCount > 1 {
              if destination == .system && !sharesAllPagesByDefault {
                Button(language.text(.iosShareAllPages).replacingOccurrences(of: "{count}", with: "\(pageCount)"), systemImage: "square.and.arrow.up") { prepareExport(all: true) }
                  .disabled(!canExport)
              } else {
                Button(language.text(.iosShareShareThisPage), systemImage: "square.and.arrow.up") { prepareExport(all: false) }
                  .disabled(!canExport)
              }
            }
            if destination == .wechat {
              Button(language.text(.iosShareAboutWeChatQuotes), systemImage: "info.circle") {
                handoffStatus = "For a WeChat reply, touch and hold the original message in the chat, then choose Quote."
              }
            }
          }
          if readingLinksAvailable {
            Section {
              Button(language.text(.shareLinks), systemImage: "link") { panel = .links }.disabled(!draft.hasPair)
            }
          } else if document.isNote {
            Section {
              Button(language.text(.sharePublicLinksUnavailable), systemImage: "link") {}.disabled(true)
            }
            if linkCheckFailed {
              Button(language.text(.iosCardRetry) + " · " + language.text(.shareLinks), systemImage: "arrow.clockwise") { linkCheck += 1 }
            }
          }
          Section {
            Button(language.text(.sharePdf), systemImage: "doc.richtext") { additionalExport("pdf") }.disabled(!canExport)
            Button(language.text(.shareMarkdown), systemImage: "doc.plaintext") { additionalExport("md") }.disabled(!document.hasWords)
            Button(language.text(.shareShortCopy),systemImage: "text.quote") {
              if isCurrent() {
                let words = document.copyText
                UIPasteboard.general.string = String(words.prefix(140)) + (words.count > 140 ? "…" : "")
                handoffStatus = language.text(.shareCopiedSelectedText)
              }
            }.disabled(!document.hasWords)
          }
          if owner != nil {
            Button(language.text(.sharePreset),systemImage:"bookmark") { savePreset() }
            if UserDefaults.standard.data(forKey: presetKey) != nil {
              Button(language.text(.shareRestoreStyle),systemImage:"bookmark.fill") { applyPreset() }
            }
          }
        } label: {
          Label(destination.localizedTitle(language: language), systemImage: "chevron.up.chevron.down")
            .font(.subheadline.weight(.medium)).frame(minHeight: 44)
        }
        .menuOrder(.fixed)
        .accessibilityLabel(language.text(.iosShareDestination))
        .accessibilityValue(destination.localizedTitle(language: language))
        .accessibilityIdentifier("share-card-destination")
        .disabled(exporting)
        Button(action: performAction) {
          Text(primaryTitle)
            .inverseFilledLabel()
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: 44)
        }
        .buttonStyle(.borderedProminent).tint(liveGreen)
        .disabled(!canPerformAction).accessibilityIdentifier("share-card-export")
      }
    }
    .padding(.horizontal, 24).padding(.vertical, 10).background(.bar)
    .onChange(of: destination) { _, _ in
      handoffStatus = nil
      page = 0
    }
  }

  private func copyText() {
    guard isCurrent(), document.hasWords else { return }
    if destination == .system {
      UIPasteboard.general.string = document.copyText
    } else {
      let text = destination == .wechat ? document.weChatQuote : document.copyText
      UIPasteboard.general.setItems([[UTType.utf8PlainText.identifier: text]], options: [.localOnly: true])
    }
    switch destination {
    case .wechat: handoffStatus = "Quote copied. Paste it into your WeChat chat."
    case .jike: handoffStatus = "Text copied. Paste it into a new post in 即刻."
    case .xiaohongshu: handoffStatus = "Text copied. Paste it into your 小红书 post."
    default: handoffStatus = "Text copied."
    }
  }

  private func performAction() {
    guard isCurrent(), canPerformAction else { return }
    handoffStatus = nil
    switch action {
    case .shareImages:
      prepareExport(all: destination != .system || sharesAllPagesByDefault)
    case .saveImages:
      prepareExport(all: true, saveToPhotos: true)
    case .copyText:
      copyText()
    case .openThreads(let url):
      openURL(url) { accepted in
        if !accepted, isCurrent(), destination == .threads {
          handoffStatus = "Threads couldn’t open. You can still copy the text."
        }
      }
    }
  }

  private var previewCard: some View {
    ZStack {
      if let preview {
        if preview.size.height > 2000 {
          ScrollView(.vertical) { previewImage(preview) }.frame(height: 390).id(page)
        } else { previewImage(preview) }
      } else if draft.edition == .voice {
        VStack(spacing:16) {
          Image(systemName:"waveform").font(.largeTitle)
          Text(language.text(.shareVoicePending)).multilineTextAlignment(.center)
        }.font(.subheadline).foregroundStyle(.secondary).padding(32)
          .frame(maxWidth:.infinity,minHeight:200).background(Color(.systemBackground))
      } else { RoundedRectangle(cornerRadius: 4).fill(Color(.systemBackground)).aspectRatio(0.8, contentMode: .fit) }
      if rendering { ProgressView().padding(16).background(.regularMaterial, in: Capsule()) }
    }.frame(maxHeight: 390).shadow(color: .black.opacity(0.07), radius: 18, y: 8)
      .accessibilityIdentifier("share-card-preview")
      .onTapGesture { panel = .compose }
      .simultaneousGesture(DragGesture(minimumDistance: 36).onEnded { gesture in
        let delta = gesture.translation
        guard abs(delta.width) > abs(delta.height)*1.5, !rendering, pageCount > 1 else { return }
        page = min(pageCount-1,max(0,page+(delta.width < 0 ? 1 : -1)))
      })
  }
  /// Keeps the card in sight while the options below it are edited.
  private var pinnedPreview: some View {
    VStack(spacing: 8) {
      compactPreview
      if pageCount > 1 { pageControls }
    }
    .padding(.horizontal, 20).padding(.top, 10).padding(.bottom, 10)
    .background(studioBackground)
    .overlay(alignment: .bottom) { Divider() }
  }
  private var studioBackground: Color {
    colorScheme == .dark ? Color(.secondarySystemBackground) : Color(red: 0.965, green: 0.969, blue: 0.957)
  }
  private var compactPreview: some View {
    ZStack {
      if let preview {
        if preview.size.height > 2000 {
          ScrollView(.vertical) { previewImage(preview) }.frame(height: 168).id(page)
        } else { previewImage(preview) }
      } else { RoundedRectangle(cornerRadius: 4).fill(Color(.systemBackground)).aspectRatio(0.8, contentMode: .fit) }
      if rendering { ProgressView().padding(12).background(.regularMaterial, in: Capsule()) }
    }.frame(height: 168)
      .accessibilityIdentifier("share-card-preview")
  }
  private func previewImage(_ image: UIImage) -> some View {
    Image(uiImage: image).resizable().aspectRatio(contentMode: .fit)
      .accessibilityLabel(document.hasWords ? document.copyText : language.text(.iosSharePhotoCard))
      .accessibilityHint(language.text(.iosShareImagePreviewHint)
        .replacingOccurrences(of: "{page}", with: "\(page + 1)")
        .replacingOccurrences(of: "{count}", with: "\(max(1, pageCount))"))
  }
  private var pageControls: some View {
    HStack {
      Button { page -= 1 } label: { Text(language.text(.sharePrevious)).frame(width: 44, height: 44) }
        .disabled(page == 0 || rendering).accessibilityLabel(language.text(.sharePreviousPage))
      Text("\(page + 1) / \(pageCount)").font(.footnote.monospacedDigit()).frame(maxWidth: .infinity)
      Button { page += 1 } label: { Text(language.text(.shareNext)).frame(width: 44, height: 44) }
        .disabled(page + 1 >= pageCount || rendering).accessibilityLabel(language.text(.shareNextPage))
    }
  }
  private var stylePicker: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 12) {
        ForEach(recommendedStyles) { style in
          Button { options.style = style } label: {
            VStack(spacing: 10) {
              let palette = ShareCardPalette(style)
              let excerpt = document.blocks.first(where: { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
                .map { ChatMarkdown.previewText(String($0.text.prefix(240))) } ?? "Tormie"
              Text(String(excerpt.prefix(48)))
                .font(style.typography.fonts.first.map { .custom($0, fixedSize: 6.2) } ?? .system(size: 6.2))
                .lineSpacing(1).lineLimit(5).multilineTextAlignment(.leading)
                .foregroundStyle(Color(uiColor: palette.ink))
                .frame(width: 68, height: 48, alignment: .leading).clipped()
                .frame(width: 84, height: 72)
                .background(Color(uiColor: palette.paper))
                .overlay(alignment: .top) {
                  if style.typography.topEdge > 0 {
                    Rectangle().fill(Color(uiColor: palette.accent)).frame(height: 1)
                  }
                }
                .overlay { Rectangle().strokeBorder(Color.primary.opacity(0.06), lineWidth: 1) }
                .overlay { Rectangle().strokeBorder(options.style == style ? liveGreen : .clear, lineWidth: 1).padding(-4) }
                .accessibilityHidden(true)
              Text(style.localizedTitle(language: language)).font(.system(size: 11)).foregroundStyle(options.style == style ? .primary : .secondary)
            }.frame(width: 90).padding(5)
          }.buttonStyle(.plain).accessibilityLabel(language.text(.shareStyleAria).replacingOccurrences(of: "{style}", with: style.localizedTitle(language: language)))
            .accessibilityAddTraits(options.style == style ? .isSelected : [])
        }
      }
    }.scrollIndicators(.hidden)
  }
  private var recommendedStyles: [ShareCardStyle] {
    let picks: [ShareCardStyle] = !source.images.isEmpty ? [.postcard,.paper,.journal]
      : source.title == "Conversation" ? [.paper,.typewriter,.midnight]
      : source.copyText.count > 220 ? [.paper,.journal,.typewriter] : [.editorial,.terracotta,.botanical]
    return picks + ShareCardStyle.allCases.filter { !picks.contains($0) }
  }
  private var presetKey: String {
    let type = !source.audio.isEmpty ? "voice" : !source.images.isEmpty ? "photo" : !source.isNote ? "other" : source.copyText.count > 220 ? "essay" : "short"
    return "tormie.edition.v1:" + (owner?.storageKey ?? "") + ":" + type
  }
  private func savePreset() {
    guard isCurrent(), owner != nil else { return }
    let values = [options.style.rawValue,options.font.rawValue,options.alignment.rawValue,options.format.rawValue,
                  String(options.textSize),String(options.showsSignature)]
    UserDefaults.standard.set(try? JSONEncoder().encode(values), forKey:presetKey)
    handoffStatus = language.text(.sharePreset) + " ✓"
  }
  private func applyPreset() {
    guard isCurrent(), owner != nil, let data = UserDefaults.standard.data(forKey:presetKey),
      let values = try? JSONDecoder().decode([String].self,from:data), values.count == 6 else { return }
    options.style = ShareCardStyle(rawValue:values[0]) ?? .paper
    options.font = ShareCardFont(rawValue:values[1]) ?? .theme
    options.alignment = ShareCardAlignment(rawValue:values[2]) ?? .left
    options.format = ShareCardFormat(rawValue:values[3]) ?? .auto
    options.textSize = max(0,min(72,Double(values[4]) ?? 0))
    options.showsSignature = values[5] == "true"
  }
  private var editionTools: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 14) {
        Menu {
          ForEach(ShareEdition.allCases, id:\.self) { mode in
            if (mode != .poster || source.numbers.count >= 2) && (mode != .voice || !document.audio.isEmpty) && (![.collection,.compare].contains(mode) || nearby != nil) {
              Button(language.text(mode.message)) {
                audioTask?.cancel(); player?.stop(); audioBusy = false
                var next = draft; next.edition = mode
                if mode == .compare {
                  if next.blocks.count > 2 { panel = .compose; return }
                  next.sort()
                }
                editDraft.wrappedValue = next
                if (mode == .compare && !next.hasPair) || mode == .collection { panel = .notes }
              }
            }
          }
          Divider()
          Button(language.text(.shareStartOver)) {
            audioTask?.cancel(); player?.stop(); recording = nil; loadedAudioID = nil; audioBusy = false; clearPostcard()
            editDraft.wrappedValue = ShareDraft.initial(source)
          }
        } label: {
          HStack { Text(language.text(draft.edition.message)); Image(systemName:"chevron.down").font(.caption) }
            .frame(minHeight:44)
        }.accessibilityIdentifier("share-edition")
        Spacer()
        Button(language.text(.shareUndo),systemImage:"arrow.uturn.backward") {
          if let last = past.popLast() { future.append(draft); draft = last }
        }.disabled(past.isEmpty)
        Button(language.text(.shareRedo),systemImage:"arrow.uturn.forward") {
          if let next = future.popLast() { past.append(draft); draft = next }
        }.disabled(future.isEmpty)
        Button(language.text(.shareReader),systemImage:"rectangle.inset.filled.and.person.filled") { panel = .preview }.disabled(!canExport)
      }.labelStyle(.iconOnly).buttonStyle(.borderless)
      if draft.edition == .compare || draft.edition == .collection {
        Button(language.text(draft.edition == .compare ? .sharePickRecord : .shareAddRecord), systemImage:"plus") { panel = .notes }.frame(minHeight:44)
        if draft.edition == .compare && draft.hasPair {
          Picker(language.text(.shareCompare),selection:editDraft.arrangement) {
            Text(language.text(.shareStacked)).tag(ShareArrangement.stacked)
            Text(language.text(.shareColumns)).tag(ShareArrangement.columns)
            Text(language.text(.shareLetters)).tag(ShareArrangement.letters)
          }.pickerStyle(.segmented)
        }
      }
      if draft.edition == .voice { voiceControls }
      HStack {
        Button(language.text(.shareArrange),systemImage:"text.alignleft") { panel = .compose }
        Spacer()
        Button(language.text(.sharePrivacy) + (draft.risks.isEmpty ? "" : " · \(draft.risks.count)"),systemImage:"hand.raised") { panel = .privacy }
      }.frame(minHeight:44)
      if options.includesImages && document.images.count > 1 && !draft.individualPhotos {
        Button(language.text(.shareOwnPages),systemImage:"rectangle.stack") { editDraft.wrappedValue.individualPhotos = true }
          .font(.footnote)
      }
    }.font(.subheadline)
  }
  private var voiceControls: some View {
    VStack(alignment:.leading,spacing:8) {
      if audioBusy { ProgressView() }
      else if source.audio.count > 1 {
        Menu(language.text(.shareLoadVoice)) {
          ForEach(Array(source.audio.enumerated()),id:\.element.id) { index, asset in
            Button(language.text(.shareVoice) + " \(index+1)") { loadVoice(asset) }
          }
        }
      } else if recording == nil, let asset = source.audio.first {
        Button(language.text(.shareLoadVoice), systemImage:"waveform") { loadVoice(asset) }.frame(minHeight:44)
      }
      if source.images.isEmpty {
        if pickingPhoto { ProgressView() }
        else if postcardID != nil {
          Button(language.text(.shareRemoveVoicePhoto),systemImage:"minus.circle") { clearPostcard() }
        } else {
          PhotosPicker(selection:$postcardPick,matching:.images) {
            Label(language.text(.shareVoicePhoto), systemImage:"photo")
          }
        }
      }
      if let recording, draft.audioID == loadedAudioID {
        Text(language.text(.shareClipHint)).font(.footnote).foregroundStyle(.secondary)
        Stepper(language.text(.shareClipStart) + String(format:"  %.1f",draft.start), value: Binding(
          get:{ draft.start },set:{ start in trim(recording,start:start,end:min(recording.duration,start+max(0.1,draft.end-draft.start))) }),
          in:0...max(0,recording.duration-0.1),step:0.5)
        Stepper(language.text(.shareClipEnd) + String(format:"  %.1f",draft.end), value: Binding(
          get:{ draft.end },set:{ trim(recording,start:draft.start,end:$0) }),
          in:min(draft.start+0.1,recording.duration)...min(draft.start+30,recording.duration),step:0.5)
        HStack {
          Button(language.text(player == nil ? .shareListen : .shareStopAudio)) { listen(recording) }
          Spacer()
          Button(language.text(.shareMovie) + " · \(Int(ceil(draft.end-draft.start)))s") { additionalExport("mp4") }
            .disabled(!canExport || audioBusy || draft.bins.isEmpty)
        }.frame(minHeight:44)
      }
      if audioError { Text(language.text(.shareFailed)).foregroundStyle(.secondary) }
    }
  }
  private func clearPostcard() {
    if let id = postcardID { photos.removeValue(forKey:id) }
    postcardID = nil; postcardPick = nil; pickingPhoto = false
  }
  private func loadPostcard() async {
    guard let item = postcardPick, isCurrent(), draft.edition == .voice else { return }
    pickingPhoto = true
    defer { if !Task.isCancelled { pickingPhoto = false; postcardPick = nil } }
    do {
      guard let data = try await item.loadTransferable(type:Data.self), data.count <= 32*1024*1024 else { throw ShareCardError.export }
      let thumbnail = try await Task.detached(priority:.userInitiated) { try MediaPreviewDecoder.thumbnail(from:data) }.value
      guard let image = UIImage(data:thumbnail.data) else { throw ShareCardError.export }
      guard !Task.isCancelled, isCurrent(), draft.edition == .voice, postcardPick == item else { return }
      let id = UUID().uuidString
      photos[id] = image; postcardID = id; options.includesImages = true
    } catch { if !Task.isCancelled { self.error = language.text(.sharePhotoLoadFailed) } }
  }
  private func loadVoice(_ asset: ServiceAsset) {
    audioTask?.cancel(); player?.stop(); player = nil
    recording = nil; loadedAudioID = nil; draft.audioID = nil; draft.bins = []
    past = []; future = []
    guard let owner, let client, isCurrent(), !source.isLocalRecord else { audioError = true; return }
    audioBusy = true; audioError = false
    audioTask = Task {
      do {
        let url = try await client.audioPlaybackFile(asset: asset, owner: owner)
        let value: ShareRecording
        do { value = try ShareRecording(url:url) } catch { try? FileManager.default.removeItem(at:url); throw error }
        guard !Task.isCancelled,isCurrent() else { return }
        past = []; future = []; recording = value; loadedAudioID = asset.id; draft.audioID = asset.id
        trim(value,start:0,end:min(30,value.duration))
      } catch { if !Task.isCancelled { audioBusy = false; audioError = true } }
    }
  }
  private func trim(_ value: ShareRecording,start:Double,end:Double) {
    player?.stop();player = nil
    audioTask?.cancel(); audioBusy = true;audioError = false
    draft.start = start;draft.end = end;draft.bins = []
    let selectedID = draft.audioID
    audioTask = Task {
      do {
        let task = Task.detached(priority:.userInitiated) { try value.waveform(from:start,to:end) }
        let bins = try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
        guard !Task.isCancelled,isCurrent() else { return }
        audioBusy = false
        guard draft.audioID == selectedID, loadedAudioID == selectedID, draft.start == start, draft.end == end else { return }
        draft.bins = bins
      } catch { if !Task.isCancelled { audioBusy = false;audioError = true } }
    }
  }
  private func listen(_ value: ShareRecording) {
    guard isCurrent() else { return }
    if let player { player.stop();self.player = nil;return }
    guard !audioBusy, draft.audioID == loadedAudioID else { return }
    do {
      let next = try ShareAudition(value)
      player = next
      try next.play(start:draft.start,end:draft.end) { [weak next] in
        if player === next { next?.stop();player = nil }
      }
    } catch { player = nil; audioError = true }
  }
  private func additionalExport(_ ext: String) {
    guard isCurrent(),!exporting,let layout,canExport else { return }
    let key = renderKey, words = document.copyText, audio = recording, image = preview
    player?.stop();player = nil;exporting = true
    exportTask = Task {
      defer { exporting = false }
      do {
        let task = Task.detached(priority:.userInitiated) { () throws -> ShareCardExport in
          let payload = try ShareCardExport(ext:ext)
          let url = payload.files[0]
          if ext == "md" { try Data(words.utf8).write(to:url,options:.atomic) }
          else if ext == "pdf" {
            let renderer = UIGraphicsPDFRenderer(bounds:CGRect(x:0,y:0,width:540,height:675))
            var failure: Error?
            try renderer.writePDF(to:url) { context in
              for i in layout.pages.indices {
                do {
                  try Task.checkCancellation()
                  try autoreleasepool {
                    let bitmap = try layout.image(page:i)
                    let rect = CGRect(x:0,y:0,width:bitmap.size.width/2,height:bitmap.size.height/2)
                    context.beginPage(withBounds:rect,pageInfo:[:]);bitmap.draw(in:rect)
                  }
                } catch { failure = error; return }
              }
            }
            if let failure { throw failure }
          } else if let audio, let image { try await audio.movie(image:image,from:key.draft.start,to:key.draft.end,output:url) }
          else { throw ShareCardError.export }
          return payload
        }
        let payload = try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
        guard confirmExport(key) else { return }
        export = payload
      } catch { if !Task.isCancelled && isCurrent() { handoffStatus = language.text(.shareFailed) } }
    }
  }

  // A cached workspace can open even when its server is unreachable.
  // Check support without sending the draft or delaying local exports.
  private func checkReadingLinks() async {
    readingLinksAvailable = false
    linkCheckFailed = false
    guard let client, let owner, isCurrent(), client.canManageReadingLinks(for: owner) else { return }
    let config = try? await client.config()
    guard !Task.isCancelled, isCurrent() else { return }
    readingLinksAvailable = config?.capabilities.readingLinks == true
    linkCheckFailed = config == nil
  }

  private func loadStatistics() async {
    guard document.isNote, isCurrent() else { return }
    guard let client, let owner else { statsStatus = "Statistics unavailable. You can still share this card."; return }
    statsStatus = "Loading statistics…"
    do {
      let stats = try await client.shareStats(owner: owner)
      guard !Task.isCancelled, isCurrent() else { return }
      var visible = ShareCardOptions(); visible.showsNotes = true; visible.showsDays = true
      guard !stats.journey(visible).isEmpty else { throw WorkspaceError.invalidResponse }
      journeyStats = stats; statsStatus = stats.journey(visible)
    } catch {
      guard !Task.isCancelled, isCurrent() else { return }
      statsStatus = "Statistics unavailable. You can still share this card."
    }
  }
  private func loadPhotos() async {
    guard isCurrent(), !document.images.isEmpty else { return }
    photoLoadFinished = false
    guard let owner else { photoLoadFinished = true; return }
    let available = Set(photos.keys)
    let remaining = document.images.filter { !available.contains($0.id) }
    let localPhoto = recordPhotoLoader
    // Locally kept originals and persisted previews should be available even
    // if disk or decoding takes longer than our remote request window.
    let local = await loadPhotoBatch(remaining, owner: owner, client: nil, localPhoto: localPhoto)
    guard !Task.isCancelled, isCurrent() else { return }
    photos.merge(local) { _, new in new }
    if !document.isLocalRecord, let client {
      let missing = remaining.filter { photos[$0.id] == nil }
      let remote = await loadPhotoBatch(missing, owner: owner, client: client, localPhoto: nil)
      guard !Task.isCancelled, isCurrent() else { return }
      photos.merge(remote) { _, new in new }
    }
    photoLoadFinished = true
  }

  private func loadPhotoBatch(_ assets: [ServiceAsset], owner: WorkspaceIdentity, client: ServiceClient?,
    localPhoto: RecordPhotoLoader?) async -> [String: UIImage] {
    guard !assets.isEmpty else { return [:] }
    return await withTaskGroup(of: SharePhotoResult.self) { group in
      let parallelReads = 3
      var waiting = assets.dropFirst(parallelReads).makeIterator()
      func start(_ asset: ServiceAsset) {
        group.addTask {
          do {
            return .loaded(asset.id, try await MediaPreviewCache.displayImage(asset: asset, owner: owner,
              client: client, localPhoto: localPhoto))
          } catch { return .unavailable }
        }
      }
      for asset in assets.prefix(parallelReads) { start(asset) }
      if client != nil {
        group.addTask {
          try? await Task.sleep(for: .seconds(4))
          return .deadline
        }
      }
      defer { group.cancelAll() }
      var loaded: [String: UIImage] = [:]
      var settled = 0
      for await result in group {
        guard !Task.isCancelled, isCurrent() else { return [:] }
        switch result {
        case .loaded(let id, let image): loaded[id] = image
        case .unavailable: break
        case .deadline: return loaded
        }
        settled += 1
        if settled == assets.count { return loaded }
        if let next = waiting.next() { start(next) }
      }
      return loaded
    }
  }

  private func updatePreview() async {
    guard !Task.isCancelled, source.hasContent, isCurrent() else { return }
    let key = renderKey
    if preparedKey == key, preview != nil {
      rendering = false; error = nil
      return
    }
    previewRevision += 1
    let requestedRevision = previewRevision
    error = nil
    guard document.hasWords || !key.photoIDs.isEmpty || !document.bins.isEmpty else {
      preparedKey = nil; layout = nil; preview = nil; rendering = false
      return
    }
    rendering = true
    var snapshot = document
    snapshot.journeyStats = journeyStats
    snapshot.languageCode = language.rawValue
    let document = snapshot, loadedPhotos = photos
    let old = preparedKey?.draft == draft && preparedKey?.options == key.options && preparedKey?.photoIDs == key.photoIDs && preparedKey?.stats == key.stats ? layout : nil
    do {
      // Let a slider settle before composing another bitmap.
      if let preparedKey, preparedKey.options != key.options, preparedKey.photoIDs == key.photoIDs {
        try await Task.sleep(for: .milliseconds(100))
      }
      let task = Task.detached(priority: .userInitiated) { () throws -> (ShareCardLayout, UIImage, Int) in
        try Task.checkCancellation()
        let next = try old ?? ShareCardLayout(document: document, options: key.options, photos: loadedPhotos)
        let index = min(key.page, max(0, next.ranges.count - 1))
        return (next, try next.image(page: index), index)
      }
      let result = try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
      guard !Task.isCancelled, isCurrent(), renderKey == key, previewRevision == requestedRevision else { return }
      layout = result.0; preview = result.1; page = result.2; rendering = false
      preparedKey = renderKey
    } catch {
      guard !Task.isCancelled, isCurrent(), renderKey == key, previewRevision == requestedRevision else { return }
      preparedKey = nil; layout = nil; preview = nil; rendering = false
      if let shareError = error as? ShareCardError, case .font = shareError { self.error = shareError.localizedDescription }
      else { self.error = "The preview couldn’t be prepared. Try again." }
    }
  }
  private func confirmExport(_ key: ShareCardPreviewKey) -> Bool {
    guard !Task.isCancelled, isCurrent() else { return false }
    guard renderKey == key else {
      // A late photo or account total may have changed the preview during export.
      handoffStatus = "Sharing didn’t finish. Your preview is here; try again."
      return false
    }
    return true
  }
  private func prepareExport(all: Bool, saveToPhotos: Bool = false) {
    guard isCurrent(), saveToPhotos ? canSaveImages : canExport, let layout else { return }
    exporting = true; error = nil; handoffStatus = nil
    let key = renderKey
    let indices = all ? Array(layout.pages.indices) : [page]
    exportTask = Task {
      defer { exporting = false }
      do {
        let task = Task.detached(priority: .userInitiated) { try ShareCardExport(layout: layout, pages: indices, forPhotos: saveToPhotos) }
        let payload = try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
        guard confirmExport(key) else { return }
        if saveToPhotos {
          let authorization = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
          guard confirmExport(key) else { return }
          guard authorization == .authorized || authorization == .limited else {
            handoffStatus = action == .shareImages
              ? "Allow Add Photos access in Settings, or share with the button below."
              : "Allow Add Photos access in Settings, or use Share Images."
            return
          }
          try await PHPhotoLibrary.shared().performChanges {
            for url in payload.files {
              PHAssetCreationRequest.forAsset().addResource(with: .photo, fileURL: url, options: nil)
            }
          }
          guard !Task.isCancelled, isCurrent() else { return }
          switch destination {
          case .xiaohongshu: handoffStatus = "Saved to Photos. Select the images in your 小红书 post."
          case .jike: handoffStatus = "Saved to Photos. Select the images in your 即刻 post."
          default: handoffStatus = "Saved to Photos."
          }
        } else {
          export = payload
        }
      } catch {
        guard !Task.isCancelled, isCurrent() else { return }
        handoffStatus = saveToPhotos
          ? "The images couldn’t be saved. Try again."
          : "The images couldn’t be prepared. Try sharing again."
      }
    }
  }
}

final class ShareCardExport: Identifiable, @unchecked Sendable {
  let id = UUID()
  let directory: URL
  private(set) var files: [URL] = []
  // An image-only handoff also covers WeChat selected from the generic sheet.
  // Do not combine the card with a file URL, caption or link.
  private var images: [UIImage] = []
  var activityItems: [Any] { images.isEmpty ? files : images }
  init(layout: ShareCardLayout, pages: [Int], forPhotos: Bool = false) throws {
    guard !pages.isEmpty else { throw ShareCardError.export }
    directory = FileManager.default.temporaryDirectory.appendingPathComponent("TormieCards-" + id.uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
      attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
    do {
      for page in pages {
        try Task.checkCancellation()
        try autoreleasepool {
          guard let data = try layout.image(page: page).pngData() else { throw ShareCardError.export }
          let file = directory.appendingPathComponent(String(format: "Tormie-%03d.png", page + 1))
          try data.write(to: file, options: [.atomic, .completeFileProtectionUnlessOpen])
          files.append(file)
          if !forPhotos {
            // Keep the compressed backing, not every full-size render buffer.
            guard let image = UIImage(contentsOfFile: file.path) else { throw ShareCardError.export }
            images.append(image)
          }
        }
      }
    } catch { try? FileManager.default.removeItem(at: directory); throw error }
  }
  init(ext: String) throws {
    directory = FileManager.default.temporaryDirectory.appendingPathComponent("TormieEdition-" + id.uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.protectionKey: FileProtectionType.complete])
    files = [directory.appendingPathComponent("Tormie." + ext)]
  }
  deinit { try? FileManager.default.removeItem(at: directory) }
}
private struct ShareCardActivity: UIViewControllerRepresentable {
  let payload: ShareCardExport
  let onFinish: (String?) -> Void
  func makeUIViewController(context: Context) -> UIActivityViewController {
    let controller = UIActivityViewController(activityItems: payload.activityItems, applicationActivities: nil)
    controller.completionWithItemsHandler = { [payload] _, _, _, error in
      // Keep the generated files alive through activity completion.
      _ = payload
      let message = error == nil ? nil : "Sharing didn’t finish. Your preview is here; try again."
      DispatchQueue.main.async { onFinish(message) }
    }
    return controller
  }
  func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

extension InterfaceLanguage {
  func shareCardMessage(_ message: String) -> String {
    switch message {
    case "Loading statistics…": return text(.shareLoadingStats)
    case "Statistics unavailable. You can still share this card.": return text(.shareStatsUnavailableHint)
    case "The preview couldn’t be prepared. Try again.": return text(.iosSharePreviewFailed)
    case "This template’s typeface couldn’t be loaded. Choose another template.": return text(.iosShareTypefaceFailed)
    case "The image couldn’t be prepared. Try a smaller text size or a different format.": return text(.iosShareImageFailed)
    case "For a WeChat reply, touch and hold the original message in the chat, then choose Quote.": return text(.iosShareWeChatQuotesHint)
    case "Quote copied. Paste it into your WeChat chat.": return text(.iosShareQuoteCopied)
    case "Text copied. Paste it into a new post in 即刻.": return text(.iosShareCopiedJike)
    case "Text copied. Paste it into your 小红书 post.": return text(.iosShareCopiedXhs)
    case "Text copied.": return text(.iosShareCopied)
    case "Threads couldn’t open. You can still copy the text.": return text(.iosShareThreadsOpenFailed)
    case "Allow Add Photos access in Settings, or share with the button below.": return text(.iosSharePhotoAccessShare)
    case "Allow Add Photos access in Settings, or use Share Images.": return text(.iosSharePhotoAccessSave)
    case "Saved to Photos. Select the images in your 小红书 post.": return text(.iosShareSavedXhs)
    case "Saved to Photos. Select the images in your 即刻 post.": return text(.iosShareSavedJike)
    case "Saved to Photos.": return text(.iosShareSavedToPhotos)
    case "The images couldn’t be saved. Try again.": return text(.iosShareImagesSaveFailed)
    case "The images couldn’t be prepared. Try sharing again.": return text(.iosShareImagesPrepareFailed)
    case "Sharing didn’t finish. Your preview is here; try again.": return text(.iosShareActivityFailed)
    default: return message
    }
  }
}

extension ShareCardStyle {
  func localizedTitle(language: InterfaceLanguage) -> String {
    switch self {
    case .paper: language.text(.shareStylePaper)
    case .editorial: language.text(.shareStyleBook)
    case .botanical: language.text(.shareStyleMarker)
    case .midnight: language.text(.shareStyleNight)
    case .terracotta: language.text(.shareStyleLetter)
    case .postcard: language.text(.shareStyleFieldNotes)
    case .journal: language.text(.shareStyleMargin)
    case .typewriter: language.text(.shareStyleTypewriter)
    }
  }
}

extension ShareCardFormat {
  func localizedTitle(language: InterfaceLanguage) -> String {
    switch self {
    case .auto: language.text(.shareFormatFit)
    case .portrait: language.text(.shareFormatPortrait)
    case .square: language.text(.shareFormatSquare)
    case .story: language.text(.shareFormatStory)
    }
  }
}

extension ShareCardFont {
  func localizedTitle(language: InterfaceLanguage) -> String {
    switch self {
    case .theme: language.text(.shareFontTheme)
    case .serif: language.text(.shareFontSerif)
    case .sans: language.text(.shareFontSans)
    case .mono: language.text(.shareFontMono)
    case .cursive: language.text(.shareFontCursive)
    }
  }
}

extension ShareCardAlignment {
  func localizedTitle(language: InterfaceLanguage) -> String {
    switch self {
    case .left: language.text(.shareAlignLeft)
    case .center: language.text(.shareAlignCenter)
    case .right: language.text(.shareAlignRight)
    }
  }
}

extension ShareCardDestination {
  func localizedTitle(language: InterfaceLanguage) -> String {
    switch self {
    case .system: language.text(.iosShareAnyApp)
    case .xiaohongshu: "小红书"
    case .wechat: language.text(.iosShareWeChat)
    case .threads: "Threads"
    case .jike: "即刻"
    }
  }
}
