import Cocoa

@main struct ShareCardExportTests {
    static func main() throws {
        func png(_ width: Int, _ height: Int) -> Data {
            let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
            return image.representation(using: .png, properties: [:])!
        }
        for height in [720, 1080, 1350, 1798, 1920, 12_000] {
            let original = png(1080, height)
            let payload = ShareCardPayload(base64: original.base64EncodedString(), filename: "Tormie-001.png")
            precondition(payload?.data == original)
        }
        let pasteboard = NSPasteboard.withUniqueName()
        defer { pasteboard.releaseGlobally() }
        let cardPNG = png(1080, 720)
        let card = ShareCardPayload(base64: cardPNG.base64EncodedString(), filename: "Tormie-002.png")!
        precondition(card.copy(to: pasteboard))
        precondition(pasteboard.data(forType: .png) == cardPNG)
        precondition(NSImage(pasteboard: pasteboard)?.representations.first?.pixelsHigh == 720)
        for height in [718, 721, 12_002] {
            precondition(ShareCardPayload(base64: png(1080, height).base64EncodedString(), filename: "Tormie-001.png") == nil)
        }
        precondition(ShareCardPayload(base64: png(100, 100).base64EncodedString(), filename: "Tormie-001.png") == nil)
        precondition(ShareCardPayload(base64: png(1080, 1080).base64EncodedString(), filename: "../private.png") == nil)
        precondition(ShareCardPayload(base64: Data("Synthetic private file".utf8).base64EncodedString(), filename: "Tormie-001.png") == nil)
        precondition(ShareCardPayload(base64: Data([137, 80, 78, 71, 13, 10, 26, 10]).base64EncodedString(), filename: "Tormie-001.png") == nil)
        let original=Data([0,255,10,13,42])
        precondition(OriginalFilePayload(base64:original.base64EncodedString(),filename:"Synthetic 原件.bin")?.data == original)
        for name in ["", ".", "..", "../private", "a/b", "a\\b", "a:b", "bad\nname", String(repeating:"a",count:256)] {
            precondition(OriginalFilePayload(base64:original.base64EncodedString(),filename:name) == nil)
        }
        precondition(OriginalFilePayload(base64:"!",filename:"safe.bin") == nil)
        precondition(OriginalFilePayload(base64:"",filename:"safe.bin") == nil)
        for path in CommandLine.arguments.dropFirst() {
            let webKitPNG = try Data(contentsOf: URL(fileURLWithPath: path))
            precondition(ShareCardPayload(base64: webKitPNG.base64EncodedString(), filename: "Tormie-001.png")?.data == webKitPNG)
        }
        print("Native share-card and original-file payload checks passed")
    }
}
