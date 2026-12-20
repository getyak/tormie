import SwiftUI
import UIKit

enum TormieCompanionState: String, CaseIterable, Identifiable {
    case idle, wave, listening, thinking, saved, rest, photo

    var id: String { rawValue }

    var title: String {
        switch self {
        case .idle: "Here"
        case .wave: "Hello"
        case .listening: "Listening"
        case .thinking: "Thinking"
        case .saved: "Saved"
        case .rest: "Resting"
        case .photo: "A little moment"
        }
    }

    #if DEBUG
    var previewDescription: String {
        switch self {
        case .idle: "A quiet companion beside the conversation."
        case .wave: "A small hello when you choose to return."
        case .listening: "Artwork preview. The microphone is not active."
        case .thinking: "Artwork preview. No reply is being generated."
        case .saved: "Artwork preview. No record has been saved."
        case .rest: "No streaks, reminders or pressure to return."
        case .photo: "A companion portrait, made for Tormie."
        }
    }

    #endif

    var hasEntranceMotion: Bool {
        self == .wave || self == .listening || self == .thinking
    }
}

private enum CompanionArtwork {
    static let images: [TormieCompanionState: UIImage] = Dictionary(
        uniqueKeysWithValues: TormieCompanionState.allCases.compactMap { state in
            guard let path = Bundle.main.path(forResource: state.rawValue, ofType: "png", inDirectory: "TormieAssets"),
                  let image = UIImage(contentsOfFile: path) else { return nil }
            return (state, image)
        }
    )
}

/// Decorative artwork. Keep actual service, capture and storage status in adjacent text.
struct TormieCompanion: View {
    var state: TormieCompanionState = .idle
    var size: CGFloat = 48
    var animated = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var lifted = false

    private var motionKey: String { "\(state.rawValue)-\(animated)-\(reduceMotion)" }

    var body: some View {
        Group {
            if let image = CompanionArtwork.images[state] ?? CompanionArtwork.images[.idle] {
                Image(uiImage: image).resizable().scaledToFit()
            } else {
                Image(systemName: "doc.text.fill").resizable().scaledToFit()
                    .foregroundStyle(Color(red: 0.22, green: 0.35, blue: 0.29))
                    .padding(size * 0.18)
            }
        }
        .frame(width: size, height: size)
        .rotationEffect(.degrees(lifted && !reduceMotion ? -2 : 0), anchor: .bottom)
        .offset(y: lifted && !reduceMotion ? -1.5 : 0)
        .accessibilityHidden(true)
        .task(id: motionKey) {
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) { lifted = false }
            guard animated, state.hasEntranceMotion, !reduceMotion else { return }
            // One finite response to entry or a changed state; no repeated decoration.
            withAnimation(.spring(duration: 0.36, bounce: 0)) { lifted = true }
        }
    }
}

struct TormieMark: View {
    var size: CGFloat = 27
    var body: some View {
        TormieCompanion(size: size)
            .background(Color(red: 0.94, green: 0.96, blue: 0.94), in: Circle())
    }
}

#if DEBUG
struct TormieCompanionPreview: View {
    @State private var selected: TormieCompanionState = .wave

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 18) {
                TormieCompanion(state: selected, size: 86, animated: true)
                VStack(alignment: .leading, spacing: 6) {
                    Text(selected.title).font(.headline)
                    Text(selected.previewDescription).font(.footnote).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(TormieCompanionState.allCases) { state in
                        Button { selected = state } label: {
                            VStack(spacing: 4) {
                                TormieCompanion(state: state, size: 42)
                                Text(state.title).font(.caption2)
                            }
                            .frame(minWidth: 62, minHeight: 66)
                            .padding(.horizontal, 4)
                            .background(selected == state ? Color.primary.opacity(0.07) : .clear, in: RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(selected == state ? Color.primary.opacity(0.35) : .clear))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Preview \(state.title) artwork")
                        .accessibilityAddTraits(selected == state ? .isSelected : [])
                        .accessibilityIdentifier("companion-preview-\(state.rawValue)")
                    }
                }
            }
            Text("Character preview · simulated states").font(.caption).foregroundStyle(.secondary)
        }
        .padding(.vertical, 6)
    }
}
#endif
