#!/bin/sh
# Build Tormie for a physical iPhone and sign it with a local
# development identity plus a wildcard team provisioning profile.
#
# This is a local iteration tool. It produces an installable .app for one
# device; it is not a release path. Release signing stays in docs/testflight.md.
#
# Environment:
#   TORMIE_BUNDLE_IDENTIFIER  default com.tormie.prototype (never com.tormie.app)
#   TORMIE_TEAM               Apple Developer team ID
#   TORMIE_SIGN_IDENTITY      local Apple Development identity name or hash
#   TORMIE_PROFILE            path to a compatible development profile for this app and device
#   TORMIE_DISPLAY_NAME       default Tormie Dev
set -eu
cd "$(dirname "$0")"

TORMIE_BUNDLE_IDENTIFIER="${TORMIE_BUNDLE_IDENTIFIER:-com.tormie.prototype}"
: "${TORMIE_TEAM:?Set TORMIE_TEAM to the Apple Developer team ID.}"
: "${TORMIE_SIGN_IDENTITY:?Set TORMIE_SIGN_IDENTITY to an Apple Development identity.}"
: "${TORMIE_PROFILE:?Set TORMIE_PROFILE to a compatible development profile.}"
TORMIE_DISPLAY_NAME="${TORMIE_DISPLAY_NAME:-Tormie Dev}"
TORMIE_DEVICE_SDK="$(xcrun --sdk iphoneos --show-sdk-path)"
TORMIE_ASSET_SOURCE="../../design/assets/tormie"

if [ "$TORMIE_BUNDLE_IDENTIFIER" = "com.tormie.app" ]; then
  echo "Refusing to build over the released bundle identifier." >&2
  exit 1
fi
if [ ! -f "$TORMIE_PROFILE" ]; then
  echo "Missing provisioning profile: $TORMIE_PROFILE" >&2
  exit 1
fi

ENTRY_POINT=TormieReleaseApp.swift
OUT="build/device/Tormie.app"
if [ "${TORMIE_DEVICE_EVAL:-}" = "storage" ]; then
  if [ "$TORMIE_BUNDLE_IDENTIFIER" != "com.tormie.qa.storageeval" ]; then
    echo "Storage Eval requires the separate com.tormie.qa.storageeval identifier." >&2
    exit 1
  fi
  ENTRY_POINT="Tests/StorageEvalApp.swift Tests/StorageReliabilityTests.swift"
  TORMIE_DISPLAY_NAME="Storage Eval"
  OUT="build/storage-eval/Tormie.app"
fi
rm -rf "$OUT"
mkdir -p "$OUT"

cat > build/device-entitlements.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>application-identifier</key><string>$TORMIE_TEAM.$TORMIE_BUNDLE_IDENTIFIER</string>
<key>com.apple.developer.team-identifier</key><string>$TORMIE_TEAM</string>
<key>get-task-allow</key><true/>
<key>keychain-access-groups</key><array><string>$TORMIE_TEAM.$TORMIE_BUNDLE_IDENTIFIER</string></array>
</dict></plist>
EOF

# The source list mirrors build.sh. Keep the two in step when files are added.
xcrun --sdk iphoneos swiftc -parse-as-library -D TORMIE_STANDALONE_CAPTURE \
  -target arm64-apple-ios26.0 \
  -sdk "$TORMIE_DEVICE_SDK" -Onone -whole-module-optimization -module-name Tormie \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker build/device-entitlements.plist \
  RecordReminderCore.swift RecordReminders.swift AgentUpdates.swift RecordReminderViews.swift SystemRecordingCore.swift SystemRecording.swift SystemRecordingIntents.swift RecordingActivity.swift AgentGlance.swift SystemRecordingViews.swift SystemCaptureCore.swift SystemCaptureBridge.swift SystemCaptureIntents.swift SystemCaptureViews.swift SystemAppDelegate.swift $ENTRY_POINT TormieCompanion.swift InteractionCore.swift LiveCore.swift ChatMedia.swift RecordFeed.swift LiveRecordCard.swift RecordReplyViews.swift ShareCardCore.swift ShareCardRenderer.swift ShareEditionViews.swift ShareRecording.swift ShareCardStudio.swift ChatMarkdown.swift MarkdownEditor.swift CaptureLocation.swift NotePlacesViews.swift AssistantMarkdown.swift RecordSwipePriority.swift ServiceClient.swift DeveloperAccessCore.swift DeveloperAccess.swift AgentConnectionsCore.swift AgentConnectionsModel.swift AgentConnectionsViews.swift ConnectAppsCore.swift ConnectAppsView.swift CapabilityCore.swift SetupAssistantCore.swift SetupAssistantModel.swift SetupAssistantViews.swift CapabilitySetupModel.swift CapabilitySettingsView.swift ChatToolCard.swift ConversationOnboarding.swift OnboardingGuidance.swift RecordTags.swift RecordTagScope.swift RecordTaggedText.swift NoteCalendarSheet.swift AgentSpaceCore.swift AgentSpaceModel.swift AgentSpaceViews.swift AgentSpaceEditors.swift AgentSpaceActivity.swift AgentMarkdownWorkspace.swift AgentMarkdownWorkspaceModel.swift SecureSession.swift WorkspaceStore.swift WorkspaceCleanup.swift DeviceAccountStores.swift SyncDrain.swift AudioDraftStore.swift NativeOAuth.swift VoiceCapture.swift LiveCaptionCore.swift LiveCaptionAudio.swift MediaPreviewCore.swift LiveMedia.swift PhotoViewer.swift NativeCaptureCore.swift NativeCaptureControls.swift VoiceTrackingButton.swift VideoDiaryStore.swift VideoDiaryCapture.swift WorkspacePager.swift CaptureDelivery.swift ChatAttachmentPicker.swift LiveWorkspace.swift AnswerView.swift PhoneConnectionView.swift LibraryViews.swift LiveVoiceCall.swift LiveChatComposer.swift ChatComposerVoice.swift ChatComposerEmoji.swift ChatMessageActions.swift ChatMessagePan.swift ChatComposerMedia.swift VoiceWaveform.swift RecordTrashViews.swift DeviceSettings.swift InterfaceLanguage.swift InterfaceCatalog.swift AppSettings.swift SettingsDone.swift AccountSettings.swift LiveSheets.swift RecordSearch.swift RecordSearchView.swift WatchPhoneStore.swift WatchPhoneBridge.swift WatchSettings.swift ../watch/WatchProtocol.swift ../watch/WatchCaptureJournal.swift ../watch/WatchMessages.swift -o "$OUT/Tormie"

cp Info.plist "$OUT/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $TORMIE_BUNDLE_IDENTIFIER" "$OUT/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName $TORMIE_DISPLAY_NAME" "$OUT/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName $TORMIE_DISPLAY_NAME" "$OUT/Info.plist"

mkdir -p "$OUT/ConnectApps"
cp Resources/ConnectApps/*.png "$OUT/ConnectApps/"
for TORMIE_LOCALE in en ja zh-Hans zh-Hant; do
  cp -R "SystemStrings/$TORMIE_LOCALE.lproj" "$OUT/"
done
mkdir -p "$OUT/TormieAssets"
for TORMIE_ASSET in app-icon idle wave listening thinking saved rest photo scan-seal; do
  cp "$TORMIE_ASSET_SOURCE/$TORMIE_ASSET.png" "$OUT/TormieAssets/$TORMIE_ASSET.png"
done
mkdir -p "$OUT/TormieAssets/Agents"
for TORMIE_AGENT_MARK in pi codex claude; do
  cp "../website/public/assets/agents/$TORMIE_AGENT_MARK.png" "$OUT/TormieAssets/Agents/"
done
mkdir -p "$OUT/TormieAssets/Fonts"
cp ../../design/fonts/*.ttf ../../design/fonts/*-OFL.txt "$OUT/TormieAssets/Fonts/"

sips -z 120 120 "$TORMIE_ASSET_SOURCE/app-icon.png" --out "$OUT/AppIcon60x60@2x.png" >/dev/null
sips -z 180 180 "$TORMIE_ASSET_SOURCE/app-icon.png" --out "$OUT/AppIcon60x60@3x.png" >/dev/null
/usr/libexec/PlistBuddy -c 'Add :CFBundleIcons dict' "$OUT/Info.plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundleIcons:CFBundlePrimaryIcon dict' "$OUT/Info.plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles array' "$OUT/Info.plist"
/usr/libexec/PlistBuddy -c 'Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles:0 string AppIcon60x60' "$OUT/Info.plist"

cp "$TORMIE_PROFILE" "$OUT/embedded.mobileprovision"
codesign --force --sign "$TORMIE_SIGN_IDENTITY" --entitlements build/device-entitlements.plist "$OUT"
printf 'Built %s\n' "$(pwd)/$OUT"
