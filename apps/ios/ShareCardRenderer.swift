import UIKit
import CoreText
import CoreImage

struct ShareCardPalette {
  let paper: UIColor
  let ink: UIColor
  let accent: UIColor
  init(_ style: ShareCardStyle) {
    let values: (UInt32, UInt32, UInt32)
    switch style {
    case .paper: values = (0xFFFDF8, 0x282D29, 0x56644F)
    case .editorial: values = (0xFBF7ED, 0x302D29, 0x776A56)
    case .botanical: values = (0xFBFCF7, 0x282D29, 0x56644F)
    case .midnight: values = (0x25312D, 0xF5F3EB, 0xC3CFBE)
    case .terracotta: values = (0xFFF5ED, 0x583F35, 0x8C6753)
    case .postcard: values = (0xEDF2EF, 0x2B3E37, 0x657B6B)
    case .journal: values = (0xFFFFFF, 0x313832, 0x75806F)
    case .typewriter: values = (0xF1F2ED, 0x303735, 0x68745F)
    }
    func color(_ value: UInt32) -> UIColor {
      UIColor(red: CGFloat(value >> 16) / 255, green: CGFloat((value >> 8) & 255) / 255,
        blue: CGFloat(value & 255) / 255, alpha: 1)
    }
    paper = color(values.0); ink = color(values.1); accent = color(values.2)
  }
}

private enum ShareCardFonts {
  static let registration: Void = {
    for name in ["TormieBook-Regular", "TormieLetter-Regular"] {
      if let url = Bundle.main.url(forResource: name, withExtension: "ttf", subdirectory: "TormieAssets/Fonts") {
        CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
      }
    }
  }()
}

/// Soft display breaks are tracked separately; removing only inserted breaks reconstructs the original.
private func shareDisplayText(_ source: String, font: UIFont, width: Double) -> (text: String, breaks: [Int]) {
  var output = "", positions: [Int] = [], paragraph = ""
  func flush() {
    guard !paragraph.isEmpty else { return }
    guard paragraph.unicodeScalars.contains(where: { (0x3400...0x9FFF).contains($0.value) }) else { output += paragraph; paragraph = ""; return }
    let attributed = NSAttributedString(string: paragraph, attributes: [.font: font])
    let typesetter = CTTypesetterCreateWithAttributedString(attributed)
    let ns = paragraph as NSString
    var offset = 0, lines: [String] = []
    while offset < ns.length {
      var count = CTTypesetterSuggestLineBreak(typesetter, offset, width)
      if count == 0 { count = ns.rangeOfComposedCharacterSequence(at: offset).length }
      lines.append(ns.substring(with: NSRange(location: offset, length: count))); offset += count
    }
    if lines.count > 1, let last = lines.last, last.count <= 3,
      last.unicodeScalars.contains(where: { (0x3400...0x9FFF).contains($0.value) }) {
      let prior = lines.count - 2
      var moved = min(5 - last.count, lines[prior].count / 2)
      let closing = "，。！？；：、）】》」』〉〕"
      while moved < lines[prior].count - 1, let first = lines[prior].suffix(moved).first, closing.contains(first) { moved += 1 }
      if moved > 0 { let tail = String(lines[prior].suffix(moved)); lines[prior].removeLast(moved); lines[lines.count - 1] = tail + last }
    }
    for (index, line) in lines.enumerated() {
      if index > 0 { positions.append(output.utf16.count); output += "\u{2028}" }
      output += line
    }
    paragraph = ""
  }
  for character in source {
    if character.isNewline { flush(); output.append(character) }
    else { paragraph.append(character) }
  }
  flush(); return (output, positions)
}

/// A page owns geometry and a text range; only the requested bitmap is rendered.
final class ShareCardLayout: @unchecked Sendable {
  struct Photo { let image: UIImage; let rect: CGRect }
  struct Page {
    let range: NSRange
    let content: CGRect
    let size: CGSize
    let photos: [Photo]
  }
  let document: ShareCardDocument
  let options: ShareCardOptions
  let attributed: NSAttributedString
  let pages: [Page]
  var ranges: [NSRange] { pages.map(\.range) }
  private let framesetter: CTFramesetter
  private let authorRanges: [(NSRange, String)]
  private let textSize: CGFloat
  private let sealModule: Int
  private let footerHeight: CGFloat
  private let displayBreaks: [Int]
  var reconstructedText: String {
    let value = NSMutableString(string: attributed.string)
    for position in displayBreaks.reversed() { value.deleteCharacters(in: NSRange(location: position, length: 1)) }
    return value as String
  }
  private let companion: UIImage?
  private let scanSeal: UIImage?
  private let qr: CGImage?
  init(document: ShareCardDocument, options: ShareCardOptions, photos: [String: UIImage] = [:]) throws {
    self.document = document; self.options = options
    _ = ShareCardFonts.registration
    let metrics = options.style.typography
    let pointSize = options.resolvedTextSize(for: document)
    textSize = pointSize
    let palette = ShareCardPalette(options.style)
    let regular = UIFont.systemFont(ofSize: pointSize)
    let selectedFont = metrics.fonts.compactMap { UIFont(name: $0, size: pointSize) }.first
    if (options.style == .editorial || options.style == .terracotta) && selectedFont == nil { throw ShareCardError.font }
    let font = selectedFont
      ?? (options.style.serif ? UIFont(descriptor: regular.fontDescriptor.withDesign(.serif) ?? regular.fontDescriptor, size: pointSize) : regular)
    let paragraph = NSMutableParagraphStyle()
    paragraph.minimumLineHeight = ceil(pointSize * metrics.leading)
    paragraph.maximumLineHeight = ceil(pointSize * metrics.leading)
    paragraph.paragraphSpacing = pointSize * 0.2
    paragraph.lineBreakMode = .byWordWrapping
    paragraph.lineBreakStrategy = .pushOut
    let text = NSMutableAttributedString(string: "")
    var authors: [(NSRange, String)] = [], insertedBreaks: [Int] = []
    for (index, block) in document.blocks.enumerated() {
      if index > 0 { text.append(NSAttributedString(string: "\n\n")) }
      let label = block.author ?? (document.title == "Derived transcript" ? document.title : nil)
      if let label {
        text.append(NSAttributedString(string: label + "\n", attributes: [
          .font: UIFont.systemFont(ofSize: 28, weight: .medium), .foregroundColor: palette.accent, .paragraphStyle: paragraph]))
      }
      let start = text.length
      let display = shareDisplayText(block.text, font: font, width: metrics.width)
      insertedBreaks += display.breaks.map { start + $0 }
      text.append(NSAttributedString(string: display.text, attributes: [
        .font: font, .foregroundColor: palette.ink, .paragraphStyle: paragraph]))
      if let author = block.author { authors.append((NSRange(location: start, length: text.length - start), author)) }
    }
    authorRanges = authors; attributed = text; displayBreaks = insertedBreaks
    let framesetter = CTFramesetterCreateWithAttributedString(text)
    self.framesetter = framesetter
    let maxHeight = CGFloat(options.format.height)
    let selectedPhotos = options.includesImages ? document.images.compactMap { photos[$0.id] } : []
    let textFit = CTFramesetterSuggestFrameSizeWithConstraints(framesetter, CFRange(location: 0, length: text.length), nil,
      CGSize(width: metrics.width, height: CGFloat.greatestFiniteMagnitude), nil)
    let estimated = metrics.top + textFit.height + options.footerHeight + selectedPhotos.reduce(0) { sum, photo in
      sum + min(metrics.photoHeight, photo.size.height * metrics.width / photo.size.width) + metrics.photoGap
    }
    let sealModule = options.format == .auto && options.showsSignature && options.showsDownload ? (estimated > 8000 ? 13 : estimated > 3200 ? 9 : 5) : 5
    self.sealModule = sealModule
    let footerHeight = options.showsSignature && options.showsDownload ? 540 * Double(sealModule) / 5 + (options.showsDate ? 48 : 0) : options.footerHeight
    self.footerHeight = footerHeight
    let bottom = maxHeight - footerHeight
    var output: [Page] = [], offset = 0
    func photoSize(_ photo: UIImage) -> CGSize {
      let scale = min(metrics.width / photo.size.width, min(metrics.photoHeight, bottom - metrics.top) / photo.size.height)
      return CGSize(width: floor(photo.size.width * scale), height: floor(photo.size.height * scale))
    }
    func makePage(photos: [UIImage], includeText: Bool) throws {
      var placedPhotos: [Photo] = []
      var top: CGFloat = metrics.top
      for photo in photos {
        let size = photoSize(photo)
        let rect = CGRect(x: metrics.left + (metrics.width - size.width) / 2, y: top, width: size.width, height: size.height)
        placedPhotos.append(Photo(image: photo, rect: rect)); top += size.height + metrics.photoGap
      }
      let continued = offset > 0 ? authors.first(where: { NSLocationInRange(offset, $0.0) })?.1 : nil
      if continued != nil { top += 52 }
      let content = CGRect(x: metrics.left, y: top, width: metrics.width, height: max(0, bottom - top))
      var range = NSRange(location: offset, length: 0)
      if includeText && offset < text.length {
        let path = CGPath(rect: CGRect(origin: .zero, size: content.size), transform: nil)
        let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: offset, length: 0), path, nil)
        let visible = CTFrameGetVisibleStringRange(frame)
        if visible.length > 0 { range.length = visible.length; offset += visible.length }
        else if photos.isEmpty { throw ShareCardError.layout }
      }
      var usedBottom: CGFloat = placedPhotos.last?.rect.maxY ?? CGFloat(metrics.top)
      if range.length > 0 {
        let fit = CTFramesetterSuggestFrameSizeWithConstraints(framesetter, CFRange(location: range.location, length: range.length), nil,
          CGSize(width: metrics.width, height: CGFloat.greatestFiniteMagnitude), nil)
        usedBottom = max(usedBottom, top + ceil(fit.height))
      }
      let height = options.format == .auto ? min(maxHeight, max(720, ceil((usedBottom + footerHeight) / 2) * 2)) : maxHeight
      output.append(Page(range: range, content: content, size: CGSize(width: 1080, height: height), photos: placedPhotos))
    }
    var photoGroup: [UIImage] = [], photoBottom: CGFloat = metrics.top
    for photo in selectedPhotos {
      let height = photoSize(photo).height
      if photoBottom + height > bottom && !photoGroup.isEmpty {
        try makePage(photos: photoGroup, includeText: false); photoGroup = []; photoBottom = metrics.top
      }
      photoGroup.append(photo); photoBottom += height + metrics.photoGap
    }
    if !photoGroup.isEmpty { try makePage(photos: photoGroup, includeText: true) }
    while offset < text.length { try makePage(photos: [], includeText: true) }
    guard !output.isEmpty else { throw ShareCardError.layout }
    pages = output
    companion = Bundle.main.path(forResource: "idle", ofType: "png", inDirectory: "TormieAssets").flatMap { UIImage(contentsOfFile: $0) }
    scanSeal = Bundle.main.path(forResource: "scan-seal", ofType: "png", inDirectory: "TormieAssets").flatMap { UIImage(contentsOfFile: $0) }
    let filter = CIFilter(name: "CIQRCodeGenerator")!
    filter.setValue(Data(ShareCardDocument.downloadURL.utf8), forKey: "inputMessage")
    filter.setValue("M", forKey: "inputCorrectionLevel")
    qr = filter.outputImage.flatMap { CIContext().createCGImage($0, from: $0.extent) }
  }
  func image(page: Int) throws -> UIImage {
    guard pages.indices.contains(page) else { throw ShareCardError.layout }
    let item = pages[page], size = item.size, palette = ShareCardPalette(options.style)
    let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true
    return UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      let cg = renderer.cgContext
      palette.paper.setFill(); cg.fill(CGRect(origin: .zero, size: size))
      for photo in item.photos { photo.image.draw(in: photo.rect) }
      if options.style == .journal { palette.accent.withAlphaComponent(0.35).setFill();cg.fill(CGRect(x:104,y:options.style.typography.top,width:3,height:72)) }
      let range = item.range
      if range.length > 0 {
        if range.location > 0, let author = authorRanges.first(where: { NSLocationInRange(range.location, $0.0) })?.1 {
          draw(author + ", continued", x: item.content.minX, y: item.content.minY - 52, font: .systemFont(ofSize: 28, weight: .medium), color: palette.accent)
        }
        cg.saveGState(); cg.textMatrix = .identity
        // Use the original layout frame height, even when the exported page fits its content.
        cg.translateBy(x: item.content.minX, y: item.content.maxY); cg.scaleBy(x: 1, y: -1)
        let path = CGPath(rect: CGRect(origin: .zero, size: item.content.size), transform: nil)
        let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: range.location, length: range.length), path, nil)
        if options.style == .botanical {
          let lines = CTFrameGetLines(frame) as! [CTLine]
          var origins = [CGPoint](repeating: .zero, count: lines.count); CTFrameGetLineOrigins(frame, CFRange(), &origins)
          UIColor(red: 0.898, green: 0.929, blue: 0.788, alpha: 1).setFill()
          for (index, line) in lines.enumerated() {
            let width = CTLineGetTypographicBounds(line, nil, nil, nil)
            guard width > 0 else { continue }
            cg.fill(CGRect(x: origins[index].x - 4, y: origins[index].y - textSize * 0.18, width: width + 8, height: textSize * 1.13))
          }
        }
        CTFrameDraw(frame, cg); cg.restoreGState()
      }
      let scale = CGFloat(sealModule) / 5, artSize = 420 * scale, artX = (1080 - artSize) / 2
      let sealY = size.height - 490 * scale
      if options.showsSignature && options.showsDownload, let scanSeal {
        scanSeal.draw(in: CGRect(x: artX, y: sealY, width: artSize, height: artSize))
      } else if options.showsSignature && !options.showsDownload {
        companion?.draw(in: CGRect(x: 480, y: size.height - 190, width: 120, height: 120))
      }
      if options.showsDownload, let qr {
        // The QR remains unobstructed, with four light modules around its data.
        let module = CGFloat(sealModule), extent = CGFloat(qr.width), sizeQR = (extent + 6) * module
        let integrated = options.showsSignature && scanSeal != nil
        let rect = CGRect(x: integrated ? round(artX + 118 * scale) : round((1080 - sizeQR) / 2),
          y: integrated ? round(sealY + 176 * scale) : size.height - sizeQR - 80, width: sizeQR, height: sizeQR)
        UIColor.white.setFill(); cg.fill(rect)
        cg.saveGState(); cg.interpolationQuality = .none
        cg.translateBy(x: rect.minX + 3 * module, y: rect.minY + 3 * module + extent * module); cg.scaleBy(x: 1, y: -1)
        cg.draw(qr, in: CGRect(x: 0, y: 0, width: extent * module, height: extent * module)); cg.restoreGState()
      }
      if options.showsSignature {
        let font = UIFont.systemFont(ofSize: 28, weight: .semibold)
        let width = ("Tormie" as NSString).size(withAttributes: [.font: font]).width
        draw("Tormie", x: (1080 - width) / 2, y: size.height - 62 * scale, font: font, color: palette.accent)
      }
      if options.showsDate, let date = document.date.flatMap(RecordTimestamp.date) {
        draw(date.formatted(date: .abbreviated, time: .omitted), x: 90, y: size.height - footerHeight + 10,
          font: .systemFont(ofSize: 23), color: palette.accent)
      }
      if pages.count > 1 {
        draw("\(page + 1) / \(pages.count)", x: 850, y: size.height - 62,
          font: .monospacedDigitSystemFont(ofSize: 23, weight: .regular), color: palette.accent)
      }
    }
  }
  private func draw(_ text: String, x: CGFloat, y: CGFloat, font: UIFont, color: UIColor) {
    (text as NSString).draw(at: CGPoint(x: x, y: y), withAttributes: [.font: font, .foregroundColor: color])
  }
}

enum ShareCardError: LocalizedError {
  case layout, export, font
  var errorDescription: String? {
    switch self {
    case .font: "This template’s typeface couldn’t be loaded. Choose another template."
    default: "The image couldn’t be prepared. Try a smaller text size or a different format."
    }
  }
}
