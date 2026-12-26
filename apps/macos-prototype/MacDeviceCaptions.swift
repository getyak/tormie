import Foundation

/// The owner WKWebView supplies PCM from its existing recording. This object
/// never opens a microphone, reads a file or requests a model download.
@MainActor
final class MacDeviceCaptions {
    private var token: UUID?
    private var queue: LivePCMQueue?
    private var task: Task<Void, Never>?
    private var idle: Task<Void, Never>?
    private var pending: String?

    func finish(_ body: [String: Any], reply: @escaping ([String: Any]) -> Void) {
        guard let id = token, let queue, let task,
              (body["stream"] as? String).flatMap(UUID.init(uuidString:)) == id else {
            reply(["ok": false])
            return
        }
        queue.finishInput()
        Task { [weak self] in
            await task.value
            guard let self, self.token == id, self.queue === queue else {
                reply(["ok": false])
                return
            }
            reply(["ok": true, "text": self.pending ?? ""])
            self.reset()
        }
    }

    func reset() {
        task?.cancel()
        idle?.cancel()
        queue?.close()
        task = nil
        idle = nil
        queue = nil
        token = nil
        pending = nil
    }

    func handle(_ body: [String: Any]) -> [String: Any] {
        let unavailable = ["ok": false]
        guard #available(macOS 26.0, *),
              let id = (body["stream"] as? String).flatMap(UUID.init(uuidString:)) else { return unavailable }
        switch body["operation"] as? String {
        case "start":
            reset()
            // A cold local model can take several seconds to load. Keep the
            // lead-in bounded (384 KB) without delaying the first packet.
            let input = LivePCMQueue(capacitySeconds: 12)
            token = id
            queue = input
            task = Task { [weak self] in
                defer { input.close() }
                try? await DeviceDictation.run(input) { [weak self] words in
                    guard let self, self.token == id, !Task.isCancelled else { return }
                    self.pending = String(words.prefix(12000))
                }
            }
        case "audio":
            guard token == id, let queue, !queue.isClosed,
                  let packet = body["pcm"] as? String, packet.utf8.count <= 8540,
                  let bytes = Data(base64Encoded: packet), !bytes.isEmpty, bytes.count.isMultiple(of: 2),
                  bytes.count <= LivePCMQueue.packetBytes else { return unavailable }
            queue.append(bytes)
            guard !queue.isClosed else { reset(); return unavailable }
        case "stop":
            guard token == id else { return unavailable }
            reset()
            return ["ok": true]
        default: return unavailable
        }
        // A closed window must release the recognizer even if JS never stops it.
        idle?.cancel()
        idle = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(5)) } catch { return }
            if self?.token == id { self?.reset() }
        }
        if let words = pending {
            pending = nil
            return ["ok": true, "text": words]
        }
        return ["ok": true]
    }
}
