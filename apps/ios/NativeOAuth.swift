import AuthenticationServices
import Foundation
import SwiftUI
import UIKit

/// Apple's system artwork and accessibility, driving the existing server OAuth flow.
/// SignInWithAppleButton would start a different native credential exchange.
struct AppleSignInControl: UIViewRepresentable {
  var enabled: Bool
  var reduceMotion: Bool
  var action: () -> Void
  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeUIView(context: Context) -> ASAuthorizationAppleIDButton {
    let button = ASAuthorizationAppleIDButton(type: .continue, style: .black)
    button.cornerRadius = 16
    button.addTarget(context.coordinator, action: #selector(Coordinator.press(_:)), for: .touchDown)
    button.addTarget(context.coordinator, action: #selector(Coordinator.commit(_:)), for: .touchUpInside)
    button.addTarget(context.coordinator, action: #selector(Coordinator.releasePress(_:)),
      for: [.touchUpOutside, .touchCancel, .touchDragExit])
    button.addTarget(context.coordinator, action: #selector(Coordinator.press(_:)), for: .touchDragEnter)
    return button
  }
  func updateUIView(_ button: ASAuthorizationAppleIDButton, context: Context) {
    context.coordinator.parent = self
    button.isEnabled = enabled
    button.alpha = enabled ? 1 : 0.45
    if !enabled { button.transform = .identity }
  }
  @MainActor final class Coordinator: NSObject {
    var parent: AppleSignInControl
    private var pressed = false
    init(_ parent: AppleSignInControl) { self.parent = parent }
    @objc func press(_ sender: UIControl) {
      guard parent.enabled, !pressed else { return }
      pressed = true
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
      guard !parent.reduceMotion else { return }
      UIView.animate(springDuration: 0.18, bounce: 0) {
        sender.transform = CGAffineTransform(scaleX: 0.98, y: 0.98)
      }
    }
    @objc func releasePress(_ sender: UIControl) {
      pressed = false
      UIView.animate(springDuration: 0.18, bounce: 0) { sender.transform = .identity }
    }
    @objc func commit(_ sender: UIControl) {
      releasePress(sender)
      guard parent.enabled else { return }
      parent.action()
    }
  }
}

@MainActor final class NativeOAuth: NSObject, ASWebAuthenticationPresentationContextProviding {
  private var session: ASWebAuthenticationSession?
  private var anchor: UIWindow?
  func code(baseURL: URL, provider: String, startURL: URL? = nil) async throws -> String {
    guard
      let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first(
        where: { $0.activationState == .foregroundActive })
    else { throw WorkspaceError.server("Open the app to continue signing in.") }
    anchor = scene.windows.first(where: { $0.isKeyWindow }) ?? UIWindow(windowScene: scene)
    guard ["google", "apple"].contains(provider) else { throw WorkspaceError.providerUnavailable }
    var parts = URLComponents(
      url: baseURL.appendingPathComponent("api/v1/auth/" + provider + "/start"),
      resolvingAgainstBaseURL: false)!
    parts.queryItems = [
      URLQueryItem(name: "client", value: "native"),
      URLQueryItem(name: "redirect_uri", value: "tormie://auth-callback"),
    ]
    guard let ordinary = parts.url else { throw WorkspaceError.invalidServer }
    let url = try startURL.map { try NativeIdentityLink.url($0.absoluteString, baseURL: baseURL) } ?? ordinary
    return try await withCheckedThrowingContinuation { continuation in
      let next = ASWebAuthenticationSession(url: url, callbackURLScheme: "tormie") {
        [weak self] callback, error in
        Task { @MainActor in self?.session = nil }
        if let error {
          continuation.resume(throwing: error)
          return
        }
        guard let callback, callback.scheme == "tormie", callback.host == "auth-callback",
          callback.user == nil, callback.password == nil,
          let components = URLComponents(url: callback, resolvingAgainstBaseURL: false),
          let code = components.queryItems?.first(where: { $0.name == "code" })?.value,
          !code.isEmpty
        else {
          continuation.resume(throwing: WorkspaceError.invalidResponse)
          return
        }
        continuation.resume(returning: code)
      }
      next.presentationContextProvider = self
      next.prefersEphemeralWebBrowserSession = true
      session = next
      if !next.start() {
        session = nil
        continuation.resume(
          throwing: WorkspaceError.server("Sign-in could not open. Please try again."))
      }
    }
  }
  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    guard let anchor else {
      preconditionFailure("An authentication window is established before starting a session.")
    }
    return anchor
  }
}
