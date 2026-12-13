import Foundation
@main enum InterfaceLanguageTests {
  static func main() {
    precondition(InterfaceLanguage.resolve("system", preferred: ["fr", "zh-HK"]) == .traditional)
    precondition(InterfaceLanguage.resolve("system", preferred: ["zh-Hans-TW"]) == .simplified)
    precondition(InterfaceLanguage.resolve("system", preferred: ["zh-Latn", "ja-JP"]) == .japanese)
    precondition(InterfaceLanguage.resolve("en", preferred: ["ja"]) == .english)
    for message in InterfaceMessage.allCases {
      for language in InterfaceLanguage.allCases { precondition(!language.text(message).isEmpty) }
    }
    print("Interface languages passed")
  }
}
