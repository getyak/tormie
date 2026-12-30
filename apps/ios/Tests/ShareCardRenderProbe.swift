// Synthetic UIKit renderer proof. Compile for Simulator with the real share sources.
import UIKit
import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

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
        do { try await prove() } catch { fatalError("Share render proof failed: \(error)") }
      }
    }
  }
  func save(_ image: UIImage, at url: URL) throws {
    try image.pngData()!.write(to: url)
    let format = UIGraphicsImageRendererFormat(); format.scale = 1
    let size = CGSize(width: 360, height: (image.size.height * 360 / image.size.width).rounded())
    let reduced = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    try reduced.pngData()!.write(to: url.deletingPathExtension().appendingPathExtension("360.png"))
  }
  func prove() async throws {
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
    let photoFormat = UIGraphicsImageRendererFormat()
    photoFormat.scale = 1
    let photo = UIGraphicsImageRenderer(size: CGSize(width: 1200, height: 600), format: photoFormat).image { c in
      UIColor(red: 0.83, green: 0.86, blue: 0.70, alpha: 1).setFill();c.fill(CGRect(x: 0, y: 0, width: 1200, height: 600))
      UIColor.red.setFill();c.fill(CGRect(x: 0, y: 0, width: 80, height: 600))
      UIColor.blue.setFill();c.fill(CGRect(x: 1120, y: 0, width: 80, height: 600))
    }
    let portraitSize = CGSize(width: 536, height: 1200)
    let portrait = UIGraphicsImageRenderer(size: portraitSize, format: photoFormat).image { c in
      UIColor.systemGreen.setFill()
      c.fill(CGRect(origin: .zero, size: portraitSize))
      UIColor.systemOrange.setFill()
      c.fill(CGRect(x: 0, y: 1140, width: portraitSize.width, height: 60))
    }
    let asset = ServiceAsset(id: "synthetic-photo", mimeType: "image/png")
    for (name, text) in [("photo", "合成示例：窗外下雨了，今天就在这里慢慢写。"), ("photo-only", "")] {
      let document = ShareCardDocument(title: "Note", blocks: [ShareCardBlock(text: text)], images: [asset])
      let layout = try ShareCardLayout(document: document, options: ShareCardOptions(), photos: [asset.id: photo])
      let image = try layout.image(page: 0)
      precondition(layout.pages[0].photos[0].rect.width / layout.pages[0].photos[0].rect.height == 2)
      precondition(layout.pages[0].photos[0].rect.minX == ShareCardStyle.paper.typography.left)
      if !text.isEmpty { precondition(layout.pages[0].photos[0].rect.maxY < layout.pages[0].content.minY) }
      if text.isEmpty { precondition(image.size.height < 1080) }
      try save(image, at: directory.appendingPathComponent("native-\(name)-0.png"))
      evidence.append(["case": name, "pages": layout.ranges.count, "aspectPreserved": true])
    }
    let tall = ServiceAsset(id: "synthetic-screenshot", mimeType: "image/png")
    let secondTall = ServiceAsset(id: "synthetic-second-screenshot", mimeType: "image/png")
    let photos = [asset.id: photo, tall.id: portrait, secondTall.id: portrait]
    let mixed = ShareCardDocument(title: "Note", blocks: [ShareCardBlock(text: short)], images: [tall, secondTall, asset])
    let singleTall = ShareCardDocument(title: "Note", blocks: [ShareCardBlock(text: short)], images: [tall])
    let tallLayout = try ShareCardLayout(document: singleTall, options: ShareCardOptions(), photos: photos)
    let tallerPhoto = tallLayout.pages[0].photos[0].rect
    precondition(tallerPhoto.height > 840 && tallerPhoto.width < ShareCardStyle.paper.typography.width)
    precondition(abs(tallerPhoto.width / tallerPhoto.height - portraitSize.width / portraitSize.height) < 0.001)
    try save(tallLayout.image(page: 0), at: directory.appendingPathComponent("native-photo-tall-0.png"))
    let tallOnly = ShareCardDocument(title: "Note", blocks: [], images: [tall])
    let tallOnlyLayout = try ShareCardLayout(document: tallOnly, options: ShareCardOptions(), photos: photos)
    precondition(tallOnlyLayout.pages[0].size.width < 1080)
    precondition(tallOnlyLayout.pages[0].photos[0].rect.size == tallerPhoto.size)
    try save(tallOnlyLayout.image(page: 0), at: directory.appendingPathComponent("native-photo-tall-only-0.png"))
    let mixedLayout = try ShareCardLayout(document: mixed, options: ShareCardOptions(), photos: photos)
    let group = mixedLayout.pages[0].photos
    precondition(group.count == 3 && group[0].image === portrait && group[1].image === portrait && group[2].image === photo)
    precondition(group[0].rect.minY == group[1].rect.minY && group[0].rect.maxX < group[1].rect.minX)
    precondition(group[2].rect.minY > group[1].rect.maxY)
    precondition(mixedLayout.reconstructedText == mixed.copyText)
    try save(mixedLayout.image(page: 0), at: directory.appendingPathComponent("native-photo-group-0.png"))

    var fixed = ShareCardOptions()
    fixed.format = .square
    let compact = ShareCardDocument(title: "Note", blocks: [ShareCardBlock(text: "A sunny day.")], images: [tall])
    let compactLayout = try ShareCardLayout(document: compact, options: fixed, photos: photos)
    precondition(compactLayout.pages.count == 1 && compactLayout.pages[0].photos.count == 1)
    precondition(compactLayout.pages[0].photos[0].rect.maxY < compactLayout.pages[0].content.minY)
    var longPhoto = mixed
    longPhoto.blocks = [ShareCardBlock(text: String(repeating: paragraph + "\n", count: 8))]
    let split = try ShareCardLayout(document: longPhoto, options: fixed, photos: photos)
    precondition(split.ranges.reduce(0) { $0 + $1.length } == split.attributed.length)
    precondition(split.reconstructedText == longPhoto.copyText)
    precondition(split.pages.dropLast().contains { $0.photos.isEmpty && $0.range.length > 0 })
    precondition(split.pages.flatMap(\.photos).count == 3)
    precondition(split.pages.allSatisfy { page in
      page.size.height == 1080 && page.photos.allSatisfy { $0.rect.maxY <= page.size.height - fixed.footerHeight }
    })
    let partial = try ShareCardLayout(document: mixed, options: ShareCardOptions(), photos: [asset.id: photo])
    precondition(partial.pages[0].photos.count == 1 && partial.reconstructedText == mixed.copyText)
    let exported = try ShareCardExport(layout: split, pages: Array(split.pages.indices))
    precondition(exported.files.count == split.pages.count)
    precondition(exported.files.enumerated().allSatisfy { index, url in
      UIImage(contentsOfFile: url.path)?.size == split.pages[index].size
    })
    var socialOptions = ShareCardOptions()
    socialOptions.format = ShareCardDestination.xiaohongshu.format(.auto)
    let social = try ShareCardLayout(document: longPhoto, options: socialOptions, photos: photos)
    precondition(social.pages.count > 1 && social.pages.allSatisfy { $0.size == CGSize(width: 1080, height: 1350) })
    precondition(social.reconstructedText == longPhoto.copyText && social.pages.flatMap(\.photos).count == 3)
    let socialExport = try ShareCardExport(layout: social, pages: Array(social.pages.indices))
    guard let items = socialExport.activityItems as? [UIImage] else { throw ShareCardError.export }
    precondition(items.count == social.pages.count)
    for (index, image) in items.enumerated() {
      let file = socialExport.files[index]
      precondition(file.lastPathComponent == String(format: "Tormie-%03d.png", index + 1))
      let bytes = try Data(contentsOf: file)
      precondition(image.size == social.pages[index].size && image.pngData() == UIImage(data: bytes)?.pngData())
      let provider = NSItemProvider(object: image)
      precondition(provider.hasItemConformingToTypeIdentifier(UTType.image.identifier))
      let size = try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<CGSize, Error>) in
        _ = provider.loadObject(ofClass: UIImage.self) { object, error in
          guard let image = object as? UIImage else {
            continuation.resume(throwing: error ?? ShareCardError.export)
            return
          }
          continuation.resume(returning: image.size)
        }
      }
      precondition(size == image.size)
    }
    let current = try ShareCardExport(layout: social, pages: [1])
    guard let pageItems = current.activityItems as? [UIImage] else { throw ShareCardError.export }
    precondition(pageItems.count == 1 && pageItems[0].pngData() == items[1].pngData())
    let photosOnly = try ShareCardExport(layout: social, pages: [0], forPhotos: true)
    precondition(photosOnly.files.count == 1 && UIImage(contentsOfFile: photosOnly.files[0].path) != nil)
    for ext in ["pdf", "md", "mp4"] {
      let file = try ShareCardExport(ext: ext)
      precondition(file.activityItems as? [URL] == file.files && file.files[0].pathExtension == ext)
    }
    evidence.append(["case": "social-image-handoff", "orderedPNGPages": items.count,
                     "exactRangeCoverage": true, "nativeImageReadback": true, "singlePage": true])
    evidence.append(["case": "mixed-proportions", "shortCaptionSharesPhotoPage": true, "orderedPhotos": true, "aspectPreserved": true])
    evidence.append(["case": "photo-pagination", "pages": split.pages.count, "exactRangeCoverage": true, "fullExport": true])
    let first = ShareCardBlock(text:"Synthetic · 海边的清晨",date:"2025-04-12T06:00:00Z",origin:"a")
    let later = ShareCardBlock(text:"Synthetic · 第一次独自出海",date:"2026-04-12T06:00:00Z",origin:"b")
    var edition = ShareDraft(blocks:[first,later],edition:.compare,arrangement:.columns)
    for mode in [ShareEdition.compare,.carousel,.book,.poster] {
      edition.edition = mode
      if mode == .poster { edition.blocks = [ShareCardBlock(text:"Synthetic field notes\n• 48 walks\n• 236 sketches\n• 14 ferry rides")] }
      let copy = edition.project(sample,language:.english,dates:true)
      let layout = try ShareCardLayout(document:copy,options:edition.settings(ShareCardOptions()))
      if mode == .compare { precondition(copy.span == 365 && layout.pages[0].secondColumn != nil) }
      if mode == .book { precondition(layout.pages.count == 4) }
      if mode == .carousel { precondition(layout.pages.count == 2) }
      try save(layout.image(page:0),at:directory.appendingPathComponent("native-\(mode.rawValue).png"))
      evidence.append(["case":mode.rawValue,"pages":layout.pages.count])
    }
    // A synthetic, nonmusical pulse fixture exercises the actual on-device decoder and exporter.
    let input = directory.appendingPathComponent("synthetic.wav")
    do {
      let format = AVAudioFormat(standardFormatWithSampleRate:16000,channels:1)!
      let samples = AVAudioPCMBuffer(pcmFormat:format,frameCapacity:48000)!
      samples.frameLength = 48000
      for i in 0..<48000 { samples.floatChannelData![0][i] = i % 25 == 0 ? Float(i%5000)/25000 : 0 }
      let file = try AVAudioFile(forWriting: input,settings:format.settings)
      try file.write(from:samples)
    }
    let clip = try ShareRecording(url:input)
    var spoken = sample
    spoken.bins = try clip.waveform(from:1,to:3);spoken.duration = 2
    precondition(spoken.bins.count == 84 && Set(spoken.bins).count > 10)
    let still = try ShareCardLayout(document:spoken,options:ShareCardOptions()).image(page:0)
    try save(still,at:directory.appendingPathComponent("native-voice.png"))
    let target = directory.appendingPathComponent("native-voice.mp4")
    try? FileManager.default.removeItem(at:target)
    try await clip.movie(image:still,from:1,to:3,output:target)
    let movie = AVURLAsset(url:target)
    let audioCount = try await movie.loadTracks(withMediaType:.audio).count
    let videoCount = try await movie.loadTracks(withMediaType:.video).count
    let duration = try await movie.load(.duration).seconds
    precondition(audioCount == 1 && videoCount == 1 && abs(duration-2)<0.1)
    evidence.append(["case":"voice","duration":duration])
    try JSONSerialization.data(withJSONObject: evidence, options: .prettyPrinted).write(to: directory.appendingPathComponent("native-proof.json"))
  }
}
let liveGreen = Color(red: 0.216, green: 0.353, blue: 0.294)
extension View {
  func inverseFilledLabel() -> some View { self.foregroundStyle(.white) }
}
