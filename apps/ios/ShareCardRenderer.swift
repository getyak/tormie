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
    case .editorial: values = (0xFFFFFF, 0x202822, 0x3D5948)
    case .botanical: values = (0xFBFCF7, 0x282D29, 0x56644F)
    case .midnight: values = (0x25312D, 0xF5F3EB, 0xC3CFBE)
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

/// A page owns geometry and a text range; only the requested bitmap is rendered.
final class ShareCardLayout: @unchecked Sendable {
  struct Page {
    let range: NSRange
    let content: CGRect
    let size: CGSize
    let photo: UIImage?
    let photoRect: CGRect?
  }
  let document: ShareCardDocument
  let options: ShareCardOptions
  let attributed: NSAttributedString
  let pages: [Page]
  var ranges: [NSRange] { pages.map(\.range) }
  private let framesetter: CTFramesetter
  private let authorRanges: [(NSRange, String)]
  private let textSize: CGFloat
  private let companion: UIImage?
  private let qr: CGImage?
  init(document: ShareCardDocument, options: ShareCardOptions, photos: [String: UIImage] = [:]) throws {
    self.document = document; self.options = options
    let pointSize = options.textSize > 0 ? options.textSize : document.automaticTextSize
    textSize = pointSize
    let palette = ShareCardPalette(options.style)
    let regular = UIFont.systemFont(ofSize: pointSize)
    // Explicit Chinese serif, rather than an English face with an accidental fallback.
    let font = options.style.serif ? (UIFont(name: "SongtiSC-Regular", size: pointSize)
      ?? UIFont(descriptor: regular.fontDescriptor.withDesign(.serif) ?? regular.fontDescriptor, size: pointSize)) : regular
    let paragraph = NSMutableParagraphStyle()
    paragraph.minimumLineHeight = ceil(pointSize * 1.65)
    paragraph.maximumLineHeight = ceil(pointSize * 1.65)
    paragraph.paragraphSpacing = pointSize * 0.2
    paragraph.lineBreakMode = .byWordWrapping
    paragraph.lineBreakStrategy = .pushOut
    let text = NSMutableAttributedString(string: "")
    var authors: [(NSRange, String)] = []
    for (index, block) in document.blocks.enumerated() {
      if index > 0 { text.append(NSAttributedString(string: "\n\n")) }
      let label = block.author ?? (document.title == "Derived transcript" ? document.title : nil)
      if let label {
        text.append(NSAttributedString(string: label + "\n", attributes: [
          .font: UIFont.systemFont(ofSize: 28, weight: .medium), .foregroundColor: palette.accent, .paragraphStyle: paragraph]))
      }
      let start = text.length
      text.append(NSAttributedString(string: block.text, attributes: [
        .font: font, .foregroundColor: palette.ink, .paragraphStyle: paragraph]))
      if let author = block.author { authors.append((NSRange(location: start, length: text.length - start), author)) }
    }
    authorRanges = authors; attributed = text
    let framesetter = CTFramesetterCreateWithAttributedString(text)
    self.framesetter = framesetter
    let maxHeight = CGFloat(options.format.height), bottom = maxHeight - 256
    var output: [Page] = [], offset = 0
    let selectedPhotos = options.includesImages ? document.images.compactMap { photos[$0.id] } : []
    func makePage(photo: UIImage?, includeText: Bool) throws {
      var photoRect: CGRect? = nil
      var top: CGFloat = 96
      if let photo {
        let scale = min(900 / photo.size.width, 580 / photo.size.height)
        let size = CGSize(width: floor(photo.size.width * scale), height: floor(photo.size.height * scale))
        photoRect = CGRect(x: 90 + (900 - size.width) / 2, y: top, width: size.width, height: size.height)
        top += size.height + 48
      }
      let continued = offset > 0 ? authors.first(where: { NSLocationInRange(offset, $0.0) })?.1 : nil
      if continued != nil { top += 52 }
      let content = CGRect(x: 90, y: top, width: 900, height: max(0, bottom - top))
      var range = NSRange(location: offset, length: 0)
      if includeText && offset < text.length {
        let path = CGPath(rect: CGRect(origin: .zero, size: content.size), transform: nil)
        let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: offset, length: 0), path, nil)
        let visible = CTFrameGetVisibleStringRange(frame)
        if visible.length > 0 { range.length = visible.length; offset += visible.length }
        else if photo == nil { throw ShareCardError.layout }
      }
      var usedBottom = photoRect?.maxY ?? 96
      if range.length > 0 {
        let fit = CTFramesetterSuggestFrameSizeWithConstraints(framesetter, CFRange(location: range.location, length: range.length), nil,
          CGSize(width: 900, height: CGFloat.greatestFiniteMagnitude), nil)
        usedBottom = max(usedBottom, top + ceil(fit.height))
      }
      let height = options.format == .auto ? min(maxHeight, max(720, ceil((usedBottom + 256) / 2) * 2)) : maxHeight
      output.append(Page(range: range, content: content, size: CGSize(width: 1080, height: height), photo: photo, photoRect: photoRect))
    }
    for (index, photo) in selectedPhotos.enumerated() { try makePage(photo: photo, includeText: index == selectedPhotos.count - 1) }
    while offset < text.length { try makePage(photo: nil, includeText: true) }
    guard !output.isEmpty else { throw ShareCardError.layout }
    pages = output
    companion = Bundle.main.path(forResource: "idle", ofType: "png", inDirectory: "TormieAssets").flatMap { UIImage(contentsOfFile: $0) }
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
      if let photo = item.photo, let rect = item.photoRect { photo.draw(in: rect) }
      let range = item.range
      if range.length > 0 {
        if range.location > 0, let author = authorRanges.first(where: { NSLocationInRange(range.location, $0.0) })?.1 {
          draw(author + ", continued", x: 90, y: item.content.minY - 52, font: .systemFont(ofSize: 28, weight: .medium), color: palette.accent)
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
      let y = size.height - 148
      if options.showsSignature {
        companion?.draw(in: CGRect(x: 85, y: y - 5, width: 76, height: 76))
        let x: CGFloat = companion == nil ? 90 : 182
        draw("Tormie", x: x, y: y + 3, font: .systemFont(ofSize: 30, weight: .semibold), color: palette.accent)
        draw("tormie.com", x: x, y: y + 44, font: .systemFont(ofSize: 23), color: palette.accent)
      }
      if options.showsDate, let date = document.date.flatMap(RecordTimestamp.date) {
        draw(date.formatted(date: .abbreviated, time: .omitted), x: 90, y: y - 45, font: .systemFont(ofSize: 23), color: palette.accent)
      }
      if options.showsDownload, let qr {
        // CoreImage already includes one white module; add the remaining three.
        let module: CGFloat = 5, extent = CGFloat(qr.width), sizeQR = (extent + 6) * module
        let rect = CGRect(x: 990 - sizeQR, y: size.height - sizeQR - 48, width: sizeQR, height: sizeQR)
        UIColor.white.setFill(); cg.fill(rect)
        cg.saveGState(); cg.interpolationQuality = .none
        cg.translateBy(x: rect.minX + 3 * module, y: rect.minY + 3 * module + extent * module); cg.scaleBy(x: 1, y: -1)
        cg.draw(qr, in: CGRect(x: 0, y: 0, width: extent * module, height: extent * module)); cg.restoreGState()
      }
      if pages.count > 1 {
        draw("\(page + 1) / \(pages.count)", x: options.showsDownload ? 700 : 850, y: y + 25,
          font: .monospacedDigitSystemFont(ofSize: 23, weight: .regular), color: palette.accent)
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
