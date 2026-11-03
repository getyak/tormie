import Foundation

@main struct SystemCaptureServiceTests {
  static func main() throws {
    let json = Data("""
    {"record":{"id":"12345678-1234-4234-8234-123456789012","text":"Edited selection","kind":"text","captured_at":"2026-11-04T00:00:00Z","version":2,"meta":{"source":"ios","text_layer":"original_text","system_capture":{"channel":"share","source_urls":["https://example.com/source"],"supplied_text":"Original selection"}}},"versions":[{"version":1,"text":"Original selection","assets":[{"id":"12345678-1234-4234-8234-123456789013","sha256":"synthetic-checksum"}]}]}
    """.utf8)
    let decoder = JSONDecoder(); decoder.keyDecodingStrategy = .convertFromSnakeCase
    let response = try decoder.decode(RecordResponse.self, from: json)
    precondition(response.record.meta?.systemCapture?.sourceURLs == ["https://example.com/source"])
    precondition(response.record.meta?.systemCapture?.suppliedText == "Original selection")
    precondition(response.versions?.first?.version == 1 && response.versions?.first?.text == "Original selection")
    precondition(response.versions?.first?.assets?.first?.id == "12345678-1234-4234-8234-123456789013")
    let legacy = Data("""
    {"record":{"id":"12345678-1234-4234-8234-123456789012","text":"Legacy original","kind":"text","captured_at":"2026-11-04T00:00:00Z","version":1},"versions":[{"version":1,"text":"Legacy original"}]}
    """.utf8)
    let old = try decoder.decode(RecordResponse.self, from: legacy)
    precondition(old.record.meta == nil && old.versions?.first?.assets == nil)
    print("Service DTOs retain supplied provenance and exact-version assets; legacy records remain decodable.")
  }
}
