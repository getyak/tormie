import SwiftUI

enum OnboardingCaptureAction { case text, voice, photo }

struct OnboardingGuidance: View {
  @Environment(\.interfaceLanguage) private var language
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
            Text(language.text(.iosGuideSaved))
            Button(language.text(.iosGuideNotes), systemImage: "rectangle.stack") {
              Task { if await model.finish(skipped: false) { model.choosePage(0) } }
            }.frame(minHeight: 44).accessibilityIdentifier("onboarding-records")
            endGuide(language.text(.iosGuideChat))
          } else {
            opening
          }
        }
        if let error = model.error {
          Text(language.workspaceMessageText(error)).font(.footnote).foregroundStyle(.secondary)
          Button(language.text(.authRetry)) { Task { await model.retry() } }.frame(minHeight: 44)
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
      Text(language.text(.iosGuideOpening))
        .accessibilityIdentifier("onboarding-opening")
      ProactiveControls(model: model, welcome: true)
      Button(language.text(.iosGuideVoice), systemImage: "mic") { onCapture(.voice) }
        .fontWeight(.semibold).frame(minHeight: 44)
        .accessibilityIdentifier("onboarding-voice")
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 16) { captureOptions }
        VStack(alignment: .leading, spacing: 0) { captureOptions }
      }.font(.subheadline)
      DisclosureGroup(language.text(.iosGuideExample), isExpanded: $showsExample) {
        VStack(alignment: .leading, spacing: 8) {
          Text(language.text(.iosGuideNote))
          Text(language.text(.iosGuideQuestion))
        }.font(.footnote).foregroundStyle(.secondary).padding(.vertical, 6)
      }.font(.subheadline).frame(minHeight: 44).accessibilityIdentifier("onboarding-example")
      Button(language.text(.iosGuideSkip)) { Task { _ = await model.finish(skipped: true) } }
        .font(.footnote).foregroundStyle(.secondary).frame(minHeight: 44)
        .accessibilityIdentifier("onboarding-skip")
    }
  }

  @ViewBuilder private var captureOptions: some View {
    Button(language.text(.navCapture), systemImage: "square.and.pencil") { onCapture(.text) }
      .frame(minHeight: 44).accessibilityIdentifier("onboarding-write")
    Button(language.text(.iosGuidePhoto), systemImage: "photo") { onCapture(.photo) }.frame(minHeight: 44)
  }

  private var afterFirstSave: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(language.text(.iosGuideSaved)).font(.subheadline).foregroundStyle(.secondary)
        .accessibilityIdentifier("onboarding-first-saved")
      if let suggestion {
        Text(suggestion.action.localizedOffer(language)).accessibilityIdentifier("onboarding-first-suggestion")
        Button(suggestion.action.localizedTitle(language), systemImage: "arrow.turn.down.right") { onGenerate(suggestion) }
          .fontWeight(.semibold).frame(minHeight: 44).accessibilityIdentifier("onboarding-generate")
      }
      if let original {
        let label = original.kind == "audio" ? language.text(.iosGuideRecording) : language.text(.iosGuideOriginal)
        Button(label, systemImage: "doc.text") { onOriginal(original) }
          .font(.subheadline).frame(minHeight: 44).accessibilityIdentifier("onboarding-first-original")
      }
      endGuide(suggestion == nil ? language.text(.iosGuideChat) : language.text(.iosGuideLater))
    }
  }

  private func endGuide(_ title: String) -> some View {
    Button(title) { Task { _ = await model.finish(skipped: false) } }
      .font(.footnote).foregroundStyle(.secondary).frame(minHeight: 44)
      .accessibilityIdentifier("onboarding-chat")
  }
}

struct ProactiveControls: View {
  @Environment(\.interfaceLanguage) private var language
  @Bindable var model: ConversationOnboardingModel
  var welcome = false

  var body: some View {
    if let mode = model.progress?.proactive {
      VStack(alignment: .leading, spacing: 8) {
        Toggle(language.text(.modeTitle), isOn: binding(mode, \.enabled))
          .accessibilityIdentifier("proactive-mode")
        Text(language.text(mode.enabled ? (welcome ? .modeDescription : .autoScopeMode) : .autoPause))
          .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      }
      .disabled(model.busy || model.loading)
      .task {
        if welcome && mode.enabled && !mode.configured { await model.setProactive(mode) }
      }
    }
  }

  private func binding<T>(_ mode: ProactivePreference, _ key: WritableKeyPath<ProactivePreference,T>) -> Binding<T> {
    Binding(get: { mode[keyPath: key] }, set: { value in
      var next = mode
      next[keyPath: key] = value
      Task { await model.setProactive(next) }
    })
  }
}

private extension FirstRecordSuggestion.Action {
  func localizedTitle(_ language: InterfaceLanguage) -> String {
    switch self {
    case .questions: language.text(.iosGuideDraftQuestions)
    case .decision: language.text(.iosGuideOutlineDecision)
    case .keyPoint: language.text(.iosGuideFindMainPoint)
    }
  }

  func localizedOffer(_ language: InterfaceLanguage) -> String {
    switch self {
    case .questions: language.text(.iosGuideOfferQuestions)
    case .decision: language.text(.iosGuideOfferDecision)
    case .keyPoint: language.text(.iosGuideOfferKeyPoint)
    }
  }
}
