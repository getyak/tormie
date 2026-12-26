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
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.closeSettings) private var close
  let isRoot: Bool
  func body(content: Content) -> some View {
    content.workspaceList().toolbar {
      if let close {
        ToolbarItem(placement: isRoot ? .topBarLeading : .topBarTrailing) {
          if isRoot {
            WorkspaceCloseButton(action: close).accessibilityIdentifier("settings-done")
          } else {
            Button(language.text(.iosDone), action: close).accessibilityIdentifier("settings-done")
          }
        }
      }
    }
  }
}
extension View {
  func settingsDone(isRoot: Bool = false) -> some View { modifier(SettingsDone(isRoot: isRoot)) }
}
