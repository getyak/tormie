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
  var opensViewer = false
  var alignment: Alignment = .center
  var reloadToken = 0
  var onFailure: (() -> Void)? = nil
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.verticalSizeClass) private var verticalSize
  @Environment(\.beforeOriginalPresentation) private var beforeOriginalPresentation
  @State private var availableWidth: CGFloat = 280
  @State private var photoPresentation: PhotoPresentation?
  @State private var image: UIImage?
  @State private var failed = false
  @State private var activeRequest: Request?
  var previewKey: MediaPreviewKey? {
    identity.map { MediaPreviewKey(identity: $0, asset: asset) }
  }
  private struct Request: Hashable {
    let key: MediaPreviewKey?
    let reloadToken: Int
  }
  private var request: Request { Request(key: previewKey, reloadToken: reloadToken) }
  private var currentImage: UIImage? { activeRequest == request ? image : nil }
  private var currentFailure: Bool { activeRequest == request && failed }
  private var fittedHeight: CGFloat {
    guard adaptive, let image = currentImage else { return height }
    return MediaDisplaySize.fit(pixelWidth: image.size.width, pixelHeight: image.size.height,
      availableWidth: availableWidth, maximumHeight: verticalSize == .compact ? min(height, 220) : height).height
  }
  var body: some View {
    ZStack(alignment: alignment) {
      if !adaptive || currentImage == nil { Color(.tertiarySystemFill) }
      if let image = currentImage {
        Image(uiImage: image).resizable().scaledToFit()
          .transition(.opacity)
      } else if currentFailure {
        VStack(spacing: 6) {
          Image(systemName: "photo.badge.exclamationmark").font(.title3)
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
          if !compact && !typeSize.isAccessibilitySize {
            Text("Preview unavailable").font(.caption)
          }
        }.foregroundStyle(.secondary).multilineTextAlignment(.center).padding(12)
      } else {
        VStack(spacing: 8) {
          ProgressView().controlSize(.small)
          if !compact && !typeSize.isAccessibilitySize {
            Text("Loading image…").font(.caption).foregroundStyle(.secondary)
          }
        }
      }
    }.frame(maxWidth: .infinity).frame(height: fittedHeight)
      .clipShape(RoundedRectangle(cornerRadius: 12))
      .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { availableWidth = max(1, $0) }
      .gesture(TapGesture().onEnded { openPhoto() }, including: opensViewer ? .all : .none)
      .fullScreenCover(item: $photoPresentation) { PhotoViewer(image: $0.image) }
      .onChange(of: request) { _, _ in photoPresentation = nil }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(currentFailure ? "Image preview unavailable"
        : (currentImage == nil ? "Loading image preview" : "Image preview"))
      .modifier(PhotoAccessibility(enabled: opensViewer, open: openPhoto))
      .task(id: request) { await load() }
      .onDisappear { image = nil; failed = false; activeRequest = nil }
  }
  private func openPhoto() {
    if opensViewer, let currentImage {
      beforeOriginalPresentation()
      photoPresentation = PhotoPresentation(image: currentImage)
    }
  }
  @MainActor private func load() async {
    let requested = request
    activeRequest = requested
    image = nil
    failed = false
    guard let client, let identity, let requestedKey = requested.key,
      asset.mimeType?.lowercased().hasPrefix("image/") == true,
      (try? WorkspaceIdentity(baseURL: client.baseURL, userID: identity.userID).origin) == identity.origin
    else { failed = true; onFailure?(); return }
    do {
      let thumbnail = try await MediaPreviewCache.shared.thumbnail(for: requestedKey) {
        try await client.previewBytes(asset: asset, rendition: true)
      }
      try Task.checkCancellation()
      // Decode/decompress before returning to the UI actor. Cold image arrivals
      // must not consume the frame in which a recycled row becomes visible.
      let decoded = await Task.detached(priority: .utility) {
        UIImage(data: thumbnail.data)?.preparingForDisplay()
      }.value
      try Task.checkCancellation()
      guard activeRequest == requested, let decoded else {
        if activeRequest == requested { failed = true; onFailure?() }
        return
      }
      withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { image = decoded }
    } catch {
      guard !Task.isCancelled, activeRequest == requested else { return }
      failed = true
      onFailure?()
    }
  }
}
