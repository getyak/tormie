import SwiftUI
import AVFoundation
import Vision

enum SharePanel: String, Identifiable {
  case compose, preview, privacy, notes, links
  var id: String { rawValue }
}

struct ShareDraftEditor: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  @Binding var draft: ShareDraft
  let source: ShareCardDocument
  let photos: [String:UIImage]
  let isCurrent: @MainActor () -> Bool
  var privacy = false
  @State private var clips: [ShareCardBlock] = []
  @State private var flagged = Set<String>()
  @State private var scanning = false
  @State private var scan = 0
  @State private var focused: Int?
  var body: some View {
    NavigationStack {
      List {
        if privacy {
          Section {
            Toggle(language.text(.shareAnonymous), isOn: $draft.anonymous)
            ForEach(draft.risks, id: \.self) { word in
              Picker(word, selection: Binding(get: { draft.replacements[word] ?? .keep }, set: { draft.replacements[word] = $0 })) {
                Text(language.text(.shareKeep)).tag(ShareRedaction.keep)
                Text(language.text(.shareMask)).tag(ShareRedaction.mask)
                Text(language.text(.shareHide)).tag(ShareRedaction.hide)
              }
            }
          } footer: { Text(language.text(.sharePrivacyHint)) }
          if !photos.isEmpty {
            Section {
              Button(language.text(.shareScan)) { scan += 1 }.disabled(scanning)
              photoList
            } footer: { Text(language.text(.shareInspect)) }
          }
        } else {
          if draft.blocks.contains(where: { $0.origin == source.blocks.first?.origin }), let transcript = source.attachedTranscript {
            Section {
              Button(language.text(.shareTranscriptSource)) {
                clips = []; draft.cover = ""; draft.blocks = [ShareCardBlock(text: transcript, date: source.date, transcript: true, origin: source.blocks.first?.origin)]
              }
            }
          }
          if !clips.isEmpty {
            Button(language.text(.shareUseClips) + " · \(clips.count)") {
              draft.blocks = clips; draft.cover = ""; draft.edition = .continuous
              draft.omitted = Set(source.images.map(\.id)); clips = []
            }
          }
          ForEach(Array(draft.blocks.indices), id: \.self) { index in
            Section {
              ShareWordEditor(block: Binding(
                get: {
                  guard draft.blocks.indices.contains(index) else { return ShareCardBlock(text: "") }
                  var safe = draft.blocks[index]
                  safe.text = draft.redact(safe.text); safe.chapter = draft.redact(safe.chapter)
                  return safe
                },
                set: { if draft.blocks.indices.contains(index) { draft.blocks[index] = $0 } }),
                first: index == 0, clip: { clips.append($0) },
                cover: { draft.cover = $0; draft.edition = .book },
                quote: { if isCurrent() { UIPasteboard.general.string = draft.redact($0).components(separatedBy: .newlines).map { "> " + $0 }.joined(separator: "\n") } },
                split: { tails in
                  if draft.edition == .compare { draft.edition = .carousel }
                  draft.blocks.insert(contentsOf:tails, at:index+1)
                })
            } header: {
              HStack {
                Text("\(index+1)").monospacedDigit()
                Spacer()
                Button(language.text(.shareMoveUp), systemImage: "arrow.up") { draft.blocks.swapAt(index,index-1) }.disabled(index == 0)
                Button(language.text(.shareMoveDown), systemImage: "arrow.down") { draft.blocks.swapAt(index,index+1) }.disabled(index+1 == draft.blocks.count)
                Button(language.text(.shareOmit), systemImage: "minus.circle") { clips = []; draft.blocks.remove(at:index) }.disabled(draft.blocks.count == 1)
              }.labelStyle(.iconOnly).buttonStyle(.borderless).controlSize(.large)
            }
          }
          .onMove { draft.blocks.move(fromOffsets: $0, toOffset: $1) }
          if draft.blocks.count > 1 && draft.blocks.allSatisfy({ $0.date != nil }) {
            Button(language.text(.shareChronological)) { draft.sort() }
          }
          if !photos.isEmpty {
            Section {
              Toggle(language.text(.shareOwnPages), isOn: $draft.individualPhotos)
              photoList
            }
          }
        }
      }
      .navigationTitle(language.text(privacy ? .sharePrivacy : .shareArrange))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button(language.text(.shareDone)) { dismiss() } } }
      .task(id: scan) {
        guard scan > 0 else { return }
        scanning = true
        defer { scanning = false }
        for (id,image) in photos {
          guard let cg = image.cgImage, !Task.isCancelled, isCurrent() else { return }
          let warning = await Task.detached(priority: .utility) {
            let request = VNRecognizeTextRequest()
            request.automaticallyDetectsLanguage = true
            do { try VNImageRequestHandler(cgImage: cg).perform([request]) } catch { return true }
            return (request.results ?? []).contains { !ShareDraft.risks(in: $0.topCandidates(1).first?.string ?? "").isEmpty }
          }.value
          if isCurrent() && warning { flagged.insert(id) }
        }
      }
    }
  }
  @ViewBuilder private var photoList: some View {
    ForEach(source.images.filter { _ in draft.blocks.contains { $0.origin == source.blocks.first?.origin } }) { asset in
      if let image = photos[asset.id] {
        Toggle(isOn: Binding(get: { !draft.omitted.contains(asset.id) },set: { include in
          if include { draft.omitted.remove(asset.id) } else { draft.omitted.insert(asset.id) }
        })) {
          HStack {
            Image(uiImage: image).resizable().scaledToFit().frame(width: 88, height: 80)
            if flagged.contains(asset.id) { Text(language.text(.shareInspect)).font(.caption) }
          }
        }.accessibilityLabel(language.text(.shareIncludePhotos))
      }
    }
  }
}

private struct ShareWordEditor: View {
  @Environment(\.interfaceLanguage) private var language
  @Binding var block: ShareCardBlock
  let first: Bool
  let clip: (ShareCardBlock) -> Void
  let cover: (String) -> Void
  let quote: (String) -> Void
  let split: ([ShareCardBlock]) -> Void
  @State private var selection: TextSelection?
  var body: some View {
    TextField(language.text(.shareSection), text: $block.chapter)
    TextEditor(text: $block.text, selection: $selection).frame(minHeight: 114)
      .accessibilityLabel(language.text(.shareCardText))
    HStack {
      Picker(language.text(.shareEmphasis),selection: $block.emphasis) {
        ForEach(ShareEmphasis.allCases,id:\.self) { value in Text(language.text(value.message)).tag(value) }
      }.labelsHidden()
      Spacer()
      Menu {
        Button(language.text(.shareExcerpt)) { if let selected { block.text = selected; selection = nil } }.disabled(selected == nil)
        Button(language.text(.shareClip)) { if let selected { var value = block; value.text = selected; clip(value) } }.disabled(selected == nil)
        Button(language.text(.shareQuote)) { quote(selected ?? block.text) }
        Button(language.text(.shareCover)) { cover(selected ?? block.text) }
        Button(language.text(.shareParagraphs)) {
          let pieces = block.text.components(separatedBy:"\n\n").filter { !$0.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty }
          guard pieces.count > 1 else { return }
          var template = block; template.chapter = ""; template.startsPage = false
          block.text = pieces[0]; selection = nil
          split(pieces.dropFirst().map { var next = template; next.text = $0; return next })
        }.disabled(!block.text.contains("\n\n"))
        Button(language.text(.shareSplit)) {
          guard let range, range.lowerBound > block.text.startIndex, range.lowerBound < block.text.endIndex else { return }
          var tail = block; tail.text = String(block.text[range.lowerBound...]); tail.startsPage = true; tail.chapter = ""
          block.text = String(block.text[..<range.lowerBound]); selection = nil; split([tail])
        }.disabled(range == nil)
      } label: { Label(language.text(.shareArrange),systemImage:"text.quote") }
    }
    if !first { Toggle(language.text(.shareNewPage),isOn:$block.startsPage) }
  }
  private var range: Range<String.Index>? {
    guard let selection, case .selection(let range) = selection.indices,
          range.lowerBound >= block.text.startIndex, range.upperBound <= block.text.endIndex else { return nil }
    return range
  }
  private var selected: String? {
    guard let range, !range.isEmpty else { return nil }
    return String(block.text[range])
  }
}

struct ShareNotePicker: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  let notes: [ServiceRecord]
  let originalID: String?
  @Binding var draft: ShareDraft
  let isCurrent: @MainActor () -> Bool
  @State private var search = ""
  var body: some View {
    NavigationStack {
      List(notes.filter { record in
        !record.text.isEmpty && !draft.blocks.contains { $0.origin == record.id } &&
          (search.isEmpty || record.text.localizedCaseInsensitiveContains(search))
      }) { record in
        Button {
          guard isCurrent() else { return }
          let block = ShareCardBlock(text: record.text, date: record.capturedAt, transcript: record.bodyIsDerivedTranscript, origin: record.id)
          if draft.edition == .compare {
            if let original = draft.blocks.first(where:{ $0.origin == originalID }) ?? draft.blocks.first { draft.blocks = [original] }
          }
          draft.blocks.append(block); draft.sort()
          if draft.edition == .compare { dismiss() }
        } label: {
          VStack(alignment:.leading,spacing:4) {
            if let date = RecordTimestamp.date(record.capturedAt) { Text(date,style:.date).font(.caption).foregroundStyle(.secondary) }
            Text(record.text).lineLimit(2).foregroundStyle(.primary)
          }
        }
      }
      .searchable(text: $search)
      .navigationTitle(language.text(.shareAddRecord)).navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement:.confirmationAction) { Button(language.text(.shareDone)) { dismiss() } } }
    }
  }
}

struct ShareReader: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  let layout: ShareCardLayout
  @Binding var page: Int
  @State private var mode = 0
  @State private var images: [UIImage] = []
  var body: some View {
    NavigationStack {
      ScrollView {
        Picker(language.text(.shareReader),selection:$mode) {
          Text(language.text(.sharePhone)).tag(0)
          Text(language.text(.shareThumbnail)).tag(1)
          Text(language.text(.shareCrop)).tag(2)
          Text(language.text(.shareNine)).tag(3)
        }.pickerStyle(.segmented).padding(.bottom)
        if mode == 3 {
          LazyVGrid(columns: Array(repeating: GridItem(.flexible(),spacing: 4),count:3),spacing:4) {
            ForEach(images.indices,id:\.self) { i in
              Button { page = (page/9)*9+i; dismiss() } label: { square(images[i]) }
            }
          }
        } else if let image = images.first {
          if mode == 2 { square(image) }
          else { Image(uiImage:image).resizable().scaledToFit().frame(maxWidth: mode == 1 ? 170 : .infinity) }
        }
      }.padding().background(Color(.secondarySystemBackground))
      .navigationTitle(language.text(.shareReader)).navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement:.confirmationAction) { Button(language.text(.shareDone)) { dismiss() } } }
      .task(id: mode) {
        images = []
        let start = mode == 3 ? page/9*9 : page
        for i in start..<min(layout.pages.count,start+(mode == 3 ? 9 : 1)) {
          guard !Task.isCancelled, let image = try? layout.image(page:i) else { return }
          if mode == 3 { images.append(await image.byPreparingThumbnail(ofSize: CGSize(width:360,height:360)) ?? image) }
          else { images.append(image) }
        }
      }
    }
  }
  private func square(_ image: UIImage) -> some View {
    Color.clear.aspectRatio(1,contentMode:.fit).overlay { Image(uiImage:image).resizable().scaledToFill() }.clipped()
  }
}

import CryptoKit

struct ReadingLink: Decodable, Identifiable, Sendable {
  let id: String
  let expires: Double
}
private struct ReadingLinks: Decodable, Sendable { let links: [ReadingLink] }

struct ShareReadingLinks: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dismiss) private var dismiss
  let words: String
  let client: ServiceClient
  let owner: WorkspaceIdentity
  let isCurrent: @MainActor () -> Bool
  @State private var hours = 1
  @State private var rows: [ReadingLink] = []
  @State private var created: (String,String)?
  @State private var message: String?
  @State private var busy = false
  @State private var task: Task<Void,Never>?
  var body: some View {
    NavigationStack {
      List {
        Section {
          Text(language.text(.shareLinkConsent)).font(.subheadline).foregroundStyle(.secondary)
          Text(words).font(.body)
          Picker(language.text(.shareExpires),selection:$hours) {
            Text(language.text(.shareHour)).tag(1)
            Text(language.text(.shareDay)).tag(24)
            Text(language.text(.shareWeek)).tag(168)
          }
          if let created {
            Button(language.text(.shareCopyLink),systemImage:"doc.on.doc") {
              if current { UIPasteboard.general.string = created.1;message = language.text(.shareCopied) }
            }
          } else {
            Button(language.text(.shareCreateLink),systemImage:"link") { perform { try await create() } }
              .disabled(words.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || words.utf8.count > 65536)
          }
          if let message { Text(message).foregroundStyle(.secondary) }
          if busy { ProgressView() }
        }
        Section(language.text(.shareExpires)) {
          ForEach(rows) { row in
            HStack {
              Text(Date(timeIntervalSince1970:row.expires/1000).formatted() + " · " + String(row.id.prefix(6))).font(.caption)
              Spacer()
              Button(language.text(.shareRevoke),role:.destructive) {
                perform {
                  let _: EmptyResponse = try await client.request("reading-links/revoke",method:"POST",
                    body:JSONEncoder().encode(["id":row.id]),idempotency:UUID().uuidString.lowercased())
                  if created?.0 == row.id { created = nil }
                }
              }
            }
          }
        }
      }
      .disabled(busy)
      .navigationTitle(language.text(.shareLinks)).navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement:.confirmationAction) { Button(language.text(.shareDone)) { dismiss() } } }
      .onAppear { perform {} }.onDisappear { task?.cancel() }
    }
  }
  private var current: Bool {
    isCurrent() && client.canManageReadingLinks(for:owner) &&
    (client.baseURL.scheme == "https" || ["localhost","127.0.0.1"].contains(client.baseURL.host ?? ""))
  }
  private func perform(_ action: @escaping @MainActor () async throws -> Void) {
    guard !busy, current else { return }
    busy = true; message = nil
    task = Task {
      defer { busy = false }
      do {
        guard !Task.isCancelled,current else { return }
        try await action()
        guard !Task.isCancelled,current else { return }
        let result: ReadingLinks = try await client.request("reading-links")
        if current && !Task.isCancelled { rows = result.links }
      } catch { if current && !Task.isCancelled { message = language.text(.shareFailed) } }
    }
  }
  private func create() async throws {
    let key = SymmetricKey(size:.bits256)
    guard let bytes = try AES.GCM.seal(Data(words.utf8),using:key).combined else { throw ShareCardError.export }
    let body = try JSONSerialization.data(withJSONObject:["hours":hours,"ciphertext":bytes.base64EncodedString()])
    let row: ReadingLink = try await client.request("reading-links",method:"POST",body:body,idempotency:UUID().uuidString.lowercased())
    guard current,!Task.isCancelled,UUID(uuidString:row.id) != nil else { return }
    let link = client.baseURL.appendingPathComponent("api/v1/reading/" + row.id).absoluteString
    created = (row.id,link+"#"+key.withUnsafeBytes { Data($0).base64EncodedString() })
  }
}
