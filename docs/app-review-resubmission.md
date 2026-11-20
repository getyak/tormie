# Tormie 1.0.0 App Review resubmission

Apple reviewed build 1030 and raised two issues on November 18, 2026. It could not find the persistent audio feature under guideline 2.5.4. Under guideline 2.1(a), it reported that the Watch app did not load content after iPhone sign-in.

## Reviewer notes for the revised build

**2.5.4 — User-started audio recording**

1. Sign in to Tormie on iPhone with the demo account in App Review Information.
2. From the workspace, tap the three-line menu at the top left and tap **Record with screen locked**. Allow microphone access on first use. The recorder starts and displays a Live Activity.
3. Go to the Home Screen or lock iPhone while continuing to speak. Tap **Finish & Save** from the Live Activity or return to the recording screen to finish.
4. Open the saved recording in Tormie and play it. The original includes the audio recorded while Tormie was in the background. The user starts and ends each recording. Recording audio for a note is the intended use of the background audio mode.

**2.1(a) — Apple Watch companion**

1. Install Tormie on the paired Apple Watch and leave the signed-in Tormie app open on the unlocked iPhone. Open Tormie on the Watch. It checks the connection automatically during first launch.
2. If the connection screen remains, tap **Check connection** after the current check finishes. On iPhone, **App settings → Devices & sync → Apple Watch** shows the connection status. If **Retry connection and sync** appears, tap it.
3. Once the microphone button is visible on Watch, record a short sample, tap **Finish**, then open the new recording on iPhone after sync. Watch Recents contains recordings made on that Watch, so the list is empty on a fresh installation. Microphone access is needed for recording. Audio transcription is optional and separate from original recording and sync.

## Release verification

- Use a fresh App Store-eligible build of version 1.0.0. Verify Apple processing, the bundle versions and the exact selected build in App Store Connect.
- On a physical iPhone, demonstrate the background recording flow with a synthetic sample. Show the Home Screen during active recording, then finish and play the original. Include the recording or a reviewer-accessible link in App Review Information as Apple requested.
- On a physical paired iPhone and Apple Watch, verify first connection, local recording, Watch Recents and delivery of the original to iPhone with transcription disabled. Check recovery after a delayed connection and record the tested build and OS versions.
- Retain the dedicated review account and its synthetic workspace. Keep credentials and private content out of test artifacts and repository files.
- After resubmitting the corrected version, read back the selected build and review status.
