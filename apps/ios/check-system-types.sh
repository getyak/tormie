#!/bin/sh
set -eu
cd "$(dirname "$0")"
TORMIE_SYSTEM_SDK="$(xcrun --sdk iphonesimulator --show-sdk-path)"
TORMIE_SYSTEM_ARCH="${TORMIE_SIMULATOR_ARCH:-$(uname -m)}"
case "$TORMIE_SYSTEM_ARCH" in arm64|x86_64) ;; *) exit 1 ;; esac
# Type checking only: no app build, signing, audio, Simulator or service launch.
xcrun --sdk iphonesimulator swiftc -typecheck -parse-as-library \
  -target "$TORMIE_SYSTEM_ARCH-apple-ios26.0-simulator" -sdk "$TORMIE_SYSTEM_SDK" \
  NativeCaptureCore.swift LiveCaptionCore.swift LiveCaptionAudio.swift InteractionCore.swift LiveCore.swift ChatMedia.swift ServiceClient.swift RecordFeed.swift \
  MediaPreviewCore.swift SecureSession.swift ChatMarkdown.swift ConversationOnboarding.swift RecordTags.swift RecordTagScope.swift WorkspaceStore.swift SyncDrain.swift AudioDraftStore.swift VideoDiaryStore.swift \
  SystemCaptureCore.swift SystemCaptureBridge.swift SystemCaptureIntents.swift SystemCaptureViews.swift SettingsDone.swift \
  VoiceCapture.swift SystemRecordingCore.swift RecordingActivity.swift SystemRecording.swift SystemRecordingIntents.swift SystemRecordingViews.swift \
  RecordReminderCore.swift RecordReminders.swift RecordReminderViews.swift SystemAppDelegate.swift \
  WatchPhoneStore.swift WatchPhoneBridge.swift ../watch/WatchProtocol.swift ../watch/WatchCaptureJournal.swift ../watch/WatchMessages.swift
xcrun --sdk iphonesimulator swiftc -typecheck -parse-as-library -application-extension \
  -target "$TORMIE_SYSTEM_ARCH-apple-ios26.0-simulator" -sdk "$TORMIE_SYSTEM_SDK" -D TORMIE_WIDGET_EXTENSION \
  SystemCaptureCore.swift SystemCaptureIntents.swift SystemRecordingCore.swift SystemRecordingIntents.swift RecordingActivity.swift \
  Extensions/Widgets/TormieWidgets.swift Extensions/Widgets/RecordingLiveActivity.swift
xcrun --sdk iphonesimulator swiftc -typecheck -parse-as-library -application-extension \
  -target "$TORMIE_SYSTEM_ARCH-apple-ios26.0-simulator" -sdk "$TORMIE_SYSTEM_SDK" \
  SystemCaptureCore.swift Extensions/Share/ShareViewController.swift
printf 'System app layer, widgets/Live Activity and Share extension types passed.\n'
