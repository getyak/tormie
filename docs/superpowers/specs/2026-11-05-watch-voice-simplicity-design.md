# Seamless Watch and voice retranscription — GET-397

The owner requested default live text without configuration, a useful connection flow with minimal friction, and retranscription from a long-pressed iOS voice module. Their standing instructions authorize routine implementation choices without another approval round.

## Behavior

- The signed-in iPhone automatically authorizes its paired, installed Tormie Watch app. Activation, installation, foreground return and reachability changes refresh the same account-bound connection. No separate Connect or transcription switch is required.
- New Watch recordings enable live text by default. The settings section explains the behavior and names Doubao; missing service support or reachability must not block original recording. Recovered and historical originals never inherit automatic processing consent.
- Settings distinguish checking, no paired Watch, app not installed, ready and temporarily offline. A recovery action retries connection and pending delivery; it never claims the Watch is online merely because an account approval exists.
- Watch's initial guidance asks the user to open/sign in to Tormie on iPhone. A Record action that obtains its binding continues into recording without requiring a second tap. Actual microphone permission remains a system interaction.
- Long-pressing an iOS audio record offers Transcribe or Transcribe again, including after successful recognition. Progress is shared across presentations; a repeated tap cannot dispatch overlapping ASR. Failure keeps existing words and original audio and leaves an explicit retry.
- Retranscription operates on the exact current record version. Original written captions cannot be replaced. Previous derived versions remain inspectable, and account changes reject late results.

## Approach

Keep SwiftUI, WatchConnectivity, the durable Watch inbox and the existing record transcript endpoint. Automatic connection replaces redundant setup; retaining the existing manual setup would not meet the request. Independent Watch login or a new transport would add unrelated account and synchronization work.

The owner selected defaults and gestures. The implementation chooses a small connection-state model, existing lifecycle callbacks, contextual recovery, and reuse of the existing owner/version-scoped transcription state. This is an implementation scope, not evidence of real-device acceptance or publication.

## Verification

Behavior tests cover automatic account approval and renewal, pairing/install prerequisites, stale account rejection, default consent migration, new versus recovered recordings, and retranscription retry/version identity. UI checks cover the long-press action and progress/failure states. Run native host tests, device-SDK type checks and a serial Simulator build when resource/session controls allow. Request independent code review before delivery.

The branch starts from freshly fetched main and integrates the published 0.1.17 baseline from PR #36. Keep the task PR stacked on that baseline so its diff remains reviewable; do not bypass its outstanding merge/CI gates. TestFlight publication is separate.

## Platform references

- [Watch installation state](https://developer.apple.com/documentation/watchconnectivity/wcsession/iswatchappinstalled)
- [Watch state changes](https://developer.apple.com/documentation/watchconnectivity/wcsessiondelegate/sessionwatchstatedidchange(_:))
- [Background application context](https://developer.apple.com/documentation/watchconnectivity/wcsession/updateapplicationcontext(_:))
