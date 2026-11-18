import ImageIO
import SwiftUI
import UIKit

private struct ShareCardPreviewKey: Equatable { let options: ShareCardOptions; let page: Int }

struct ShareCardStudio: View {
  let document: ShareCardDocument
  var client: ServiceClient? = nil
  var isCurrent: @MainActor () -> Bool = { true }
  @State private var photos: [String: UIImage] = [:]
  @State private var previewRevision = 0
  @Environment(\.dismiss) private var dismiss
  @State private var options: ShareCardOptions
  @State private var layout: ShareCardLayout?
  @State private var preview: UIImage?
  @State private var page = 0
  @State private var rendering = false
  @State private var exporting = false
  @State private var error: String?
  @State private var copied = false
  @State private var customizing = false
  @State private var export: ShareCardExport?
  @State private var exportTask: Task<Void, Never>?
  init(document: ShareCardDocument, client: ServiceClient? = nil, isCurrent: @escaping @MainActor () -> Bool = { true }) {
    self.document = document; self.client = client; self.isCurrent = isCurrent
    var initial = ShareCardOptions()
    initial.style = !document.images.isEmpty ? .postcard : document.blocks.count == 1 && document.blocks.first?.author == nil && document.copyText.count <= 180 ? .editorial : .paper
    _options = State(initialValue: initial)
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: 18) {
          if document.hasContent {
            previewCard
            if (layout?.ranges.count ?? 1) > 1 { pageControls }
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
                Picker("Alignment", selection: $options.alignment) {
                  ForEach(ShareCardAlignment.allCases) { Text($0.title).tag($0) }
                }.pickerStyle(.segmented).accessibilityLabel("Alignment")
                HStack {
                  Text("Format"); Spacer()
                  Picker("Format", selection: $options.format) {
                    ForEach(ShareCardFormat.allCases) { Text($0.title).tag($0) }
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
                  Toggle("Selection count", isOn: $options.showsCount).frame(minHeight: 44)
                  if document.title != "Library entry" {
                    Text("Only the selected original’s date, time and count.")
                      .font(.footnote).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                  }
                }
              }.padding(.top, 8)
            }
            if let error {
              Text(error).font(.footnote).foregroundStyle(.red).accessibilityAddTraits(.updatesFrequently)
              Button("Retry preview") { Task { await updatePreview() } }.frame(minHeight: 44)
              if document.hasWords && options.includesImages && document.images.contains(where: { photos[$0.id] == nil }) {
                Button("Share text only") { options.includesImages = false }.frame(minHeight: 44)
              }
            }
          } else {
            VStack(spacing: 12) {
              Text("No content to turn into a card").font(.headline)
              Text("Add text or a photo first. You can export original media from its original and versions view.").foregroundStyle(.secondary)
            }.padding(.vertical, 48)
          }
        }.padding(20).frame(maxWidth: 640).frame(maxWidth: .infinity).disabled(exporting)
      }.accessibilityIdentifier("share-card-content")
        .background(Color(red: 0.965, green: 0.969, blue: 0.957))
        .navigationTitle("Share").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
        }
        .safeAreaInset(edge: .bottom) {
          if document.hasContent {
            HStack(spacing: 24) {
              Menu {
                Button(copied ? "Copied" : "Copy text") {
                  guard isCurrent() else { return }
                  UIPasteboard.general.string = document.copyText
                  copied = true
                }
                  .disabled(!document.hasWords)
                if (layout?.ranges.count ?? 0) > 1 {
                  Button("Share all \(layout?.ranges.count ?? 0) pages") { prepareExport(all: true) }
                    .disabled(rendering || preview == nil || layout?.options != options)
                }
              } label: { Text("More ways").font(.subheadline).foregroundStyle(.secondary).frame(minHeight: 44) }
              .disabled(exporting)
              Button { prepareExport(all: false) } label: {
                Text(exporting ? "Preparing images…" : "Share image")
                  .frame(maxWidth: .infinity, minHeight: 44)
              }.buttonStyle(.borderedProminent).tint(liveGreen)
                .disabled(rendering || exporting || preview == nil || layout?.options != options)
            }.padding(.horizontal, 24).padding(.vertical, 10).background(.bar)
          }
        }
    }
    .tint(liveGreen)
    .task(id: ShareCardPreviewKey(options: options, page: page)) { await updatePreview() }
    .sheet(item: $export) { payload in ShareCardActivity(payload: payload) { error = $0 } }
    .onDisappear { exportTask?.cancel() }
  }
  private var previewCard: some View {
    ZStack {
      if let preview {
        if preview.size.height > 2000 {
          ScrollView(.vertical) { previewImage(preview) }.frame(height: 390)
        } else { previewImage(preview) }
      } else { RoundedRectangle(cornerRadius: 4).fill(Color(.systemBackground)).aspectRatio(0.8, contentMode: .fit) }
      if rendering { ProgressView().padding(16).background(.regularMaterial, in: Capsule()) }
    }.frame(maxHeight: 390).shadow(color: .black.opacity(0.07), radius: 18, y: 8)
      .accessibilityIdentifier("share-card-preview")
  }
  private func previewImage(_ image: UIImage) -> some View {
    Image(uiImage: image).resizable().aspectRatio(contentMode: .fit)
      .accessibilityLabel(document.copyText)
      .accessibilityHint("Image preview. Page \(page + 1) of \(layout?.ranges.count ?? 1)")
  }
  private var pageControls: some View {
    HStack {
      Button { page -= 1 } label: { Text("Previous").frame(width: 44, height: 44) }
        .disabled(page == 0 || rendering).accessibilityLabel("Previous card page")
      Text("\(page + 1) / \(layout?.ranges.count ?? 1)").font(.footnote.monospacedDigit()).frame(maxWidth: .infinity)
      Button { page += 1 } label: { Text("Next").frame(width: 44, height: 44) }
        .disabled(page + 1 >= (layout?.ranges.count ?? 1) || rendering).accessibilityLabel("Next card page")
    }
  }
  private var stylePicker: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 12) {
        ForEach(ShareCardStyle.allCases) { style in
          Button { options.style = style } label: {
            VStack(spacing: 10) {
              let excerpt = document.blocks.first(where: { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })?.text ?? "Tormie"
              Text(String(excerpt.prefix(48)))
                .font(style.typography.fonts.first.map { .custom($0, fixedSize: 4.3) } ?? .system(size: 4.3))
                .lineSpacing(1).lineLimit(5).multilineTextAlignment(.leading)
                .foregroundStyle(Color(uiColor: ShareCardPalette(style).ink))
                .frame(width: 48, height: 44, alignment: .leading).clipped()
                .frame(width: 64, height: 64)
                .background(Color(uiColor: ShareCardPalette(style).paper))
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
  private func updatePreview() async {
    guard document.hasContent else { return }
    previewRevision += 1
    let requestedRevision = previewRevision
    rendering = true; error = nil
    guard isCurrent() else { dismiss(); return }
    let document = document, options = options, old = layout
    let reflow = old?.options != options
    let requested = reflow ? 0 : page
    do {
      if reflow { try await Task.sleep(for: .milliseconds(100)) }
      if options.includesImages {
        for asset in document.images where photos[asset.id] == nil {
          guard let client else { throw ShareCardError.layout }
          let data = try await client.previewBytes(asset: asset)
          try Task.checkCancellation()
          guard isCurrent() else { dismiss(); return }
          let image = try await Task.detached(priority: .userInitiated) { () throws -> UIImage in
            guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 1800, kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary)
            else { throw ShareCardError.layout }
            return UIImage(cgImage: cg)
          }.value
          try Task.checkCancellation()
          guard isCurrent() else { dismiss(); return }
          photos[asset.id] = image
        }
      }
      let loadedPhotos = photos
      let task = Task.detached(priority: .userInitiated) { () throws -> (ShareCardLayout, UIImage, Int) in
        try Task.checkCancellation()
        let next: ShareCardLayout
        if let old, !reflow { next = old }
        else { next = try ShareCardLayout(document: document, options: options, photos: loadedPhotos) }
        let index = min(requested, max(0, next.ranges.count - 1))
        return (next, try next.image(page: index), index)
      }
      let result = try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
      guard !Task.isCancelled, isCurrent(), self.options == options, previewRevision == requestedRevision else { return }
      layout = result.0; preview = result.1; page = result.2; rendering = false
    } catch {
      guard !Task.isCancelled, isCurrent(), previewRevision == requestedRevision else { return }
      layout = nil; preview = nil
      if let shareError = error as? ShareCardError, case .font = shareError { self.error = shareError.localizedDescription }
      else { self.error = "The preview couldn’t be prepared. Try again, or turn off Include photos to share text only." }
      rendering = false
    }
  }
  private func prepareExport(all: Bool) {
    guard isCurrent(), !exporting, !rendering, let layout, layout.options == options else { return }
    exporting = true; error = nil
    let indices = all ? Array(layout.ranges.indices) : [page]
    exportTask = Task {
      do {
        let task = Task.detached(priority: .userInitiated) { try ShareCardExport(layout: layout, pages: indices) }
        let payload = try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
        guard !Task.isCancelled, isCurrent() else { return }
        export = payload
      } catch {
        if !Task.isCancelled { self.error = "The images couldn’t be prepared. Try sharing again." }
      }
      exporting = false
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
  deinit { try? FileManager.default.removeItem(at: directory) }
}
private struct ShareCardActivity: UIViewControllerRepresentable {
  let payload: ShareCardExport
  let onError: (String?) -> Void
  func makeUIViewController(context: Context) -> UIActivityViewController {
    let controller = UIActivityViewController(activityItems: payload.files, applicationActivities: nil)
    controller.completionWithItemsHandler = { [payload] _, _, _, error in
      // Keep only these generated images alive through activity completion.
      _ = payload
      if error != nil { DispatchQueue.main.async { onError("Sharing didn’t finish. Your preview is here; try again.") } }
    }
    return controller
  }
  func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
