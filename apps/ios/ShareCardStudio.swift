import SwiftUI
import UIKit
import Photos
import UniformTypeIdentifiers

private struct ShareCardPreviewKey: Equatable {
  let options: ShareCardOptions
  let page: Int
  let photoIDs: [String]
  let stats: ServiceShareStats?
}

private enum SharePhotoResult: Sendable {
  case loaded(String, UIImage), unavailable, deadline
}

struct ShareCardStudio: View {
  let document: ShareCardDocument
  var client: ServiceClient? = nil
  var owner: WorkspaceIdentity? = nil
  var isCurrent: @MainActor () -> Bool = { true }
  @State private var journeyStats: ServiceShareStats?
  @State private var statsStatus = "Loading statistics…"
  @State private var statsRetry = 0
  @State private var photos: [String: UIImage] = [:]
  @State private var photoLoadFinished = false
  @State private var photoRetry = 0
  @State private var preparedKey: ShareCardPreviewKey?
  @State private var previewRevision = 0
  @Environment(\.colorScheme) private var colorScheme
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
    isCurrent: @escaping @MainActor () -> Bool = { true }) {
    self.document = document; self.client = client; self.owner = owner; self.isCurrent = isCurrent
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
    var effectiveOptions = options
    effectiveOptions.format = destination.format(options.format)
    if ids.isEmpty { effectiveOptions.includesImages = false }
    return ShareCardPreviewKey(options: effectiveOptions, page: page, photoIDs: ids, stats: journeyStats)
  }
  private var canExport: Bool { preview != nil && preparedKey == renderKey && !rendering && !exporting }
  private var canSaveImages: Bool { canExport && !waitingForPhotos }
  private var pageCount: Int { layout?.pages.count ?? 0 }
  private var sharesAllPagesByDefault: Bool { !document.images.isEmpty && pageCount > 1 }
  private var action: ShareCardAction {
    destination.action(for: document, includesPhotos: options.includesImages && !document.images.isEmpty)
  }
  private var primaryTitle: String {
    if exporting { return "Preparing images…" }
    switch action {
    case .shareImages: return exportTitle
    case .saveImages: return saveTitle
    case .copyText: return "Copy text"
    case .openThreads: return "Open text draft"
    }
  }
  private var canPerformAction: Bool {
    switch action {
    case .shareImages: canExport
    case .saveImages: canSaveImages
    case .copyText, .openThreads: document.hasWords && !exporting
    }
  }
  private var saveTitle: String {
    if waitingForPhotos { return "Waiting for photos…" }
    if missingPhotos {
      return renderKey.photoIDs.isEmpty ? "Save text-only card" : "Save available images"
    }
    return pageCount > 1 ? "Save \(pageCount) to Photos" : "Save to Photos"
  }
  private var exportTitle: String {
    if destination != .system && pageCount > 1 {
      return missingPhotos ? "Share available pages" : "Share \(pageCount) images"
    }
    if !document.images.isEmpty {
      if renderKey.photoIDs.isEmpty, document.hasWords {
        return sharesAllPagesByDefault ? "Share text-only pages" : "Share text-only card"
      }
      if missingPhotos && !renderKey.photoIDs.isEmpty {
        return sharesAllPagesByDefault ? "Share available pages" : "Share available photos"
      }
    }
    if sharesAllPagesByDefault { return "Share all \(pageCount) pages" }
    return "Share image"
  }

  var body: some View {
    NavigationStack {
      VStack(spacing: 0) {
        if document.hasContent && customizing { pinnedPreview }
        ScrollView {
        VStack(spacing: 18) {
          if document.hasContent {
            if !customizing { previewCard }
            if waitingForPhotos {
              Label {
                Text("Loading photos…")
              } icon: {
                ProgressView().controlSize(.small)
              }.font(.footnote).foregroundStyle(.secondary)
                .accessibilityIdentifier("share-card-photos-loading")
            } else if missingPhotos {
              VStack(spacing: 4) {
                Text("Some photos couldn’t load.").font(.footnote).foregroundStyle(.secondary)
                  .accessibilityIdentifier("share-card-photos-unavailable")
                Button("Retry photos") { photoRetry += 1 }.frame(minHeight: 44)
              }
            }
            if pageCount > 1 && !customizing { pageControls }
            stylePicker
            Button(customizing ? "Done customizing" : "Customize") { customizing.toggle() }
              .font(.subheadline).foregroundStyle(.secondary).frame(minHeight: 44)
              .accessibilityIdentifier("share-card-customize")
            if customizing {
              VStack(alignment: .leading, spacing: 16) {
                HStack {
                  Text("Font"); Spacer()
                  Picker("Font", selection: $options.font) {
                    ForEach(ShareCardFont.allCases) { Text($0.title).tag($0) }
                  }.labelsHidden()
                }.frame(minHeight: 44)
                HStack {
                  Text("Alignment"); Spacer()
                  Picker("Alignment", selection: $options.alignment) {
                    ForEach(ShareCardAlignment.allCases) { Text($0.title).tag($0) }
                  }.pickerStyle(.segmented).labelsHidden().accessibilityLabel("Alignment")
                }.frame(minHeight: 44)
                HStack {
                  Text("Format"); Spacer()
                  Picker("Format", selection: $options.format) {
                    ForEach(ShareCardFormat.allCases) { format in
                      Text(format == .auto && destination != .system ? "Recommended · 4:5" : format.title).tag(format)
                    }
                  }.pickerStyle(.menu).labelsHidden().accessibilityIdentifier("share-card-format")
                }.frame(minHeight: 44)
                Toggle("Automatic text size", isOn: Binding(get: { options.textSize == 0 }, set: { options.textSize = $0 ? 0 : options.resolvedTextSize(for: document) })).frame(minHeight: 44)
                HStack {
                  Text("Text size").font(.subheadline)
                  Slider(value: Binding(get: { options.resolvedTextSize(for: document) }, set: { options.textSize = $0 }), in: 32...72, step: 2).accessibilityLabel("Card text size")
                }
                if !document.images.isEmpty { Toggle("Include photos", isOn: $options.includesImages).frame(minHeight: 44) }
                VStack(alignment: .leading, spacing: 0) {
                  Text("Information").font(.caption).foregroundStyle(.secondary)
                  if document.title != "Library entry" { Toggle("Record date", isOn: $options.showsDate).frame(minHeight: 44) }
                  Toggle("Tormie signature", isOn: $options.showsSignature).frame(minHeight: 44)
                  if document.title != "Library entry" { Toggle("Record time", isOn: $options.showsTime).frame(minHeight: 44) }
                  if let place = document.locationLabel, !place.isEmpty {
                    Toggle("Include location", isOn: $options.showsLocation)
                      .frame(minHeight: 44).accessibilityIdentifier("share-card-include-location")
                  }
                  Toggle("Selection count", isOn: $options.showsCount).frame(minHeight: 44)
                  if document.isNote {
                    Toggle("Total notes", isOn: $options.showsNotes).frame(minHeight: 44)
                    Toggle("Days of notes", isOn: $options.showsDays).frame(minHeight: 44)
                    Text("Calendar days since your earliest note, including the first day.").font(.footnote).foregroundStyle(.secondary)
                    if journeyStats == nil { Text(statsStatus).font(.footnote).foregroundStyle(.secondary) }
                    if journeyStats == nil { Button("Retry statistics") { statsRetry += 1 }.frame(minHeight: 44) }
                  }
                  Toggle("Show name", isOn: $options.showsName).frame(minHeight: 44)
                  if options.showsName {
                    TextField("Display name", text: $options.displayName).textFieldStyle(.roundedBorder).accessibilityLabel("Display name")
                  }
                  if document.title != "Library entry" {
                    Text("Only the information enabled above is included.")
                      .font(.footnote).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                  }
                }
              }.padding(.top, 8)
            }
            if let error {
              Text(error).font(.footnote).foregroundStyle(.red).accessibilityAddTraits(.updatesFrequently)
              Button("Retry preview") { Task { await updatePreview() } }.frame(minHeight: 44)
            }
          } else {
            VStack(spacing: 12) {
              Text("No content to turn into a card").font(.headline)
              Text("Add text or a photo first. You can export original media from its original and versions view.").foregroundStyle(.secondary)
            }.padding(.vertical, 48)
          }
        }.padding(20).frame(maxWidth: 640).frame(maxWidth: .infinity).disabled(exporting)
          .animation(.snappy, value: customizing)
        }.accessibilityIdentifier("share-card-content")
      }.background(studioBackground)
        .navigationTitle("Share").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
        }
        .safeAreaInset(edge: .bottom) {
          if document.hasContent {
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
    .task(id: photoRetry) { await loadPhotos() }
    .task(id: renderKey) { await updatePreview() }
    .sheet(item: $export) { payload in ShareCardActivity(payload: payload) { if isCurrent() { handoffStatus = $0 } } }
    .onDisappear { exportTask?.cancel() }
  }
  private var shareControls: some View {
    VStack(spacing: 8) {
      if let handoffStatus {
        Text(handoffStatus).font(.footnote).foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityAddTraits(.updatesFrequently)
      }
      if destination == .wechat && document.hasWords {
        Button(action: copyText) {
          Label("Copy as Quote", systemImage: "quote.bubble")
            .font(.subheadline).frame(minHeight: 44, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }
          .disabled(exporting)
      }
      HStack(spacing: 12) {
        Menu {
          Picker("Share destination", selection: $destination) {
            ForEach(ShareCardDestination.allCases) { target in
              Text(target.title).tag(target)
            }
          }
          .pickerStyle(.inline)
          Section {
            if document.hasWords && destination != .wechat && action != .copyText {
              Button("Copy Text", systemImage: "doc.on.doc") { copyText() }
            }
            if action != .shareImages {
              Button("Share Images", systemImage: "square.and.arrow.up") { prepareExport(all: true) }
                .disabled(!canExport)
            }
            if destination == .wechat || destination == .threads {
              Button(saveTitle, systemImage: "arrow.down.to.line") {
                prepareExport(all: true, saveToPhotos: true)
              }.disabled(!canSaveImages)
            }
            if pageCount > 1 {
              if destination == .system && !sharesAllPagesByDefault {
                Button("Share all \(pageCount) pages", systemImage: "square.and.arrow.up") { prepareExport(all: true) }
                  .disabled(!canExport)
              } else {
                Button("Share this page", systemImage: "square.and.arrow.up") { prepareExport(all: false) }
                  .disabled(!canExport)
              }
            }
            if destination == .wechat {
              Button("About WeChat Quotes", systemImage: "info.circle") {
                handoffStatus = "For a WeChat reply, touch and hold the original message in the chat, then choose Quote."
              }
            }
          }
          if document.isNote {
            Section {
              Button("Public links unavailable", systemImage: "link") {}.disabled(true)
            }
          }
        } label: {
          Label(destination.title, systemImage: "chevron.up.chevron.down")
            .font(.subheadline.weight(.medium)).frame(minHeight: 44)
        }
        .menuOrder(.fixed)
        .accessibilityLabel("Share destination")
        .accessibilityValue(destination.title)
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
      } else { RoundedRectangle(cornerRadius: 4).fill(Color(.systemBackground)).aspectRatio(0.8, contentMode: .fit) }
      if rendering { ProgressView().padding(16).background(.regularMaterial, in: Capsule()) }
    }.frame(maxHeight: 390).shadow(color: .black.opacity(0.07), radius: 18, y: 8)
      .accessibilityIdentifier("share-card-preview")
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
      .accessibilityLabel(document.hasWords ? document.copyText : "Photo card")
      .accessibilityHint("Image preview. Page \(page + 1) of \(max(1, pageCount))")
  }
  private var pageControls: some View {
    HStack {
      Button { page -= 1 } label: { Text("Previous").frame(width: 44, height: 44) }
        .disabled(page == 0 || rendering).accessibilityLabel("Previous card page")
      Text("\(page + 1) / \(pageCount)").font(.footnote.monospacedDigit()).frame(maxWidth: .infinity)
      Button { page += 1 } label: { Text("Next").frame(width: 44, height: 44) }
        .disabled(page + 1 >= pageCount || rendering).accessibilityLabel("Next card page")
    }
  }
  private var stylePicker: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 12) {
        ForEach(ShareCardStyle.allCases) { style in
          Button { options.style = style } label: {
            VStack(spacing: 10) {
              let palette = ShareCardPalette(style)
              let excerpt = document.blocks.first(where: { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })?.text ?? "Tormie"
              Text(String(excerpt.prefix(48)))
                .font(style.typography.fonts.first.map { .custom($0, fixedSize: 4.3) } ?? .system(size: 4.3))
                .lineSpacing(1).lineLimit(5).multilineTextAlignment(.leading)
                .foregroundStyle(Color(uiColor: palette.ink))
                .frame(width: 48, height: 44, alignment: .leading).clipped()
                .frame(width: 64, height: 64)
                .background(Color(uiColor: palette.paper))
                .overlay(alignment: .top) {
                  if style.typography.topEdge > 0 {
                    Rectangle().fill(Color(uiColor: palette.accent)).frame(height: 1)
                  }
                }
                .overlay { Rectangle().strokeBorder(Color.primary.opacity(0.06), lineWidth: 1) }
                .overlay { Rectangle().strokeBorder(options.style == style ? liveGreen : .clear, lineWidth: 1).padding(-4) }
                .accessibilityHidden(true)
              Text(style.title).font(.system(size: 11)).foregroundStyle(options.style == style ? .primary : .secondary)
            }.frame(width: 72).padding(5)
          }.buttonStyle(.plain).accessibilityLabel(style.title + " style")
            .accessibilityAddTraits(options.style == style ? .isSelected : [])
        }
      }
    }.scrollIndicators(.hidden)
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
    guard !Task.isCancelled, document.hasContent, isCurrent() else { return }
    let key = renderKey
    if preparedKey == key, preview != nil {
      rendering = false; error = nil
      return
    }
    previewRevision += 1
    let requestedRevision = previewRevision
    error = nil
    guard document.hasWords || !key.photoIDs.isEmpty else {
      preparedKey = nil; layout = nil; preview = nil; rendering = false
      return
    }
    rendering = true
    var snapshot = document
    snapshot.journeyStats = journeyStats
    let document = snapshot, loadedPhotos = photos
    let old = preparedKey?.options == key.options && preparedKey?.photoIDs == key.photoIDs && preparedKey?.stats == key.stats ? layout : nil
    do {
      // Let a slider settle before composing another bitmap.
      if let preparedKey, preparedKey.options != key.options, preparedKey.photoIDs == key.photoIDs {
        try await Task.sleep(for: .milliseconds(100))
      }
      let task = Task.detached(priority: .userInitiated) { () throws -> (ShareCardLayout, UIImage, Int) in
        try Task.checkCancellation()
        let next = try old ?? ShareCardLayout(document: document, options: key.options, photos: loadedPhotos)
        let index = old == nil ? 0 : min(key.page, max(0, next.ranges.count - 1))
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
  private func prepareExport(all: Bool, saveToPhotos: Bool = false) {
    guard isCurrent(), saveToPhotos ? canSaveImages : canExport, let layout else { return }
    exporting = true; error = nil; handoffStatus = nil
    let indices = all ? Array(layout.pages.indices) : [page]
    exportTask = Task {
      defer { exporting = false }
      do {
        let task = Task.detached(priority: .userInitiated) { try ShareCardExport(layout: layout, pages: indices) }
        let payload = try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
        guard !Task.isCancelled, isCurrent() else { return }
        if saveToPhotos {
          let authorization = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
          guard !Task.isCancelled, isCurrent() else { return }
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
  init(layout: ShareCardLayout, pages: [Int]) throws {
    directory = FileManager.default.temporaryDirectory.appendingPathComponent("TormieCards-" + id.uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
      attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
    do {
      for page in pages {
        try Task.checkCancellation()
        try autoreleasepool {
          guard let data = try layout.image(page: page).pngData() else { throw ShareCardError.export }
          let file = directory.appendingPathComponent(String(format: "Tormie-%03d.png", page + 1))
          try data.write(to: file, options: [.atomic, .completeFileProtectionUnlessOpen]); files.append(file)
        }
      }
    } catch { try? FileManager.default.removeItem(at: directory); throw error }
  }
  var imageProviders: [NSItemProvider] {
    files.map { file in
      let provider = NSItemProvider()
      provider.suggestedName = file.deletingPathExtension().lastPathComponent
      provider.registerFileRepresentation(forTypeIdentifier: UTType.png.identifier, fileOptions: [], visibility: .all) {
        [self] completion in
        // An extension may request the file after the activity view appears.
        withExtendedLifetime(self) { completion(file, false, nil) }
        return nil
      }
      return provider
    }
  }

  deinit { try? FileManager.default.removeItem(at: directory) }
}
private struct ShareCardActivity: UIViewControllerRepresentable {
  let payload: ShareCardExport
  let onError: (String?) -> Void
  func makeUIViewController(context: Context) -> UIActivityViewController {
    let configuration = UIActivityItemsConfiguration(itemProviders: payload.imageProviders)
    let controller = UIActivityViewController(activityItemsConfiguration: configuration)
    controller.completionWithItemsHandler = { [payload] _, _, _, error in
      // Keep only these generated images alive through activity completion.
      _ = payload
      if error != nil { DispatchQueue.main.async { onError("Sharing didn’t finish. Your preview is here; try again.") } }
    }
    return controller
  }
  func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
