import SwiftUI

// The service emits a constrained json-render tree. Reuse the service's
// lossless JSON type so older standalone clients can ignore new nodes.
private extension MCPJSON {
  var fields: [String: MCPJSON] { if case .object(let item) = self { return item }; return [:] }
  var items: [MCPJSON] { if case .array(let item) = self { return item }; return [] }
  var word: String { if case .string(let item) = self { return item }; return "" }
  var amount: Double? { if case .number(let item) = self { return item }; return nil }
  subscript(_ key: String) -> MCPJSON { fields[key] ?? .null }
}

extension ServiceMessage {
  var answerViewHandles: Set<String> {
    guard let view = answerView, view["version"].amount == 1 else { return [] }
    return Set(view["refs"].fields.values.map(\.word))
  }
}

struct AnswerView: View {
  @Environment(\.interfaceLanguage) private var language
  @Environment(\.dynamicTypeSize) private var typeSize
  let message: ServiceMessage
  let onSource: (SourceReference) -> Void
  @Binding var draft: String
  var onReply: ((String) async -> Bool)? = nil
  var settled = false
  @State private var changes: [String: MCPJSON] = [:]
  @State private var expanded: [String: Bool] = [:]
  @State private var replyPending = false
  @State private var replySent = false
  private var envelope: MCPJSON { message.answerView ?? .null }
  private var spec: MCPJSON { envelope["spec"] }
  private var elements: [String: MCPJSON] { spec["elements"].fields }
  private var allowed: Bool {
    guard message.role == "assistant", envelope["version"].amount == 1,
          message.answerViewHandles.isSubset(of: Set((message.citationSources ?? []).map(\.citationKey))) else { return false }
    let supported = ["Stack","Columns","Heading","Text","Disclosure","Passage","PassageList","Timeline","Chart","Choice","Range","Toggle","Checklist","Estimate","Draft","Replies","Metric","Table"]
    var seen = Set<String>()
    func valid(_ id: String, _ depth: Int) -> Bool {
      guard depth <= 16, seen.insert(id).inserted, let node = elements[id],
            supported.contains(node["type"].word) else { return false }
      return node["children"].items.allSatisfy { valid($0.word, depth + 1) }
    }
    return valid(spec["root"].word, 1) && seen.count == elements.count
  }
  private func state(_ binding: MCPJSON) -> MCPJSON {
    let path = binding["$state"].word + binding["$bindState"].word
    let key = String(path.dropFirst())
    return changes[key] ?? spec["state"][key]
  }
  private func update(_ binding: MCPJSON, _ value: MCPJSON) {
    changes[String(binding["$bindState"].word.dropFirst())] = value
  }
  private func calculate(_ item: MCPJSON, depth: Int = 0) -> Double? {
    guard depth < 20 else { return nil }
    if let value = item.amount ?? state(item).amount { return value }
    let args = item.items
    guard args.count >= 2, let a = calculate(args[1], depth: depth+1) else { return nil }
    switch args[0].word {
    case "ceil": return ceil(a)
    case "floor": return floor(a)
    case "round": return floor(a + 0.5)
    default: break
    }
    guard args.count == 3, let b = calculate(args[2], depth: depth+1) else { return nil }
    switch args[0].word {
    case "add": return a+b
    case "subtract": return a-b
    case "multiply": return a*b
    case "divide": return b == 0 ? nil : a/b
    case "min": return min(a,b)
    case "max": return max(a,b)
    default: return nil
    }
  }
  private func groups(_ p: MCPJSON) -> [MCPJSON] {
    let choice = state(p["selected"]).word
    return p["groups"].items.filter { choice.isEmpty || choice == "all" || choice == $0["id"].word }
  }
  private func handles(_ id: String) -> [String] {
    guard let node = elements[id], node["visible"] == .null || state(node["visible"]) == .bool(true) else { return [] }
    let p = node["props"]
    if !p["ref"].word.isEmpty { return [p["ref"].word] }
    let nested = node["children"].items.flatMap { handles($0.word) }
    let groupRefs = groups(p).flatMap { $0["refs"].items.map(\.word) }
    var seen = Set<String>()
    return (nested + groupRefs).filter { seen.insert($0).inserted }
  }
  private func headingFont(_ level: Int) -> Font {
    switch level {
    case 1: return .title2.weight(.bold)
    case 3: return .subheadline.weight(.semibold)
    default: return .headline
    }
  }
  private func exposed(_ id: String, _ node: MCPJSON) -> Binding<Bool> {
    Binding(get: { expanded[id] ?? (node["props"]["open"] == .bool(true)) }, set: { expanded[id] = $0 })
  }
  @ViewBuilder private func columns(_ views: [AnyView]) -> some View {
    if views.count == 1 {
      views[0]
    } else if views.count == 2 {
      ViewThatFits(in: .horizontal) {
        columnRow(views, minimum: 222)
        columnStack(views)
      }
    } else if views.count == 3 {
      ViewThatFits(in: .horizontal) {
        columnRow(views, minimum: 230)
        columnStack(views)
      }
    } else if views.count > 3 {
      ViewThatFits(in: .horizontal) {
        VStack(alignment: .leading, spacing: 12) {
          ForEach(Array(stride(from: 0, to: views.count, by: 2)), id: \.self) { start in
            if start + 1 < views.count {
              columnRow([views[start], views[start + 1]], minimum: 222)
            } else {
              HStack(alignment: .top, spacing: 12) {
                views[start].frame(minWidth: 222, maxWidth: .infinity, alignment: .topLeading)
                Color.clear.frame(minWidth: 222, maxWidth: .infinity)
              }
            }
          }
        }
        columnStack(views)
      }
    }
  }
  private func columnRow(_ views: [AnyView], minimum: CGFloat) -> some View {
    HStack(alignment: .top, spacing: 12) {
      ForEach(views.indices, id: \.self) { index in
        views[index].frame(minWidth: minimum, maxWidth: .infinity, alignment: .topLeading)
      }
    }
  }
  private func columnStack(_ views: [AnyView]) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      ForEach(views.indices, id: \.self) { index in views[index] }
    }
  }
  private func source(_ key: String) -> SourceReference? {
    message.citationSources?.first { $0.citationKey == envelope["refs"][key].word }
  }
  private func date(_ key: String) -> Date? {
    let text = envelope["dates"][key].word
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return iso.date(from:text) ?? ISO8601DateFormatter().date(from:text)
  }
  private func formatted(_ n: Double?, _ unit: String) -> String {
    guard let n, n.isFinite else { return "—" }
    return n.formatted(.number.precision(.fractionLength(0...3))) + (unit.isEmpty ? "" : " " + unit)
  }
  @ViewBuilder private func passage(_ key: String, timeline: Bool, label: String = "") -> some View {
    if let ref = source(key) {
      Button { onSource(ref) } label: {
        HStack(alignment: .top, spacing: 12) {
          if timeline {
            VStack(spacing: 4) {
              Circle().fill(liveGreen).frame(width: 7,height: 7)
              Rectangle().fill(liveGreen.opacity(0.22)).frame(width: 1)
            }.padding(.top,6)
          }
          VStack(alignment:.leading,spacing: 7) {
            if !label.isEmpty {
              Text(verbatim: label).font(.caption.weight(.semibold)).foregroundStyle(liveGreen)
            }
            HStack(spacing: 7) {
              if let time = date(key) { Text(time, format: .dateTime.year().month(.abbreviated).day().locale(Locale(identifier: language.rawValue))) }
              if ref.coordinate == "derived_transcript" {
                Label(language.text(.viewTranscript),systemImage:"waveform")
              }
            }.font(.caption).foregroundStyle(.secondary)
            Text(verbatim: ref.quote).font(.body).lineSpacing(3).lineLimit(7)
              .multilineTextAlignment(.leading).fixedSize(horizontal:false,vertical:true)
          }.frame(maxWidth:.infinity,alignment:.leading)
        }.padding(timeline ? 0 : 14)
          .background(liveGreen.opacity(timeline ? 0 : 0.065),in:RoundedRectangle(cornerRadius:14))
          .contentShape(Rectangle())
      }.buttonStyle(TormiePressStyle()).accessibilityIdentifier("answer-passage")
    }
  }
  private func count(_ group: MCPJSON) -> Int {
    Set(group["refs"].items.compactMap { source($0.word)?.recordID }).count
  }
  @ViewBuilder private func chart(_ p: MCPJSON) -> some View {
    let rows = groups(p)
    let maximum = max(1,rows.map(count).max() ?? 1)
    VStack(alignment:.leading, spacing:12) {
      ForEach(rows.indices,id:\.self) { index in
        let value = count(rows[index])
        VStack(spacing:5) {
          HStack { Text(rows[index]["label"].word);Spacer();Text(String(value)).monospacedDigit() }
          ProgressView(value:Double(value),total:Double(maximum)).tint(liveGreen).accessibilityHidden(true)
        }.font(.subheadline).accessibilityElement(children:.combine)
      }
      Text(language.text(.viewBasis)).font(.caption).foregroundStyle(.secondary)
    }
  }
  private func cellText(_ item: MCPJSON) -> String {
    switch item {
    case .string(let value): return value
    case .number(let value): return value.formatted(.number.precision(.fractionLength(0...3)))
    default: return ""
    }
  }
  private func metric(_ p: MCPJSON) -> some View {
    VStack(alignment:.leading,spacing:2) {
      Text(p["label"].word).font(.caption).foregroundStyle(.secondary)
      Text(verbatim:p["value"].word.isEmpty ? formatted(p["value"].amount, "") : p["value"].word)
        .font(.title2.weight(.semibold)).foregroundStyle(liveGreen).monospacedDigit()
      if !p["note"].word.isEmpty {
        Text(p["note"].word).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
      }
    }.frame(maxWidth:.infinity,alignment:.leading).padding(14)
      .background(liveGreen.opacity(0.075),in:RoundedRectangle(cornerRadius:14))
  }
  private func table(_ p: MCPJSON) -> some View {
    let columns = p["columns"].items
    return ScrollView(.horizontal, showsIndicators:false) {
      VStack(alignment:.leading,spacing:0) {
        if !p["label"].word.isEmpty {
          Text(p["label"].word).font(.caption).foregroundStyle(.secondary).padding(.bottom,8)
        }
        HStack(alignment:.top,spacing:0) {
          ForEach(columns.indices,id:\.self) { index in
            let column=columns[index]
            Text(column["label"].word).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
              .frame(minWidth:110,maxWidth:.infinity,alignment:column["align"].word == "end" ? .trailing : .leading)
          }
        }.padding(.bottom,8)
        ForEach(p["rows"].items.indices,id:\.self) { rowIndex in
          let row=p["rows"].items[rowIndex].items
          Divider()
          HStack(alignment:.top,spacing:0) {
            ForEach(columns.indices,id:\.self) { index in
              Text(cellText(index < row.count ? row[index] : .null)).font(.subheadline)
                .frame(minWidth:110,maxWidth:.infinity,alignment:columns[index]["align"].word == "end" ? .trailing : .leading)
                .multilineTextAlignment(columns[index]["align"].word == "end" ? .trailing : .leading)
            }
          }.padding(.vertical,8)
        }
      }.padding(12)
    }.background(liveGreen.opacity(0.04),in:RoundedRectangle(cornerRadius:12))
      .overlay { RoundedRectangle(cornerRadius:12,style:.continuous).strokeBorder(liveGreen.opacity(0.12)) }
  }
  @ViewBuilder private func checklist(_ p: MCPJSON) -> some View {
    VStack(alignment:.leading,spacing:2) {
      if !p["label"].word.isEmpty {
        Text(p["label"].word).font(.caption).foregroundStyle(.secondary)
      }
      ForEach(Array(p["items"].items.enumerated()), id:\.offset) { _, item in
        let binding=item["checked"]
        let checked=state(binding) == .bool(true)
        Button {
          update(binding,.bool(!checked))
        } label: {
          HStack(alignment:.top,spacing:10) {
            Image(systemName:checked ? "checkmark.circle.fill" : "circle")
              .font(.body).foregroundStyle(checked ? liveGreen : .secondary).padding(.top,1)
            Text(verbatim:item["label"].word)
              .strikethrough(checked).foregroundStyle(checked ? .secondary : .primary)
              .multilineTextAlignment(.leading).fixedSize(horizontal:false,vertical:true)
            Spacer(minLength:0)
          }.frame(minHeight:44,alignment:.leading).contentShape(Rectangle())
        }.buttonStyle(TormiePressStyle())
          .accessibilityLabel(item["label"].word)
          .accessibilityAddTraits(checked ? [.isButton,.isSelected] : .isButton)
      }
    }
  }
  private func appendDraft(_ keys:[String], correction: Bool) {
    let lines = keys.compactMap { key in source(key).map { "“" + String($0.quote.prefix(90)) + "”" } }
    let title = language.text(correction ? .viewRevise : .viewFollow)
    draft += (draft.isEmpty ? "" : "\n") + ([title]+lines).joined(separator:"\n") + "\n"
  }
  @ViewBuilder private func control(_ kind:String, _ p:MCPJSON) -> some View {
    let binding = p["value"]
    let current = state(binding)
    let label = p["label"].word
    switch kind {
    case "Choice":
      VStack(alignment:.leading,spacing:4) {
        Text(label).font(.caption).foregroundStyle(.secondary)
        let options = p["options"].items
        let selected = Binding(get:{ current.word }, set:{ update(binding,.string($0)) })
        let menu = Picker(label,selection:selected) {
          ForEach(options.indices,id:\.self) { i in Text(options[i]["label"].word).tag(options[i]["id"].word) }
        }.labelsHidden()
        if options.count <= 3 && !typeSize.isAccessibilitySize && options.allSatisfy({ $0["label"].word.count <= 9 }) {
          menu.pickerStyle(.segmented)
        } else { menu.pickerStyle(.menu) }
      }
    case "Toggle":
      Toggle(label,isOn:Binding(get:{current == .bool(true)},set:{ update(binding,.bool($0)) }))
    case "Range":
      if let lo=p["min"].amount, let hi=p["max"].amount, let step=p["step"].amount, lo<hi, step>0,
         let n=current.amount, n>=lo, n<=hi, (hi-lo)/step < 1e9 {
        VStack(spacing:2) {
          HStack { Text(label);Spacer();Text(formatted(n,p["unit"].word)).monospacedDigit().foregroundStyle(liveGreen) }
          Slider(value:Binding(get:{n},set:{update(binding,.number($0))}),in:lo...hi,step:step).accessibilityLabel(label)
        }.font(.subheadline)
      }
    case "Estimate":
      VStack(alignment:.leading,spacing:5) {
        Text(language.text(.viewEstimate) + " · " + label).font(.caption).foregroundStyle(.secondary)
        Text(formatted(calculate(p["formula"]),p["unit"].word)).font(.title2.weight(.semibold)).monospacedDigit().foregroundStyle(liveGreen)
      }.frame(maxWidth:.infinity,alignment:.leading).padding(14).background(liveGreen.opacity(0.075),in:RoundedRectangle(cornerRadius:14))
    default: EmptyView()
    }
  }
  private func render(_ id: String) -> AnyView {
    guard let node=elements[id],node["visible"] == .null || state(node["visible"]) == .bool(true) else {return AnyView(EmptyView())}
    let kind=node["type"].word, p=node["props"]
    let children=node["children"].items.map(\.word)
    let views=children.map { render($0) }
    switch kind {
    case "Columns":
      return AnyView(columns(views))
    case "Stack":
      return AnyView(VStack(alignment:.leading,spacing:16) {
        ForEach(views.indices,id:\.self) { index in views[index] }
      })
    case "Disclosure":
      return AnyView(DisclosureGroup(isExpanded:exposed(id,node)) {
        VStack(alignment:.leading,spacing:12) {
          ForEach(views.indices,id:\.self) { index in views[index] }
        }.padding(.top,6)
      } label: {
        Text(verbatim:p["label"].word).font(.subheadline.weight(.semibold)).foregroundStyle(liveGreen)
      }.tint(liveGreen))
    case "Heading":
      let level=Int(p["level"].amount ?? 2)
      return AnyView(Text(verbatim:p["text"].word).font(headingFont(level)).accessibilityAddTraits(.isHeader))
    case "Text": return AnyView(Text(verbatim:p["text"].word).textSelection(.enabled))
    case "Passage": return AnyView(passage(p["ref"].word,timeline:false,label:p["label"].word))
    case "PassageList","Timeline":
      let rows=groups(p)
      return AnyView(VStack(alignment:.leading,spacing:12) {
        ForEach(rows.indices,id:\.self) { index in
          let row=rows[index]
          let refs=row["refs"].items.map(\.word)
          let ordered=kind=="Timeline" ? refs.sorted { (date($0) ?? .distantFuture) < (date($1) ?? .distantFuture) } : refs
          var seen=Set<String>()
          let keys=ordered.filter { source($0) != nil && seen.insert($0).inserted }
          if !keys.isEmpty {
            VStack(alignment:.leading,spacing:8) {
              Text(verbatim: row["label"].word).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
              ForEach(keys,id:\.self) { key in passage(key,timeline:kind=="Timeline") }
            }
          }
        }
      })
    case "Chart": return AnyView(chart(p))
    case "Metric": return AnyView(metric(p))
    case "Table": return AnyView(table(p))
    case "Draft":
      let keys=handles(p["from"].word)
      guard !keys.isEmpty else {return AnyView(EmptyView())}
      return AnyView(ViewThatFits(in:.horizontal) {
        HStack(spacing:16) { draftButtons(keys) }.fixedSize()
        VStack(alignment:.leading) { draftButtons(keys) }
      })
    case "Replies": return AnyView(replies(p))
    case "Checklist": return AnyView(checklist(p))
    default: return AnyView(control(kind,p))
    }
  }
  private func sendReply(_ text: String) {
    guard let onReply, !replyPending else { return }
    replyPending = true
    Task { @MainActor in
      let sent = await onReply(text)
      replyPending = false
      if sent { replySent = true }
    }
  }
  @ViewBuilder private func replyButton(_ text: String, prominent: Bool) -> some View {
    Button { sendReply(text) } label: {
      Text(verbatim: text)
        .font(.subheadline.weight(prominent ? .semibold : .medium))
        .lineSpacing(2)
        .multilineTextAlignment(prominent ? .center : .leading)
        .foregroundStyle(prominent ? livePaper : liveGreen)
        .padding(.horizontal, prominent ? 20 : 15)
        .padding(.vertical, prominent ? 10 : 8)
        .frame(maxWidth: prominent ? .infinity : nil, minHeight: 44)
        .background(prominent ? liveGreen : Color.clear, in: RoundedRectangle(cornerRadius: prominent ? 12 : 11, style: .continuous))
        .overlay {
          if !prominent {
            RoundedRectangle(cornerRadius: 11, style: .continuous)
              .strokeBorder(liveGreen.opacity(0.38), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
          }
        }
        .contentShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
    }
    .buttonStyle(TormiePressStyle())
    .disabled(replyPending)
    .accessibilityIdentifier("answer-reply")
  }
  @ViewBuilder private func replies(_ p: MCPJSON) -> some View {
    let options = p["options"].items
    let prominent = p["style"].word == "prominent"
    let label = p["label"].word
    if onReply != nil, !settled, !replySent {
      VStack(alignment: prominent ? .center : .leading, spacing: 8) {
        if !label.isEmpty {
          Text(label).font(.caption).foregroundStyle(.secondary)
        }
        if prominent {
          VStack(spacing: 8) {
            ForEach(options.indices, id: \.self) { index in
              replyButton(options[index]["text"].word, prominent: true)
            }
          }
          .frame(maxWidth: 340)
        } else {
          ReplyRows {
            ForEach(options.indices, id: \.self) { index in
              replyButton(options[index]["text"].word, prominent: false)
            }
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: prominent ? .center : .leading)
      .accessibilityElement(children: .contain)
    }
  }
  @ViewBuilder private func draftButtons(_ keys:[String]) -> some View {
    Button(language.text(.viewAsk)) { appendDraft(keys,correction:false) }
      .font(.subheadline.weight(.semibold)).buttonStyle(.bordered)
    Button(language.text(.viewCorrect)) { appendDraft(keys,correction:true) }
      .font(.footnote).buttonStyle(.plain).foregroundStyle(.secondary)
  }
  var body: some View {
    if allowed {
      VStack(alignment:.leading,spacing:8) {
        render(spec["root"].word)
        if !spec["state"].fields.isEmpty {
          Button(language.text(.viewReset)) { changes.removeAll() }
            .buttonStyle(.plain).font(.footnote).foregroundStyle(.secondary).frame(minHeight:44).disabled(changes.isEmpty)
        }
      }.tint(liveGreen)
        .padding(16)
        .frame(maxWidth:.infinity,alignment:.leading)
        .background(liveGreen.opacity(0.035),in:RoundedRectangle(cornerRadius:16,style:.continuous))
        .overlay { RoundedRectangle(cornerRadius:16,style:.continuous).strokeBorder(liveGreen.opacity(0.12)) }
        .padding(.vertical,6)
    }
  }
}

// Wrap whole replies so long text stays readable without sideways scrolling.
private struct ReplyRows: Layout {
  var spacing: CGFloat = 8
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    arrange(width: proposal.width, subviews: subviews).size
  }
  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (view, frame) in zip(subviews, arrange(width: bounds.width, subviews: subviews).frames) {
      view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
        anchor: .topLeading, proposal: ProposedViewSize(frame.size))
    }
  }
  private func arrange(width: CGFloat?, subviews: Subviews) -> (size: CGSize, frames: [CGRect]) {
    let limit = width ?? .infinity
    var frames: [CGRect] = []
    var x: CGFloat = 0, y: CGFloat = 0, bottom: CGFloat = 0, right: CGFloat = 0
    for view in subviews {
      let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
      if x > 0 && x + size.width > limit { x = 0; y = bottom + spacing }
      let frame = CGRect(origin: CGPoint(x: x, y: y), size: size)
      frames.append(frame)
      bottom = max(bottom, frame.maxY)
      right = max(right, frame.maxX)
      x = frame.maxX + spacing
    }
    return (CGSize(width: width ?? right, height: bottom), frames)
  }
}
