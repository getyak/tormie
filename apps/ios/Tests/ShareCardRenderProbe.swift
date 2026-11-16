// Synthetic UIKit renderer proof. Compile for Simulator with the real share sources.
import UIKit
import SwiftUI

@main struct ShareCardRenderProbe: App {
  var sample: ShareCardDocument {
    var document = ShareCardDocument(title: "Note", blocks: [ShareCardBlock(text: "把日子过慢一点，\n让值得记住的事浮上来。")], date: "2026-11-14T02:30:00Z")
    if ProcessInfo.processInfo.environment["TORMIE_SHARE_PROOF_LONG"] == "1" {
      document.blocks = [ShareCardBlock(text: String(repeating: "今天沿着河边散步，把看见的小事慢慢记下来。\n\n", count: 60))]
    }
    return document
  }
  var body: some Scene {
    WindowGroup {
      ShareCardStudio(document: sample).task {
        do { try prove() } catch { fatalError("Share render proof failed: \(error)") }
      }
    }
  }
  func save(_ image: UIImage, at url: URL) throws {
    try image.pngData()!.write(to: url)
    let format = UIGraphicsImageRendererFormat(); format.scale = 1
    let size = CGSize(width: 360, height: (image.size.height / 3).rounded())
    let reduced = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    try reduced.pngData()!.write(to: url.deletingPathExtension().appendingPathExtension("360.png"))
  }
  func prove() throws {
    let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    let short = "把日子过慢一点，\n让值得记住的事浮上来。"
    let paragraph = "今天没有急着回家，沿着河边多走了一站。路过的店正在收椅子，有人在门口浇花，水顺着台阶慢慢流下来。\n\n这些事平时也在发生。只是今天，我终于有空看见了。"
    var cases: [(String, String, ShareCardStyle)] = [("short", short, .paper), ("paragraph", paragraph, .paper), ("marker", paragraph, .botanical), ("mixed", "今天的灵感来自一句话：\n“Pay attention. Be astonished. Tell about it.”\n\n先认真看，再慢慢记。👩🏽‍🚀", .editorial), ("long", String(repeating: paragraph + "\n\n", count: 8), .paper)]
    cases += ShareCardStyle.allCases.map { ("template-" + $0.rawValue, paragraph, $0) }
    var evidence: [[String: Any]] = []
    for (name, text, style) in cases {
      let document = ShareCardDocument(title: "Note", blocks: [ShareCardBlock(text: text)])
      var options = ShareCardOptions(); options.style = style
      let layout = try ShareCardLayout(document: document, options: options)
      precondition(layout.ranges.reduce(0) { $0 + $1.length } == layout.attributed.length)
      precondition(layout.reconstructedText == document.copyText)
      if name == "long" { precondition(layout.ranges.count == 1 && layout.pages[0].size.height > 1440) }
      for page in layout.ranges.indices {
        let image = try layout.image(page: page)
        try save(image, at: directory.appendingPathComponent("native-\(name)-\(page).png"))
        precondition(image.size.height >= 720 && image.size.height <= 12000)
        precondition(layout.pages[page].content.minY >= style.typography.top)
      }
      let font = layout.attributed.attribute(.font, at: 0, effectiveRange: nil) as? UIFont
      if style == .editorial { precondition(font?.fontName == "TormieBook-Regular") }
      if style == .terracotta { precondition(font?.fontName == "TormieCursive-Regular") }
      evidence.append(["case": name, "pages": layout.ranges.count, "exactRangeCoverage": true, "font": font?.fontName ?? "unknown"])
    }
    let hugeDocument = ShareCardDocument(title: "Note", blocks: [ShareCardBlock(text: String(repeating: paragraph, count: 90))])
    for font in ShareCardFont.allCases {
      for alignment in ShareCardAlignment.allCases {
        let document = ShareCardDocument(title: "Note", blocks: [ShareCardBlock(text: "Synthetic: An unexpected afternoon.\n合成示例：把今天记下来。")], date: "2026-11-14T02:30:00Z")
        var options = ShareCardOptions(); options.font = font; options.alignment = alignment
        options.showsTime = true; options.showsCount = true
        let layout = try ShareCardLayout(document: document, options: options)
        precondition(layout.reconstructedText == document.copyText)
        precondition(document.metadata(options).contains("1 record"))
        let paragraph = layout.attributed.attribute(.paragraphStyle, at: 0, effectiveRange: nil) as! NSParagraphStyle
        precondition(paragraph.alignment == (alignment == .center ? .center : alignment == .right ? .right : .left))
        let image = try layout.image(page: 0)
        if alignment == .center { try save(image, at: directory.appendingPathComponent("native-font-\(font.rawValue).png")) }
        evidence.append(["case": "font-\(font.rawValue)-\(alignment.rawValue)", "exactRangeCoverage": true, "metadata": true])
      }
    }
    let hugeLayout = try ShareCardLayout(document: hugeDocument, options: ShareCardOptions())
    precondition(hugeLayout.pages.count > 1 && hugeLayout.pages.allSatisfy { $0.size.height <= 12000 })
    precondition(hugeLayout.ranges.reduce(0) { $0 + $1.length } == hugeLayout.attributed.length)
    precondition(hugeLayout.reconstructedText == hugeDocument.copyText)
    evidence.append(["case": "very-long", "pages": hugeLayout.pages.count, "exactRangeCoverage": true])
    let photo = UIGraphicsImageRenderer(size: CGSize(width: 1200, height: 600)).image { c in
      UIColor(red: 0.83, green: 0.86, blue: 0.70, alpha: 1).setFill();c.fill(CGRect(x: 0, y: 0, width: 1200, height: 600))
      UIColor.red.setFill();c.fill(CGRect(x: 0, y: 0, width: 80, height: 600))
      UIColor.blue.setFill();c.fill(CGRect(x: 1120, y: 0, width: 80, height: 600))
    }
    let asset = ServiceAsset(id: "synthetic-photo", mimeType: "image/png")
    for (name, text) in [("photo", "合成示例：窗外下雨了，今天就在这里慢慢写。"), ("photo-only", "")] {
      let document = ShareCardDocument(title: "Note", blocks: [ShareCardBlock(text: text)], images: [asset])
      let layout = try ShareCardLayout(document: document, options: ShareCardOptions(), photos: [asset.id: photo])
      let image = try layout.image(page: 0)
      precondition(layout.pages[0].photos[0].rect.width / layout.pages[0].photos[0].rect.height == 2)
      try save(image, at: directory.appendingPathComponent("native-\(name)-0.png"))
      evidence.append(["case": name, "pages": layout.ranges.count, "aspectPreserved": true])
    }
    try JSONSerialization.data(withJSONObject: evidence, options: .prettyPrinted).write(to: directory.appendingPathComponent("native-proof.json"))
  }
}
let liveGreen = Color(red: 0.216, green: 0.353, blue: 0.294)
