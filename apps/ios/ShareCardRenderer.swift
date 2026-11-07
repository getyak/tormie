import UIKit
import CoreText

struct ShareCardPalette {
  let paper: UIColor
  let ink: UIColor
  let accent: UIColor
  init(_ style: ShareCardStyle) {
    let values: (UInt32, UInt32, UInt32)
    switch style {
    case .paper: values = (0xF6F2E8, 0x292D29, 0x52624B)
    case .editorial: values = (0xFFFFFF, 0x202822, 0x3D5948)
    case .botanical: values = (0xE4EBE0, 0x263C30, 0x46634D)
    case .midnight: values = (0x202D38, 0xF3F0E8, 0xB5D1C3)
    case .terracotta: values = (0xF4E6DA, 0x4F312B, 0x955A45)
    case .postcard: values = (0xEDF2F7, 0x2C3C52, 0x4B6588)
    }
    func color(_ value: UInt32) -> UIColor {
      UIColor(red: CGFloat(value >> 16) / 255, green: CGFloat((value >> 8) & 255) / 255,
        blue: CGFloat(value & 255) / 255, alpha: 1)
    }
    paper = color(values.0); ink = color(values.1); accent = color(values.2)
  }
}

/// Layout retains attributed text and page ranges, never every page bitmap.
/// CoreText's visible range drives both the preview and exported PNG.
final class ShareCardLayout: @unchecked Sendable {
  let document: ShareCardDocument
  let options: ShareCardOptions
  let attributed: NSAttributedString
  let ranges: [NSRange]
  let size: CGSize
  let content: CGRect
  private let framesetter: CTFramesetter
  private let authorRanges: [(NSRange, String)]
  init(document: ShareCardDocument, options: ShareCardOptions) throws {
    self.document = document; self.options = options
    size = CGSize(width: 1080, height: CGFloat(options.format.height))
    content = CGRect(x: 96, y: 230, width: 888, height: CGFloat(options.format.height) - 370)
    let palette = ShareCardPalette(options.style)
    let regular = UIFont.systemFont(ofSize: options.textSize)
    let font = options.style.serif
      ? UIFont(descriptor: regular.fontDescriptor.withDesign(.serif) ?? regular.fontDescriptor, size: options.textSize)
      : regular
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing = options.textSize * 0.32
    paragraph.paragraphSpacing = options.textSize * 0.4
    paragraph.lineBreakMode = .byWordWrapping
    let text = NSMutableAttributedString(string: "")
    var authors: [(NSRange, String)] = []
    for (index, block) in document.blocks.enumerated() {
      if index > 0 { text.append(NSAttributedString(string: "\n\n")) }
      if let author = block.author {
        text.append(NSAttributedString(string: author + "\n", attributes: [
          .font: UIFont.systemFont(ofSize: 28, weight: .semibold), .foregroundColor: palette.accent, .paragraphStyle: paragraph]))
      }
      // The renderer does not rewrite originals or remove Markdown characters.
      let start = text.length
      text.append(NSAttributedString(string: block.text, attributes: [
        .font: font, .foregroundColor: palette.ink, .paragraphStyle: paragraph]))
      if let author = block.author { authors.append((NSRange(location: start, length: text.length - start), author)) }
    }
    authorRanges = authors
    attributed = text
    framesetter = CTFramesetterCreateWithAttributedString(text)
    var pages: [NSRange] = [], offset = 0
    let path = CGPath(rect: CGRect(origin: .zero, size: content.size), transform: nil)
    while offset < text.length {
      let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: offset, length: 0), path, nil)
      let visible = CTFrameGetVisibleStringRange(frame)
      guard visible.length > 0 else { throw ShareCardError.layout }
      pages.append(NSRange(location: offset, length: visible.length)); offset += visible.length
    }
    ranges = pages
  }
  func image(page: Int) throws -> UIImage {
    guard ranges.indices.contains(page) else { throw ShareCardError.layout }
    let palette = ShareCardPalette(options.style)
    let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true
    return UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      let cg = renderer.cgContext
      palette.paper.setFill(); cg.fill(CGRect(origin: .zero, size: size))
      palette.accent.setStroke(); palette.accent.setFill()
      switch options.style {
      case .paper:
        cg.setLineWidth(1); cg.move(to: CGPoint(x: 96, y: 187)); cg.addLine(to: CGPoint(x: 984, y: 187)); cg.strokePath()
      case .editorial:
        draw("“", x: 85, y: 12, font: .systemFont(ofSize: 180, weight: .light), color: palette.accent)
      case .botanical:
        cg.setLineWidth(2); cg.stroke(CGRect(x: 48, y: 48, width: 984, height: size.height - 96))
        cg.fillEllipse(in: CGRect(x: 930, y: 100, width: 18, height: 40))
      case .midnight:
        cg.fill(CGRect(x: 96, y: 96, width: 56, height: 4))
      case .terracotta:
        cg.fill(CGRect(x: 0, y: 0, width: 20, height: size.height))
        cg.fillEllipse(in: CGRect(x: 924, y: 94, width: 40, height: 40))
      case .postcard:
        cg.setLineWidth(12); cg.stroke(CGRect(x: 32, y: 32, width: 1016, height: size.height - 64))
        cg.setLineWidth(2); cg.stroke(CGRect(x: 904, y: 76, width: 72, height: 90))
      }
      let continuedAuthor = page > 0 ? authorRanges.first(where: { NSLocationInRange(ranges[page].location, $0.0) })?.1 : nil
      let title = continuedAuthor.map { document.title + " · " + $0 + ", continued" } ?? document.title
      draw(title, x: 96, y: options.style == .editorial ? 150 : 120,
        font: .systemFont(ofSize: 28, weight: .medium), color: palette.accent)
      if options.showsDate, let date = document.date.flatMap(RecordTimestamp.date) {
        draw(date.formatted(date: .abbreviated, time: .omitted), x: 96, y: 188,
          font: .systemFont(ofSize: 24), color: palette.accent)
      }
      cg.saveGState()
      cg.textMatrix = .identity
      let range = ranges[page]
      var verticalOffset: CGFloat = 0
      if ranges.count == 1, authorRanges.isEmpty {
        let fit = CTFramesetterSuggestFrameSizeWithConstraints(framesetter,
          CFRange(location: range.location, length: range.length), nil,
          CGSize(width: content.width, height: CGFloat.greatestFiniteMagnitude), nil)
        verticalOffset = max(0, floor((content.height - ceil(fit.height)) / 2))
      }
      cg.translateBy(x: content.minX, y: content.maxY + verticalOffset); cg.scaleBy(x: 1, y: -1)
      let path = CGPath(rect: CGRect(origin: .zero, size: content.size), transform: nil)
      CTFrameDraw(CTFramesetterCreateFrame(framesetter, CFRange(location: range.location, length: range.length), path, nil), cg)
      cg.restoreGState()
      if options.showsSignature {
        draw("Tormie", x: 96, y: size.height - 100, font: .systemFont(ofSize: 28, weight: .medium), color: palette.accent)
      }
      if ranges.count > 1 {
        draw("\(page + 1) / \(ranges.count)", x: 850, y: size.height - 100,
          font: .monospacedDigitSystemFont(ofSize: 24, weight: .regular), color: palette.accent)
      }
    }
  }
  private func draw(_ text: String, x: CGFloat, y: CGFloat, font: UIFont, color: UIColor) {
    (text as NSString).draw(at: CGPoint(x: x, y: y), withAttributes: [.font: font, .foregroundColor: color])
  }
}
enum ShareCardError: LocalizedError {
  case layout, export
  var errorDescription: String? { "The image couldn’t be prepared. Try a smaller text size or a different format." }
}
