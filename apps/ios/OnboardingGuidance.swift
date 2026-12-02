import SwiftUI

enum OnboardingCaptureAction { case text, voice, photo }

struct OnboardingGuidance: View {
  @Bindable var model: ConversationOnboardingModel
  var original: ServiceRecord?
  var suggestion: FirstRecordSuggestion?
  var onCapture: (OnboardingCaptureAction) -> Void
  var onOriginal: (ServiceRecord) -> Void
  var onGenerate: (FirstRecordSuggestion) -> Void
  @State private var showsExample = false

  var body: some View {
    if model.isActive, let progress = model.progress {
      VStack(alignment: .leading, spacing: 12) {
        HStack(spacing: 8) {
          TormieMark(size: 24)
          Text("Tormie").font(.caption.weight(.medium)).foregroundStyle(.secondary)
        }
        switch progress.step {
        case .welcome, .record:
          opening
        case .connections:
          if progress.firstRecordID != nil { afterFirstSave } else { opening }
        case .finish:
          if progress.firstRecordID != nil {
            Text("Your first thought is in Records.")
            Button("See your records", systemImage: "rectangle.stack") {
              Task { if await model.finish(skipped: false) { model.choosePage(0) } }
            }.frame(minHeight: 44).accessibilityIdentifier("onboarding-records")
            endGuide("Keep chatting")
          } else {
            opening
          }
        }
        if let error = model.error {
          Text(error).font(.footnote).foregroundStyle(.secondary)
          Button("Retry guide update") { Task { await model.retry() } }.frame(minHeight: 44)
        }
      }
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(liveSurface, in: RoundedRectangle(cornerRadius: 20))
      .disabled(model.busy)
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("onboarding-guide")
    }
  }

  private var opening: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("Hi, I’m Tormie. What’s one thing you’d like to get out of your head?")
        .accessibilityIdentifier("onboarding-opening")
      Button("Record a thought", systemImage: "mic") { onCapture(.voice) }
        .fontWeight(.semibold).frame(minHeight: 44)
        .accessibilityIdentifier("onboarding-voice")
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 16) { captureOptions }
        VStack(alignment: .leading, spacing: 0) { captureOptions }
      }.font(.subheadline)
      DisclosureGroup("Try an example", isExpanded: $showsExample) {
        VStack(alignment: .leading, spacing: 8) {
          Text("Example note: I’m meeting the design team tomorrow to review the first screen.")
          Text("Example help: What should a new user be able to do in their first minute?")
        }.font(.footnote).foregroundStyle(.secondary).padding(.vertical, 6)
      }.font(.subheadline).frame(minHeight: 44).accessibilityIdentifier("onboarding-example")
      Button("Skip for now") { Task { _ = await model.finish(skipped: true) } }
        .font(.footnote).foregroundStyle(.secondary).frame(minHeight: 44)
        .accessibilityIdentifier("onboarding-skip")
    }
  }

  @ViewBuilder private var captureOptions: some View {
    Button("Write a note", systemImage: "square.and.pencil") { onCapture(.text) }
      .frame(minHeight: 44).accessibilityIdentifier("onboarding-write")
    Button("Add a photo", systemImage: "photo") { onCapture(.photo) }.frame(minHeight: 44)
  }

  private var afterFirstSave: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Saved to Records").font(.subheadline).foregroundStyle(.secondary)
        .accessibilityIdentifier("onboarding-first-saved")
      if let suggestion {
        Text(suggestion.action.offer).accessibilityIdentifier("onboarding-first-suggestion")
        Button(suggestion.actionTitle, systemImage: "arrow.turn.down.right") { onGenerate(suggestion) }
          .fontWeight(.semibold).frame(minHeight: 44).accessibilityIdentifier("onboarding-generate")
      }
      if let original {
        let label = original.kind == "audio" ? "View recording" : "View original"
        Button(label, systemImage: "doc.text") { onOriginal(original) }
          .font(.subheadline).frame(minHeight: 44).accessibilityIdentifier("onboarding-first-original")
      }
      endGuide(suggestion == nil ? "Keep chatting" : "Not now")
    }
  }

  private func endGuide(_ title: String) -> some View {
    Button(title) { Task { _ = await model.finish(skipped: false) } }
      .font(.footnote).foregroundStyle(.secondary).frame(minHeight: 44)
      .accessibilityIdentifier("onboarding-chat")
  }
}
