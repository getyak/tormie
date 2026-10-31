import SwiftUI
import UIKit

/// Display only. The surrounding record/source owns its button and original-opening action.
struct LiveImagePreview: View {
  let client: ServiceClient?
  let identity: WorkspaceIdentity?
  let asset: ServiceAsset
  var height: CGFloat = 160
  var compact = false
  var reloadToken = 0
  var onFailure: (() -> Void)? = nil
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.dynamicTypeSize) private var typeSize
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
  var body: some View {
    ZStack {
      Color(.tertiarySystemFill)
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
    }.frame(maxWidth: .infinity).frame(height: height)
      .clipShape(RoundedRectangle(cornerRadius: 12))
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(currentFailure ? "Image preview unavailable"
        : (currentImage == nil ? "Loading image preview" : "Image preview"))
      .task(id: request) { await load() }
      .onDisappear { image = nil; failed = false; activeRequest = nil }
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
        try await client.previewBytes(asset: asset)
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
