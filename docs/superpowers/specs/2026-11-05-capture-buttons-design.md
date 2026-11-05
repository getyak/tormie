# Configurable capture and direct voice entry

Owner request: keep text inside the three configurable bottom actions and remove the extra tap before voice capture. These implementation choices follow that request; they are not separate owner approval or runtime acceptance.

## Direction

Keep the existing SwiftUI/UIKit architecture and persisted `write,voice,add` defaults. Remove the extra floating keyboard control, including during reading collapse. The menu remains the fallback for every capture action. Settings shows the actual three-position arrangement and lets each position choose any existing action, swapping occupied choices without duplicates.

Open text only on explicit selection. Use a spacious, flexible editor with a quiet placeholder, one attachment entrance and a clear Save action. Retain the owner-bound draft and existing original-first save behavior. Attachments and AI preferences keep their existing boundaries.

Voice routes that explicitly request a new recording start once when the scene is active, requesting microphone permission when needed. Existing-session links inspect that session and never create a replacement. An active recorder is reused. Dismissal cancels pending preparation; errors require an explicit retry. Returning from background or an interruption must not start another session.

## Approaches

Selected: refine the existing three-button dock and editor. It preserves preferences, familiar gestures and existing recovery. A persistent text field repeats the text button and conflicts with the owner's request. A separate new capture screen adds navigation without improving capture.

## Verification

Exercise the one-shot start policy, permission/cancellation boundaries, preference swapping, editor draft retention and idle/collapsed dock. Run native host tests, Simulator build and available focused UI checks using synthetic content. Preserve physical-device, system Shortcuts and TestFlight acceptance as separate gates.

References: [Apple buttons](https://developer.apple.com/design/human-interface-guidelines/buttons), [App Intent runtime](https://developer.apple.com/documentation/appintents/configuring-the-runtime-behavior-of-your-app-intents).
