import UIKit
import CoreText

struct ShareCardPalette {
  let paper: UIColor
  let ink: UIColor
  let accent: UIColor
  init(_ style: ShareCardStyle) {
    let values: (UInt32, UInt32, UInt32)
    switch style {
    case .paper: values = (0xFFFDF8, 0x282D29, 0x71796A)
    case .editorial: values = (0xFBF7ED, 0x302D29, 0x776A56)
    case .botanical: values = (0xFBFCF7, 0x282D29, 0x56644F)
    case .midnight: values = (0x28303B, 0xF1EFE9, 0xABB6C5)
    case .terracotta: values = (0xFFF5ED, 0x583F35, 0x8C6753)
    case .postcard: values = (0xEDF2EF, 0x2B3E37, 0x657B6B)
    case .journal: values = (0xF8F8F2, 0x28352D, 0x657762)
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
    for name in ["TormieBook-Regular", "TormieLetter-Regular", "TormieCursive-Regular"] {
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

/// Plain card text: strip Markdown markers while keeping line breaks, lists and table rows legible.
private func shareCardPlainText(_ source: String) -> String {
  let blocks = ChatMarkdown.parse(source, preservingLineBreaks: true)
  var result = ""
  var previousWasList = false
  for block in blocks {
    if block.isRule { continue }
    let body = block.cells.isEmpty
      ? String(block.text.characters)
      : block.cells.map { String($0.characters) }.joined(separator: " · ")
    guard !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
    let text = block.marker.map { "\($0) \(body)" } ?? body
    if !result.isEmpty { result += block.marker != nil && previousWasList ? "\n" : "\n\n" }
    result += text
    previousWasList = block.marker != nil
  }
  return source.trimmingCharacters(in:.newlines) == result ? source : result
}

/// A page owns geometry and a text range; only the requested bitmap is rendered.
final class ShareCardLayout: @unchecked Sendable {
  struct Photo { let image: UIImage; let rect: CGRect }
  private struct PhotoRow {
    let photos: [UIImage]
    let height: CGFloat
  }
  struct Page {
    let range: NSRange
    let content: CGRect
    let size: CGSize
    let photos: [Photo]
    var divider: String?
    var secondColumn: Int?
  }
  let document: ShareCardDocument
  let options: ShareCardOptions
  let attributed: NSAttributedString
  let pages: [Page]
  var ranges: [NSRange] { pages.map(\.range) }
  private let framesetter: CTFramesetter
  private let authorRanges: [(NSRange, String)]
  private let language: InterfaceLanguage
  private let textSize: CGFloat
  private let displayBreaks: [Int]
  var reconstructedText: String {
    let value = NSMutableString(string: attributed.string)
    for position in displayBreaks.reversed() { value.deleteCharacters(in: NSRange(location: position, length: 1)) }
    return value as String
  }
  init(document: ShareCardDocument, options: ShareCardOptions, photos: [String: UIImage] = [:]) throws {
    self.document = document; self.options = options
    let language = InterfaceLanguage(rawValue: document.languageCode) ?? .english
    self.language = language
    _ = ShareCardFonts.registration
    var metrics = options.typography
    if document.span != nil { metrics.top += 162 }
    if !document.bins.isEmpty { metrics.top += 216 }
    let columns = document.columns && document.images.isEmpty && document.blocks.count == 2
    let pointSize: CGFloat = min(columns ? 44 : 72, options.resolvedTextSize(for: document))
    textSize = pointSize
    let palette = ShareCardPalette(options.style)
    let regular = UIFont.systemFont(ofSize: pointSize)
    let selectedFont = metrics.fonts.compactMap { UIFont(name: $0, size: pointSize) }.first
    if !metrics.fonts.isEmpty && selectedFont == nil { throw ShareCardError.font }
    let base = selectedFont ?? regular
    let fallback = metrics.fonts.dropFirst().compactMap { UIFont(name: $0, size: pointSize)?.fontDescriptor }
    let descriptor = fallback.isEmpty ? base.fontDescriptor : base.fontDescriptor.addingAttributes([.cascadeList: fallback])
    let font = UIFont(descriptor: descriptor, size: pointSize)
    let paragraph = NSMutableParagraphStyle()
    paragraph.minimumLineHeight = ceil(pointSize * metrics.leading)
    paragraph.maximumLineHeight = ceil(pointSize * metrics.leading)
    paragraph.paragraphSpacing = pointSize * 0.2
    paragraph.lineBreakMode = .byWordWrapping
    paragraph.lineBreakStrategy = .pushOut
    paragraph.alignment = options.alignment == .center ? .center : options.alignment == .right ? .right : .left
    let text = NSMutableAttributedString(string: "")
    var authors: [(NSRange, String)] = [], insertedBreaks: [Int] = []
    var forced: [Int] = [], second = 0
    for (index, block) in document.blocks.enumerated() {
      if index > 0 && block.startsPage { forced.append(text.length) }
      if index == 1 { second = text.length }
      if index > 0 && !block.startsPage { text.append(NSAttributedString(string: "\n\n")) }
      let label = block.author.map { $0 == "You" ? language.text(.iosResearchYou) : $0 }
        ?? (document.title == "Derived transcript" ? language.text(.captureDerivedTranscript) : nil)
      if let label {
        text.append(NSAttributedString(string: label + "\n", attributes: [
          .font: UIFont.systemFont(ofSize: 28, weight: .medium), .foregroundColor: palette.accent, .paragraphStyle: paragraph]))
      }
      let start = text.length
      let face: UIFont
      switch block.emphasis {
      case .bold: face = .boldSystemFont(ofSize: pointSize)
      case .large: face = font.withSize(pointSize * 1.22)
      default: face = font
      }
      let display = shareDisplayText(shareCardPlainText(block.text), font: face, width: metrics.width)
      insertedBreaks += display.breaks.map { start + $0 }
      text.append(NSAttributedString(string: display.text, attributes: [
        .font: face, .foregroundColor: palette.ink, .paragraphStyle: paragraph]))
      let range = NSRange(location: start, length: text.length - start)
      if block.emphasis == .underline { text.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: range) }
      if block.emphasis == .marker { text.addAttribute(.backgroundColor, value: palette.accent.withAlphaComponent(0.22), range: range) }
      if let author = block.author {
        authors.append((NSRange(location: start, length: text.length - start), author == "You" ? language.text(.iosResearchYou) : author))
      }
    }
    authorRanges = authors; attributed = text; displayBreaks = insertedBreaks
    let framesetter = CTFramesetterCreateWithAttributedString(text)
    self.framesetter = framesetter
    let maxHeight = CGFloat(options.format.height)
    let selectedPhotos = options.includesImages ? document.images.compactMap { photos[$0.id] } : []
    let footerHeight: CGFloat = options.footerHeight
    let bottom = maxHeight - footerHeight
    let photoGap: CGFloat = 24
    let rows = document.individualPhotos ? selectedPhotos.flatMap { Self.photoRows([$0], width: metrics.width, maximumHeight: bottom - metrics.top, gap: photoGap) } : Self.photoRows(selectedPhotos, width: metrics.width,
      maximumHeight: min(metrics.photoHeight, bottom - metrics.top), gap: photoGap)
    var measure: CGFloat = metrics.width
    if options.format == .auto, text.length == 0, document.images.count == 1,
      let row = rows.first, let photo = row.photos.first {
      // Fit a standalone portrait to its paper, with room for the footer.
      measure = min(measure, max(440, ceil(row.height * photo.size.width / photo.size.height)))
    }
    let pageWidth = metrics.left + measure + metrics.right
    let leadsWithPhoto = !document.individualPhotos && document.isNote && document.blocks.count == 1
      && NoteCopyLength(document.blocks.first?.text ?? "") == .short
    let textGap = max(40, pointSize * 0.72)
    func place(_ row: PhotoRow, y: CGFloat, height: CGFloat) -> [Photo] {
      let widths = row.photos.map { height * ($0.size.width / $0.size.height) }
      let rowWidth = widths.reduce(0, +) + photoGap * CGFloat(widths.count - 1)
      let spareWidth = max(0, measure - rowWidth)
      var x = metrics.left
      switch options.alignment {
      case .left: break
      case .center: x += spareWidth / 2
      case .right: x += spareWidth
      }
      return zip(row.photos, widths).map { photo, width in
        let rect = CGRect(x: x, y: y, width: width, height: height)
        x += width + photoGap
        return Photo(image: photo, rect: rect)
      }
    }
    var output: [Page] = [], offset = 0, rowIndex = 0
    if columns && second > 0 && second < text.length {
      let size = CGSize(width: (measure - 60)/2, height: bottom - metrics.top)
      let path = CGPath(rect: CGRect(origin: .zero, size: size), transform: nil)
      let fits = [CFRange(location: 0, length: second), CFRange(location: second, length: text.length-second)].allSatisfy { range in
        CTFrameGetVisibleStringRange(CTFramesetterCreateFrame(framesetter, range, path, nil)).length == range.length
      }
      if fits {
        let height = options.format == .auto ? max(1350, ceil(CTFramesetterSuggestFrameSizeWithConstraints(framesetter, CFRange(), nil, size, nil).height + metrics.top + footerHeight)) : maxHeight
        output.append(Page(range: NSRange(location: 0, length: text.length), content: CGRect(x: metrics.left, y: metrics.top, width: measure, height: height - metrics.top - footerHeight), size: CGSize(width: pageWidth, height: height), photos: [], secondColumn: second))
        offset = text.length
      }
    }
    while offset < text.length || rowIndex < rows.count {
      try Task.checkCancellation()
      let continued = offset > 0 ? authors.first(where: { NSLocationInRange(offset, $0.0) })?.1 : nil
      var top: CGFloat = metrics.top + (continued == nil ? 0 : 52)
      var placedPhotos: [Photo] = []
      if output.isEmpty, leadsWithPhoto, text.length > 0, let first = rows.first {
        let fit = CTFramesetterSuggestFrameSizeWithConstraints(framesetter, CFRange(location: 0, length: 0), nil,
          CGSize(width: measure, height: CGFloat.greatestFiniteMagnitude), nil)
        let height = min(first.height, bottom - top - ceil(fit.height) - textGap - 2)
        if height >= first.height * 0.67 {
          placedPhotos = place(first, y: top, height: height)
          top += height + textGap
          rowIndex += 1
        }
      }
      var content = CGRect(x: metrics.left, y: top, width: measure, height: max(0, bottom - top))
      var range = NSRange(location: offset, length: 0)
      var usedBottom = top
      if offset < text.length {
        let path = CGPath(rect: CGRect(origin: .zero, size: content.size), transform: nil)
        let limit = forced.first { $0 > offset } ?? text.length
        let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: offset, length: limit - offset), path, nil)
        range.length = CTFrameGetVisibleStringRange(frame).length
        // Keep a chapter heading or a short lead with the following line.
        if options.format != .auto && offset + range.length < limit {
          let lines = CTFrameGetLines(frame) as! [CTLine]
          if lines.count >= 3, let last = lines.last {
            let row = CTLineGetStringRange(last)
            let words = (text.string as NSString).substring(with: NSRange(location: row.location, length: row.length))
            let trimmed = words.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.hasSuffix(":") || trimmed.hasSuffix("：") || (trimmed.count < 32 && words.hasSuffix("\n\n")) {
              range.length = row.location - offset
            }
          }
        }
        guard range.length > 0 else { throw ShareCardError.layout }
        offset += range.length
        let fit = CTFramesetterSuggestFrameSizeWithConstraints(framesetter, CFRange(location: range.location, length: range.length), nil,
          CGSize(width: measure, height: CGFloat.greatestFiniteMagnitude), nil)
        usedBottom = top + ceil(fit.height)
      }
      if offset == text.length {
        var rowTop = range.length > 0 ? usedBottom + textGap : usedBottom
        while rowIndex < rows.count, rowTop < bottom {
          if document.individualPhotos && (range.length > 0 || !placedPhotos.isEmpty) { break }
          let row = rows[rowIndex]
          let availableHeight = bottom - rowTop
          let height = min(row.height, availableHeight)
          // A short caption can share a fixed-format page with a photo.
          // Move other overflowing rows intact to the next one.
          let afterCaption = range.length > 0 && placedPhotos.isEmpty && options.format != .auto
          guard height >= row.height || (afterCaption && height >= row.height * 0.67) else { break }
          placedPhotos.append(contentsOf: place(row, y: rowTop, height: height))
          usedBottom = rowTop + height
          rowTop = usedBottom + photoGap
          rowIndex += 1
        }
      }
      guard range.length > 0 || !placedPhotos.isEmpty else { throw ShareCardError.layout }
      let intrinsicHeight = ceil((usedBottom + footerHeight) / 2) * 2
      let height = options.format == .auto ? min(maxHeight, max(rows.isEmpty ? metrics.minimumHeight : 0, intrinsicHeight)) : maxHeight
      if rows.isEmpty && document.blocks.count == 1 && document.blocks.first?.author == nil && range.location == 0 && offset == text.length {
        content.origin.y += max(0, (height - footerHeight - usedBottom) / 2)
      }
      output.append(Page(range: range, content: content, size: CGSize(width: pageWidth, height: height), photos: placedPhotos))
    }
    let sheet = CGRect(x: metrics.left, y: metrics.top, width: measure, height: bottom - metrics.top)
    let fixedSize = CGSize(width: pageWidth, height: options.format == .auto ? 1080 : maxHeight)
    if output.isEmpty && !document.bins.isEmpty {
      output.append(Page(range: NSRange(), content: sheet, size: fixedSize, photos: []))
    }
    if let title = document.cover, !output.isEmpty {
      let visible = document.blocks.flatMap { shareCardPlainText($0.text).split(whereSeparator: \.isNewline).map(String.init) }
      let cover = title.isEmpty ? visible.first ?? language.text(.shareBookTitle) : shareCardPlainText(title)
      output.insert(Page(range: NSRange(), content: sheet, size: fixedSize, photos: [], divider: cover), at: 0)
      if !document.poster {
        output.append(Page(range: NSRange(location: text.length, length: 0), content: sheet, size: fixedSize, photos: [], divider: visible.last ?? language.text(.shareBookEnd)))
      }
    }
    guard !output.isEmpty else { throw ShareCardError.layout }
    pages = output
  }
  private static func photoRows(_ photos: [UIImage], width: CGFloat, maximumHeight: CGFloat, gap: CGFloat) -> [PhotoRow] {
    var rows: [PhotoRow] = []
    var pending = photos[...]
    while let first = pending.popFirst() {
      let ratio = first.size.width / first.size.height
      if let next = pending.first {
        let nextRatio = next.size.width / next.size.height
        let pairHeight = (width - gap) / (ratio + nextRatio)
        // Keep similarly shaped neighbors together. An unusually tall or
        // wide photo gets a row where its details can stay legible.
        if max(ratio, nextRatio) <= 2 * min(ratio, nextRatio), pairHeight >= 148 {
          pending = pending.dropFirst()
          rows.append(PhotoRow(photos: [first, next], height: min(maximumHeight, pairHeight)))
          continue
        }
      }
      rows.append(PhotoRow(photos: [first], height: min(maximumHeight, width / ratio)))
    }
    return rows
  }
  func image(page: Int) throws -> UIImage {
    guard pages.indices.contains(page) else { throw ShareCardError.layout }
    let item = pages[page], size = item.size, palette = ShareCardPalette(options.style)
    let metrics = options.typography
    let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true
    return UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      let cg = renderer.cgContext
      palette.paper.setFill(); cg.fill(CGRect(origin: .zero, size: size))
      if metrics.topEdge > 0 {
        palette.accent.setFill()
        cg.fill(CGRect(x: 0, y: 0, width: size.width, height: metrics.topEdge))
      }
      cg.interpolationQuality = .high
      for photo in item.photos { photo.image.draw(in: photo.rect) }
      let range = item.range
      if let title = item.divider {
        let text = language.text(document.poster ? .shareDataPoster : (page == 0 ? .shareBookTitle : .shareBookEnd))
        draw(text, x: metrics.left, y: metrics.top, font: .monospacedSystemFont(ofSize: 27, weight: .medium), color: palette.accent)
        palette.accent.setFill()
        cg.fill(CGRect(x: metrics.left, y: metrics.top + 55, width: item.content.width, height: 2))
        var rect = item.content.insetBy(dx: 0, dy: 100)
        if document.poster {
          rect.size.height = min(185,rect.height)
          let room = item.content.maxY - rect.maxY - 36
          let rows = document.numbers.prefix(min(3,max(0,Int(room/115))))
          let height = min(204,room/CGFloat(max(1,rows.count)))
          for (i,row) in rows.enumerated() {
            let y = item.content.maxY - CGFloat(rows.count-i)*height
            palette.accent.withAlphaComponent(0.4).setFill()
            cg.fill(CGRect(x: rect.minX, y:y, width:rect.width,height:2))
            let number = row.prefix { $0.isNumber || ".,%".contains($0) }
            let caption = String(row.dropFirst(number.count))
            let width = rect.width*0.48
            let body = NSMutableParagraphStyle(); body.alignment = .right; body.lineBreakMode = .byTruncatingTail
            let digits = String(number) as NSString
            let font = UIFont.systemFont(ofSize:min(100,height*0.6),weight:.semibold)
            let face = font.withSize(font.pointSize * min(1,width/max(1,digits.size(withAttributes:[.font:font]).width)))
            digits.draw(at:CGPoint(x:rect.minX,y:y+height*0.14),withAttributes:[.font:face,.foregroundColor:palette.ink])
            (caption as NSString).draw(in:CGRect(x:rect.maxX-width,y:y+height*0.35,width:width,height:55),withAttributes:[.font:UIFont.systemFont(ofSize:36),.foregroundColor:palette.accent,.paragraphStyle:body])
          }
        }
        (title as NSString).draw(with: rect, options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: [.font: UIFont.systemFont(ofSize: document.poster ? 66 : 78, weight: .medium), .foregroundColor: palette.ink], context: nil)
      }
      if let days = document.span {
        draw(language.text(.shareApart).replacingOccurrences(of: "{count}", with: String(days)), x: metrics.left, y: metrics.top, font: .systemFont(ofSize: 70, weight: .medium), color: palette.accent)
        palette.accent.setFill(); cg.fill(CGRect(x: metrics.left, y: metrics.top + 110, width: item.content.width, height: 2))
      }
      if !document.bins.isEmpty {
        let step = item.content.width / CGFloat(document.bins.count)
        let seconds = Int(ceil(document.duration))
        draw(language.text(.shareVoice) + String(format: "   %02d:%02d", seconds/60, seconds%60), x: metrics.left, y: metrics.top, font: .monospacedSystemFont(ofSize: 27, weight: .medium), color: palette.accent)
        palette.accent.setFill()
        for (i, value) in document.bins.enumerated() {
          let height = 5 + value * 112
          UIBezierPath(roundedRect: CGRect(x: metrics.left + CGFloat(i)*step, y: metrics.top+112-height/2, width: step*0.58, height: height), cornerRadius: step*0.29).fill()
        }
      }
      if let second = item.secondColumn {
        let width = (item.content.width - 60)/2
        for (i, part) in [CFRange(location: 0, length: second), CFRange(location: second, length: range.length-second)].enumerated() {
          cg.saveGState(); cg.textMatrix = .identity
          cg.translateBy(x: item.content.minX + CGFloat(i)*(width+60), y: item.content.maxY); cg.scaleBy(x: 1, y: -1)
          let rect = CGRect(x: 0, y: 0, width: width, height: item.content.height)
          CTFrameDraw(CTFramesetterCreateFrame(framesetter, part, CGPath(rect: rect, transform: nil), nil), cg)
          cg.restoreGState()
        }
      } else if range.length > 0 {
        if range.location > 0, let author = authorRanges.first(where: { NSLocationInRange(range.location, $0.0) })?.1 {
          draw(language.text(.iosShareContinued).replacingOccurrences(of: "{author}", with: author), x: item.content.minX, y: item.content.minY - 52, font: .systemFont(ofSize: 28, weight: .medium), color: palette.accent)
        }
        cg.saveGState(); cg.textMatrix = .identity
        // Use the original layout frame height, even when the exported page fits its content.
        cg.translateBy(x: item.content.minX, y: item.content.maxY); cg.scaleBy(x: 1, y: -1)
        let path = CGPath(rect: CGRect(origin: .zero, size: item.content.size), transform: nil)
        let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: range.location, length: range.length), path, nil)
        if options.style == .botanical || document.blocks.contains(where: { $0.emphasis == .marker }) {
          let lines = CTFrameGetLines(frame) as! [CTLine]
          var origins = [CGPoint](repeating: .zero, count: lines.count); CTFrameGetLineOrigins(frame, CFRange(), &origins)
          palette.accent.withAlphaComponent(0.20).setFill()
          for (index, line) in lines.enumerated() {
            let position = CTLineGetStringRange(line).location
            if options.style != .botanical && attributed.attribute(.backgroundColor, at: position, effectiveRange: nil) == nil { continue }
            let width = CTLineGetTypographicBounds(line, nil, nil, nil)
            guard width > 0 else { continue }
            cg.fill(CGRect(x: origins[index].x - 4, y: origins[index].y - textSize * 0.18, width: width + 8, height: textSize * 1.13))
          }
        }
        CTFrameDraw(frame, cg); cg.restoreGState()
      }
      let metadata = localizedMetadata(), composition = options.style.footerComposition
      let centered = composition == "center"
      let footerY = size.height - options.footerHeight + 48
      let measure = item.content.width
      let journey = localizedJourney()
      let rows = [metadata, options.visibleName, journey].filter { !$0.isEmpty }
      if (!rows.isEmpty || options.showsSignature) && [.editorial, .journal, .typewriter].contains(options.style) {
        palette.accent.withAlphaComponent(0.3).setFill()
        cg.fill(CGRect(x: centered ? 510 : metrics.left, y: footerY - 22, width: centered ? 60 : measure, height: 1))
      }
      for (index, row) in rows.enumerated() {
        var font = row == options.visibleName ? options.typography.fonts.compactMap { UIFont(name: $0, size: 28) }.first ?? UIFont.systemFont(ofSize: 28)
          : options.style == .typewriter ? UIFont.monospacedSystemFont(ofSize: 24, weight: .regular) : UIFont.systemFont(ofSize: 24)
        var width = (row as NSString).size(withAttributes: [.font: font]).width
        let maxWidth = composition == "split" ? measure - 150 : measure
        if width > maxWidth { font = font.withSize(font.pointSize * maxWidth / width); width = maxWidth }
        draw(row, x: centered ? (size.width - width) / 2 : metrics.left, y: footerY + Double(index) * 42, font: font, color: palette.accent)
      }
      if options.showsSignature {
        let font = options.typography.fonts.compactMap { UIFont(name: $0, size: 26) }.first ?? UIFont.systemFont(ofSize: 24)
        let width = ("Tormie" as NSString).size(withAttributes: [.font: font]).width
        draw("Tormie", x: centered ? (size.width - width) / 2 : composition == "split" ? metrics.left + measure - width : metrics.left,
          y: composition == "split" ? footerY : footerY + Double(rows.count) * 42, font: font, color: palette.accent)
      }
      if pages.count > 1 {
        let label = "\(page + 1) / \(pages.count)", font = UIFont.monospacedDigitSystemFont(ofSize: 23, weight: .regular)
        let width = (label as NSString).size(withAttributes: [.font: font]).width
        draw(label, x: metrics.left + measure - width, y: size.height - 40, font: font, color: palette.accent)
      }
    }
  }
  private func localizedMetadata() -> String {
    guard language != .english else { return document.metadata(options) }
    var parts: [String] = []
    if let date = document.date.flatMap(RecordTimestamp.date) {
      if options.showsDate {
        let formatter = DateFormatter(); formatter.locale = Locale(identifier: language.rawValue)
        formatter.dateFormat = "yyyy年M月d日"
        parts.append(formatter.string(from: date))
      }
      if options.showsTime {
        let formatter = DateFormatter(); formatter.locale = Locale(identifier: "en_GB"); formatter.dateFormat = "HH:mm"
        parts.append(formatter.string(from: date))
      }
    }
    if options.showsLocation, let locationLabel = document.locationLabel { parts.append(locationLabel) }
    if options.showsCount {
      let count = document.title == "Conversation" ? document.blocks.count : document.recordCount
      let message: InterfaceMessage = switch document.title {
      case "Conversation": count == 1 ? .shareMessageOne : .shareMessageOther
      case "Library entry": count == 1 ? .iosShareEntryOne : .iosShareEntryOther
      default: count == 1 ? .shareRecordOne : .shareRecordOther
      }
      parts.append(language.text(message).replacingOccurrences(of: "{count}", with: "\(count)"))
    }
    return parts.joined(separator: "   ")
  }
  private func localizedJourney() -> String {
    guard document.isNote, let stats = document.journeyStats else { return "" }
    guard language != .english else { return stats.journey(options) }
    guard stats.total >= 0, stats.total <= 9_007_199_254_740_991 else { return "" }
    let formatter = NumberFormatter(); formatter.locale = Locale(identifier: "en_US"); formatter.numberStyle = .decimal
    func number(_ value: Int) -> String { formatter.string(from: NSNumber(value: value)) ?? "\(value)" }
    var parts: [String] = []
    if options.showsNotes {
      parts.append(language.text(stats.total == 1 ? .shareNoteOne : .shareNoteOther)
        .replacingOccurrences(of: "{count}", with: number(stats.total)))
    }
    if options.showsDays, stats.total > 0, let first = stats.firstCapturedAt.flatMap(RecordTimestamp.date),
      let end = RecordTimestamp.date(stats.asOf), first <= end {
      var calendar = Calendar(identifier: .gregorian); calendar.timeZone = .current
      if let elapsed = calendar.dateComponents([.day], from: calendar.startOfDay(for: first), to: calendar.startOfDay(for: end)).day {
        let days = elapsed + 1
        parts.append(language.text(days == 1 ? .shareDayOne : .shareDayOther)
          .replacingOccurrences(of: "{count}", with: number(days)))
      }
    }
    return parts.joined(separator: " · ")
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
