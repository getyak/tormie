import Foundation
#if os(iOS)
import SwiftUI
import UIKit
import CoreText

// SF's legibility set adds bars to uppercase I and distinguishes l, 1 and 0.
// Keep the preferred text style, language fallback and the original text.
extension UIFont {
  static func tormieProse(_ style: UIFont.TextStyle, traits: UITraitCollection) -> UIFont {
    let original = UIFont.preferredFont(forTextStyle: style, compatibleWith: traits)
    let features: [[UIFontDescriptor.FeatureKey: Int]] = [
      [.type: kStylisticAlternativesType, .selector: kStylisticAltSixOnSelector]
    ]
    let descriptor = original.fontDescriptor.addingAttributes([.featureSettings: features])
    return UIFont(descriptor: descriptor, size: 0)
  }
}

extension Font {
  static func tormieProse(_ style: UIFont.TextStyle, size: DynamicTypeSize) -> Font {
    let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
    return Font(UIFont.tormieProse(style, traits: traits) as CTFont)
  }
}

extension EnvironmentValues {
  @Entry var interfaceLanguage = InterfaceLanguage.resolve("system")
  @Entry var interfacePreference: Binding<String> = .constant("system")
}
#endif

enum InterfaceLanguage: String, CaseIterable, Sendable {
  case english = "en", simplified = "zh-Hans", traditional = "zh-Hant", japanese = "ja"

  var name: String {
    switch self {
    case .english: "English"
    case .simplified: "简体中文"
    case .traditional: "繁體中文"
    case .japanese: "日本語"
    }
  }

  func text(_ message: InterfaceMessage) -> String {
    switch self {
    case .english: message.values[0]
    case .simplified: message.values[1]
    case .traditional: message.values[2]
    case .japanese: message.values[3]
    }
  }

  static func resolve(_ choice: String, preferred: [String] = Locale.preferredLanguages) -> Self {
    if let explicit = Self(rawValue: choice) { return explicit }
    for identifier in preferred {
      let parts = identifier.lowercased().split(separator: "-")
      switch parts.first {
      case "ja": return .japanese
      case "en": return .english
      case "zh":
        let qualifiers = parts.dropFirst().prefix { $0.count > 1 }
        if let script = qualifiers.first(where: { $0.count == 4 }) {
          if script == "hant" { return .traditional }
          if script == "hans" { return .simplified }
          continue
        }
        return qualifiers.contains(where: { ["tw", "hk", "mo"].contains(String($0)) }) ? .traditional : .simplified
      default: continue
      }
    }
    return .english
  }
}
