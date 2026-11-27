import SwiftUI

private struct SettingsCloseKey: EnvironmentKey {
  static let defaultValue: (() -> Void)? = nil
}
extension EnvironmentValues {
  var closeSettings: (() -> Void)? {
    get { self[SettingsCloseKey.self] }
    set { self[SettingsCloseKey.self] = newValue }
  }
}
private struct SettingsDone: ViewModifier {
  @Environment(\.closeSettings) private var close
  func body(content: Content) -> some View {
    content.toolbar {
      if let close {
        ToolbarItem(placement: .topBarTrailing) {
          Button("Done", action: close).accessibilityIdentifier("settings-done")
        }
      }
    }
  }
}
extension View {
  func settingsDone() -> some View { modifier(SettingsDone()) }
}
