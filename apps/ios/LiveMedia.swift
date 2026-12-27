import SwiftUI
import UIKit

extension EnvironmentValues {
  @Entry var beforeOriginalPresentation: () -> Void = {}
}

/// Display only. The surrounding record/source owns its button and original-opening action.
struct LiveImagePreview: View {
  let client: ServiceClient?
  let identity: WorkspaceIdentity?
  let asset: ServiceAsset
  var height: CGFloat = 160
  var compact = false
  var adaptive = false
  var placeholderHeight: CGFloat? = nil
  var cropsThumbnail = false
  var opensViewer = false
  var allowsRetry = false
  var alignment: Alignment = .center
  var reloadToken = 0
  var onFailure: (() -> Void)? = nil
  var onLoaded: (() -> Void)? = nil
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.verticalSizeClass) private var verticalSize
  @Environment(\.beforeOriginalPresentation) private var beforeOriginalPresentation
  @Environment(\.recordPhotoLoader) private var recordPhotoLoader
  @State private var availableWidth: CGFloat = 280
  @State private var photoPresentation: PhotoPresentation?
  @State private var image: UIImage?
  @State private var failed = false
  @State private var retryAttempt = 0
  @State private var activeRequest: Request?
  var previewKey: MediaPreviewKey? {
    identity.map {
      if recordPhotoLoader != nil, let local = MediaPreviewKey(identity: $0, recordPhoto: asset) { return local }
      return MediaPreviewKey(identity: $0, asset: asset)
    }
  }
  private struct Request: Hashable {
    let key: MediaPreviewKey?
    let assetID: String
    let reloadToken: Int
    let retryAttempt: Int
  }
  private var request: Request {
    Request(key: previewKey, assetID: asset.id, reloadToken: reloadToken, retryAttempt: retryAttempt)
  }
  private var currentImage: UIImage? { activeRequest?.key == request.key ? image : nil }
  private var currentFailure: Bool { activeRequest == request && failed }
  private var canRetry: Bool { allowsRetry && currentFailure }
  private var fittedHeight: CGFloat {
    guard adaptive, let image = currentImage else { return placeholderHeight ?? height }
    return MediaDisplaySize.fit(pixelWidth: image.size.width, pixelHeight: image.size.height,
      availableWidth: availableWidth, maximumHeight: verticalSize == .compact ? min(height, 220) : height).height
  }
  var body: some View {
    ZStack(alignment: alignment) {
      if !adaptive || currentImage == nil { Color(.tertiarySystemFill) }
      if let image = currentImage {
        if cropsThumbnail {
          GeometryReader { geometry in
            Image(uiImage: image).resizable().scaledToFill()
              .frame(width: geometry.size.width, height: geometry.size.height)
              .clipped()
          }.transition(.opacity)
        } else {
          Image(uiImage: image).resizable().scaledToFit().transition(.opacity)
        }
      } else if currentFailure {
        VStack(spacing: 6) {
          Image(systemName: "photo.badge.exclamationmark").font(.title3)
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
          if !compact && !typeSize.isAccessibilitySize {
            Text(language.text(canRetry ? .iosImageTapReload : .chatPreviewUnavailable)).font(.caption)
          }
        }.foregroundStyle(.secondary).multilineTextAlignment(.center).padding(12)
      } else {
        VStack(spacing: 8) {
          ProgressView().controlSize(.small)
          if !compact && !typeSize.isAccessibilitySize {
            Text(language.text(.iosImageLoading)).font(.caption).foregroundStyle(.secondary)
          }
        }
      }
    }.frame(maxWidth: .infinity).frame(height: fittedHeight)
      .clipShape(RoundedRectangle(cornerRadius: 12))
      .contentShape(Rectangle())
      .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { availableWidth = max(1, $0) }
      .gesture(TapGesture().onEnded { activatePreview() }, including: opensViewer || canRetry ? .all : .none)
      .fullScreenCover(item: $photoPresentation) { PhotoViewer(image: $0.image) }
      .onChange(of: previewKey) { _, _ in photoPresentation = nil }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(canRetry ? language.text(.iosImageReloadLabel) : currentFailure ? language.text(.iosImageUnavailableLabel)
        : (currentImage == nil ? language.text(.iosImageLoadingLabel) : language.text(.iosImagePreviewLabel)))
      .modifier(PhotoAccessibility(enabled: opensViewer || canRetry, open: activatePreview))
      .task(id: request) { await load() }
      .onDisappear { image = nil; failed = false; activeRequest = nil }
  }
  private func activatePreview() {
    if canRetry {
      retryAttempt += 1
      return
    }
    if opensViewer, let currentImage {
      beforeOriginalPresentation()
      photoPresentation = PhotoPresentation(image: currentImage)
    }
  }
  @MainActor private func load() async {
    let requested = request
    if activeRequest?.key != requested.key { image = nil }
    activeRequest = requested
    failed = false
    guard let identity, requested.key != nil,
      asset.mimeType?.lowercased().hasPrefix("image/") == true else { failed = true; onFailure?(); return }
    do {
      let decoded = try await MediaPreviewCache.displayImage(asset: asset, owner: identity, client: client,
        localPhoto: recordPhotoLoader)
      guard activeRequest == requested else { return }
      withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { image = decoded }
      onLoaded?()
    } catch {
      guard !Task.isCancelled, activeRequest == requested else { return }
      if image == nil {
        failed = true
        onFailure?()
      }
    }
  }
}

/// The feed shows a contact sheet. Opening the group replaces thumbnails
/// with uncropped images, each with its own zoomable viewer.
struct RecordPhotoGroup: View {
  let client: ServiceClient?
  let identity: WorkspaceIdentity?
  let assets: [ServiceAsset]
  let recordID: String
  var maximumHeight: CGFloat = 260
  @State private var expanded = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.interfaceLanguage) private var language
  @ScaledMetric(relativeTo: .body) private var thumbnailHeight: CGFloat = 78

  var body: some View {
    if !assets.isEmpty {
      VStack(alignment: .leading, spacing: 6) {
        if assets.count == 1 || expanded {
          LazyVStack(alignment: .leading, spacing: 10) {
            ForEach(assets) { asset in
              LiveImagePreview(client: client, identity: identity, asset: asset, height: maximumHeight,
                adaptive: true, placeholderHeight: 96, opensViewer: true, allowsRetry: true, alignment: .leading)
                .accessibilityIdentifier(imageIdentifier(asset))
            }
          }
        } else {
          HStack(spacing: 6) {
            ForEach(assets.prefix(3)) { asset in
              LiveImagePreview(client: client, identity: identity, asset: asset,
                height: min(thumbnailHeight, 110), compact: true, cropsThumbnail: true, opensViewer: true, allowsRetry: true)
                .accessibilityIdentifier(imageIdentifier(asset))
            }
          }
        }
        if assets.count > 1 { disclosure }
      }.onChange(of: recordID) { _, _ in expanded = false }
    }
  }
  private var disclosure: some View {
    Button {
      withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.18)) { expanded.toggle() }
    } label: {
      Label(expanded ? language.text(.iosPhotosCollapse) : assets.count > 3
        ? language.text(.iosPhotosViewAll).replacingOccurrences(of: "{count}", with: String(assets.count))
        : language.text(.iosPhotosCount).replacingOccurrences(of: "{count}", with: String(assets.count)),
        systemImage: expanded ? "chevron.up" : "chevron.down")
        .font(.footnote.weight(.medium))
        .frame(minHeight: 44, alignment: .leading)
    }.buttonStyle(.plain).foregroundStyle(.secondary)
      .accessibilityHint(language.text(expanded ? .iosPhotosShowCompact : .iosPhotosShowOriginal))
      .accessibilityIdentifier("record-photo-group-" + recordID)
  }

  private func imageIdentifier(_ asset: ServiceAsset) -> String {
    "record-image-" + recordID + (asset.id == assets.first?.id ? "" : "-" + asset.id)
  }
}
