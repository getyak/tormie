import Vision
import Cocoa
import ImageIO

/// An explicit Save original action. Opaque bytes are saved only to the path
/// selected in NSSavePanel; the bridge accepts no destination or filesystem path.
struct OriginalFilePayload {
    let data: Data
    let filename: String
    init?(base64: String, filename: String) {
        guard !filename.isEmpty, filename.utf8.count <= 255,
              filename != ".", filename != "..",
              filename.rangeOfCharacter(from: CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\:"))) == nil,
              base64.utf8.count <= 44 * 1024 * 1024,
              let bytes=Data(base64Encoded:base64), !bytes.isEmpty, bytes.count <= 32 * 1024 * 1024 else { return nil }
        data=bytes;self.filename=filename
    }
}

/// Local OCR of a bounded preview supplied by this workspace. No filenames or URLs.
enum SharePhotoReview {
    static func words(_ encoded: String) -> String? {
        guard encoded.utf8.count <= 8 * 1024 * 1024,
              let bytes = Data(base64Encoded: encoded), bytes.starts(with: [255, 216, 255]),
              let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = info[kCGImagePropertyPixelWidth] as? Int, let h = info[kCGImagePropertyPixelHeight] as? Int,
              (1...1800).contains(w), (1...1800).contains(h) else { return nil }
        let request = VNRecognizeTextRequest()
        request.automaticallyDetectsLanguage = true
        do { try VNImageRequestHandler(data: bytes).perform([request]) } catch { return nil }
        let text = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
        return text.isEmpty ? nil : String(text.prefix(32000))
    }
}

/// Generated card bytes only. The bridge never accepts a filesystem path.
struct ShareCardPayload {
    let data: Data
    let filename: String
    init?(base64: String, filename: String) {
        guard base64.utf8.count <= 32 * 1024 * 1024,
              filename.range(of: #"^Tormie-[0-9]{3,}\.png$"#, options: .regularExpression) != nil,
              let bytes = Data(base64Encoded: base64), bytes.count <= 24 * 1024 * 1024,
              bytes.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]),
              let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              CGImageSourceGetCount(source) == 1,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              properties[kCGImagePropertyPixelWidth] as? Int == 1080,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              (720...12_000).contains(height), height.isMultiple(of: 2),
              CGImageSourceCreateImageAtIndex(source, 0, nil) != nil else { return nil }
        data = bytes; self.filename = filename
    }

    func copy(to pasteboard: NSPasteboard) -> Bool {
        let item = NSPasteboardItem()
        guard item.setData(data, forType: .png) else { return false }
        pasteboard.clearContents()
        return pasteboard.writeObjects([item])
    }
}

final class ShareCardActivity: NSObject, NSSharingServicePickerDelegate, NSSharingServiceDelegate {
    private let directory: URL
    private let picker: NSSharingServicePicker
    private var completion: ((Bool, String?) -> Void)?
    init(payload: ShareCardPayload, completion: @escaping (Bool, String?) -> Void) throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("TormieCards-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        let file = directory.appendingPathComponent(payload.filename)
        do { try payload.data.write(to: file, options: .atomic) }
        catch { try? FileManager.default.removeItem(at: directory); throw error }
        picker = NSSharingServicePicker(items: [file]); self.completion = completion
        super.init(); picker.delegate = self
    }
    func show(in view: NSView) { picker.show(relativeTo: NSRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1), of: view, preferredEdge: .minY) }
    func cancel() { picker.close(); finish(cancelled: true) }
    private func finish(cancelled: Bool = false, error: String? = nil) {
        guard let callback = completion else { return }; completion = nil
        try? FileManager.default.removeItem(at: directory); callback(cancelled, error)
    }
    func sharingServicePicker(_ sharingServicePicker: NSSharingServicePicker, didChoose service: NSSharingService?) {
        if service == nil { finish(cancelled: true) }
    }
    func sharingServicePicker(_ sharingServicePicker: NSSharingServicePicker, delegateFor sharingService: NSSharingService) -> NSSharingServiceDelegate? { self }
    func sharingService(_ sharingService: NSSharingService, didShareItems items: [Any]) { finish() }
    func sharingService(_ sharingService: NSSharingService, didFailToShareItems items: [Any], error: Error) { finish(error: "Sharing didn’t finish. Try again or choose Save image.") }
    deinit { try? FileManager.default.removeItem(at: directory) }
}
