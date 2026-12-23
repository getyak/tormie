import Photos
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The system picker needs no library permission. Chat requests recent-photo
/// access on open; other capture surfaces retain their explicit opt-in.
struct ChatAttachmentPicker: View {
  let disabled: Bool
  let photos: () -> Void
  let files: () -> Void
  let text: () -> Void
  let selectRecent: (URL, String) async -> Void
  let onPreparing: (Bool) -> Void
  var textTitle = "Text"
  var isNote = false
  var requestsPhotoAccessOnOpen = false
  var voice: (() -> Void)? = nil
  @State private var recent: [PHAsset] = []
  @State private var authorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
  @State private var loading = false
  @State private var failure: String?
  @State private var work: Task<Void, Never>?
  @State private var activeRequest: UUID?
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.interfaceLanguage) private var language
  private var allowed: Bool { authorization == .authorized || authorization == .limited }
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      // Four sources read as one 2×2 set; three stay on a single row.
      if let voice {
        Grid(horizontalSpacing: 8, verticalSpacing: 8) {
          GridRow {
            action(language.text(.iosAttachPhotos), symbol: "photo", perform: photos)
            action(language.text(.iosAttachFiles), symbol: "folder", perform: files)
          }
          GridRow {
            action(textTitle, symbol: "text.cursor", perform: text)
            action(language.text(.iosAttachVoice), symbol: "mic", label: language.text(.iosChatVoiceMessage), identifier: "chat-voice-fallback", perform: voice)
          }
        }
      } else {
        HStack(spacing: 8) {
          action(language.text(.iosAttachPhotos), symbol: "photo", perform: photos)
          action(language.text(.iosAttachFiles), symbol: "folder", perform: files)
          action(textTitle, symbol: "text.cursor", perform: text)
        }
      }
      if allowed, !recent.isEmpty {
        Text(language.text(.iosRecentPhotos)).font(.caption.weight(.medium)).foregroundStyle(.secondary)
        ScrollView(.horizontal) {
          HStack(spacing: 8) {
            ForEach(recent, id: \.localIdentifier) { asset in
              Button { work = Task { await choose(asset) } } label: { RecentPhotoThumbnail(asset: asset) }
                .buttonStyle(TormiePressStyle()).disabled(disabled || loading)
                .accessibilityLabel(language.text(.iosAttachRecentPhoto) + (asset.creationDate.map { ", " + $0.formatted(date: .abbreviated, time: .shortened) } ?? "")).accessibilityHint(language.text(isNote ? .iosRecentPhotoNoteHint : .iosRecentPhotoMessageHint))
            }
          }
        }.scrollIndicators(.hidden).frame(height: 76).accessibilityIdentifier("chat-recent-photos")
      } else if !allowed {
        if authorization == .notDetermined, !requestsPhotoAccessOnOpen {
          Button {
            Task { authorization = await PHPhotoLibrary.requestAuthorization(for: .readWrite); refresh() }
          } label: { Label(language.text(.iosShowRecentPhotos), systemImage: "photo.on.rectangle").font(.footnote).frame(minHeight: 44) }
            .disabled(disabled || loading).accessibilityIdentifier("chat-enable-recent-photos")
        } else if authorization == .denied || authorization == .restricted {
          // A refused user needs the way out, not a hint that repeats what they just declined.
          Text(language.text(.iosRecentPhotosOff))
            .font(.caption).foregroundStyle(.secondary)
          Button {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
          } label: { Label(language.text(.navOpen), systemImage: "gearshape").font(.footnote).frame(minHeight: 44) }
            .disabled(disabled || loading).accessibilityIdentifier("chat-open-photo-settings")
        } else if authorization != .notDetermined {
          Text(language.text(.iosUsePhotosLibrary)).font(.caption).foregroundStyle(.secondary)
        }
      } else {
        Text(language.text(authorization == .limited ? .iosSharedPhotosHere : .iosNoRecentPhotos))
          .font(.caption).foregroundStyle(.secondary)
      }
      if loading {
        HStack {
          ProgressView(language.text(.iosPreparingPhoto)).font(.caption)
          Spacer()
          Button(language.text(.iosCancel)) { activeRequest = nil; work?.cancel(); loading = false; onPreparing(false) }
            .font(.footnote).frame(minHeight: 44)
        }
      }
      if let failure { Text(failure).font(.caption).foregroundStyle(.secondary) }
    }.padding(12).background(liveSurface.opacity(0.65), in: RoundedRectangle(cornerRadius: 20))
      .task {
        if requestsPhotoAccessOnOpen, PHPhotoLibrary.authorizationStatus(for: .readWrite) == .notDetermined {
          _ = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        }
        guard !Task.isCancelled else { return }
        refresh()
      }.onChange(of: scenePhase) { _, phase in if phase == .active { refresh() } }
      .onDisappear { activeRequest = nil; work?.cancel(); onPreparing(false) }
      .accessibilityElement(children: .contain).accessibilityIdentifier("chat-attachment-tray")
  }
  @ViewBuilder private func action(_ title: String, symbol: String, label: String? = nil, identifier: String? = nil, perform: @escaping () -> Void) -> some View {
    let button = Button(action: perform) {
      Label(title, systemImage: symbol).font(.subheadline).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
        .background(.background.opacity(0.85), in: RoundedRectangle(cornerRadius: 14))
    }.buttonStyle(TormiePressStyle()).disabled(disabled || loading)
    if let identifier { button.accessibilityLabel(label ?? title).accessibilityIdentifier(identifier) } else { button }
  }
  private func refresh() {
    authorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    guard allowed else { recent = []; return }
    let options = PHFetchOptions()
    options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
    options.fetchLimit = 12
    let assets = PHAsset.fetchAssets(with: .image, options: options)
    var result: [PHAsset] = []
    assets.enumerateObjects { asset, _, _ in result.append(asset) }
    recent = result
  }
  private func choose(_ asset: PHAsset) async {
    guard !disabled, !loading else { return }
    let attempt = UUID(); activeRequest = attempt
    loading = true; failure = nil; onPreparing(true)
    defer { if activeRequest == attempt { activeRequest = nil; loading = false; onPreparing(false) } }
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Tormie-Recent-Photo/" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    do {
      guard let resource = PHAssetResource.assetResources(for: asset).first(where: { $0.type == .photo }) else { throw ChatMediaError.missing }
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let file = folder.appendingPathComponent(URL(fileURLWithPath: resource.originalFilename).lastPathComponent)
      let options = PHAssetResourceRequestOptions(); options.isNetworkAccessAllowed = true
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
        PHAssetResourceManager.default().writeData(for: resource, toFile: file, options: options) { error in
          if let error { continuation.resume(throwing: error) } else { continuation.resume() }
        }
      }
      try Task.checkCancellation()
      guard activeRequest == attempt else { return }
      guard (try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0) <= ChatMediaStore.maximumBytes else { throw ChatMediaError.tooLarge }
      await selectRecent(file, UTType(resource.uniformTypeIdentifier)?.preferredMIMEType ?? "image/jpeg")
    } catch {
      if activeRequest == attempt, !Task.isCancelled {
        failure = language.text(.iosPhotoOpenFailed)
      }
    }
  }
}

private struct RecentPhotoThumbnail: View {
  let asset: PHAsset
  @State private var image: UIImage?
  @State private var request: PHImageRequestID?
  var body: some View {
    ZStack {
      liveGreen.opacity(0.08)
      if let image { Image(uiImage: image).resizable().scaledToFill() }
      else { Image(systemName: "photo").foregroundStyle(.secondary) }
    }.frame(width: 76, height: 76).clipShape(RoundedRectangle(cornerRadius: 12))
      .task(id: asset.localIdentifier) {
        let options = PHImageRequestOptions(); options.deliveryMode = .opportunistic; options.isNetworkAccessAllowed = false
        request = PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: 180, height: 180), contentMode: .aspectFill, options: options) { value, info in
          guard info?[PHImageCancelledKey] as? Bool != true else { return }
          Task { @MainActor in image = value }
        }
      }.onDisappear { if let request { PHImageManager.default().cancelImageRequest(request) }; image = nil }
  }
}

/// Both capture surfaces share the native bottom presentation, with distinct
/// text destinations and their existing owner-bound draft stores.
struct NativeAttachmentPanel: View {
  let title: String
  let textTitle: String
  let disabled: Bool
  let photos: () -> Void
  let files: () -> Void
  let text: () -> Void
  let selectRecent: (URL, String) async -> Void
  let onPreparing: (Bool) -> Void
  var requestsPhotoAccessOnOpen = false
  var voice: (() -> Void)? = nil
  var savedRecording: (() -> Void)? = nil
  var contextLabel: String? = nil
  @Environment(\.interfaceLanguage) private var language
  var isNote = false
  var showsAttachments = true
  var sendMessageOnly: (() -> Void)? = nil
  var canvas: Color = livePaper
  @Environment(\.dismiss) private var dismiss
  @Environment(\.dynamicTypeSize) private var typeSize
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          if let savedRecording {
            Button(action: savedRecording) {
              Label(language.text(.iosSavedRecording), systemImage: "waveform")
                .frame(maxWidth: .infinity, minHeight: 44)
            }.accessibilityIdentifier("chat-saved-recording")
          }
          if let sendMessageOnly {
            Button(action: sendMessageOnly) { Label(language.text(.chatOnly), systemImage: "bubble.left")
              .font(.subheadline).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
              .background(.background.opacity(0.85), in: RoundedRectangle(cornerRadius: 14)) }
              .buttonStyle(TormiePressStyle()).disabled(disabled)
              .accessibilityHint(language.text(.iosMessageOnlyHint))
              .accessibilityIdentifier("chat-send-message-only")
          }
          // No headline: it only repeated the buttons directly beneath it.
          if showsAttachments {
            ChatAttachmentPicker(disabled: disabled, photos: photos, files: files,
              text: text, selectRecent: selectRecent, onPreparing: onPreparing, textTitle: textTitle, isNote: isNote,
              requestsPhotoAccessOnOpen: requestsPhotoAccessOnOpen, voice: voice)
          }
          if let contextLabel {
            Text(contextLabel).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
              .accessibilityIdentifier("conversation-context-usage")
          }
        }.padding(20)
      }.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button(language.text(.iosDone)) { dismiss() } } }
    }.presentationDetents(typeSize.isAccessibilitySize ? [.large] : [.height(voice == nil ? 310 : 340), .large])
      .presentationDragIndicator(.visible)
      .presentationBackground(canvas)
  }
}
