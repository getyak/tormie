#!/bin/sh
set -eu
cd "$(dirname "$0")"
TORMIE_SIMULATOR_ARCH="${TORMIE_SIMULATOR_ARCH:-$(uname -m)}"
case "$TORMIE_SIMULATOR_ARCH" in
  arm64|x86_64) ;;
  *) echo "Unsupported simulator architecture: $TORMIE_SIMULATOR_ARCH" >&2; exit 1 ;;
esac
TORMIE_SIMULATOR_SDK="$(xcrun --sdk iphonesimulator --show-sdk-path)"
TORMIE_ASSET_SOURCE="../../design/assets/tormie"
for TORMIE_ASSET in app-icon idle wave listening thinking saved rest photo scan-seal; do
  if [ ! -f "$TORMIE_ASSET_SOURCE/$TORMIE_ASSET.png" ]; then
    printf 'Missing companion artwork: %s/%s.png\n' "$TORMIE_ASSET_SOURCE" "$TORMIE_ASSET" >&2
    exit 1
  fi
done
rm -rf build/Tormie.app
mkdir -p build/Tormie.app
TORMIE_SIGNING_ID="TORMIETEST.${TORMIE_BUNDLE_IDENTIFIER:-com.tormie.prototype}"
cat > build/simulator-entitlements.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>application-identifier</key><string>$TORMIE_SIGNING_ID</string>
<key>com.apple.developer.team-identifier</key><string>TORMIETEST</string>
<key>keychain-access-groups</key><array><string>$TORMIE_SIGNING_ID</string></array>
</dict></plist>
EOF
xcrun --sdk iphonesimulator swiftc -parse-as-library -D TORMIE_STANDALONE_CAPTURE \
  -target "$TORMIE_SIMULATOR_ARCH-apple-ios26.0-simulator" \
  -sdk "$TORMIE_SIMULATOR_SDK" -Onone -whole-module-optimization -module-name Tormie \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker build/simulator-entitlements.plist \
  RecordReminderCore.swift RecordReminders.swift AgentUpdates.swift RecordReminderViews.swift SystemRecordingCore.swift SystemRecording.swift SystemRecordingIntents.swift RecordingActivity.swift AgentGlance.swift SystemRecordingViews.swift SystemCaptureCore.swift SystemCaptureBridge.swift SystemCaptureIntents.swift SystemCaptureViews.swift SystemAppDelegate.swift TormieReleaseApp.swift TormieCompanion.swift InteractionCore.swift LiveCore.swift ChatMedia.swift RecordFeed.swift LiveRecordCard.swift RecordReplyViews.swift ShareCardCore.swift ShareCardRenderer.swift ShareEditionViews.swift ShareRecording.swift ShareCardStudio.swift ChatMarkdown.swift MarkdownEditor.swift CaptureLocation.swift NotePlacesViews.swift AssistantMarkdown.swift RecordSwipePriority.swift ServiceClient.swift DeveloperAccessCore.swift DeveloperAccess.swift AgentConnectionsCore.swift AgentConnectionsModel.swift AgentConnectionsViews.swift ConnectAppsCore.swift ConnectAppsView.swift CapabilityCore.swift SetupAssistantCore.swift SetupAssistantModel.swift SetupAssistantViews.swift CapabilitySetupModel.swift CapabilitySettingsView.swift ChatToolCard.swift ConversationOnboarding.swift OnboardingGuidance.swift RecordTags.swift RecordTagScope.swift RecordTaggedText.swift NoteCalendarSheet.swift AgentSpaceCore.swift AgentSpaceModel.swift AgentSpaceViews.swift AgentSpaceEditors.swift AgentSpaceActivity.swift AgentMarkdownWorkspace.swift AgentMarkdownWorkspaceModel.swift SecureSession.swift WorkspaceStore.swift WorkspaceCleanup.swift DeviceAccountStores.swift SyncDrain.swift AudioDraftStore.swift NativeOAuth.swift VoiceCapture.swift LiveCaptionCore.swift LiveCaptionAudio.swift MediaPreviewCore.swift LiveMedia.swift PhotoViewer.swift NativeCaptureCore.swift VoiceTrackingButton.swift NativeCaptureControls.swift VideoDiaryStore.swift VideoDiaryCapture.swift WorkspacePager.swift CaptureDelivery.swift ChatAttachmentPicker.swift LiveWorkspace.swift AnswerView.swift PhoneConnectionView.swift LibraryViews.swift LiveVoiceCall.swift LiveChatComposer.swift ChatComposerVoice.swift ChatComposerEmoji.swift ChatMessageActions.swift ChatMessagePan.swift ChatComposerMedia.swift VoiceWaveform.swift RecordTrashViews.swift DeviceSettings.swift InterfaceLanguage.swift InterfaceCatalog.swift AppSettings.swift SettingsDone.swift AccountSettings.swift LiveSheets.swift RecordSearch.swift RecordSearchView.swift WatchPhoneStore.swift WatchPhoneBridge.swift WatchSettings.swift ../watch/WatchProtocol.swift ../watch/WatchCaptureJournal.swift ../watch/WatchMessages.swift -o build/Tormie.app/Tormie
cp Info.plist build/Tormie.app/Info.plist
/usr/libexec/PlistBuddy -c 'Add :DTPlatformName string iphonesimulator' build/Tormie.app/Info.plist
/usr/libexec/PlistBuddy -c 'Add :CFBundleSupportedPlatforms array' build/Tormie.app/Info.plist
/usr/libexec/PlistBuddy -c 'Add :CFBundleSupportedPlatforms:0 string iPhoneSimulator' build/Tormie.app/Info.plist
if [ -n "${TORMIE_BUNDLE_IDENTIFIER:-}" ]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $TORMIE_BUNDLE_IDENTIFIER" build/Tormie.app/Info.plist
fi
mkdir -p build/Tormie.app/ConnectApps
cp Resources/ConnectApps/*.png build/Tormie.app/ConnectApps/
for TORMIE_LOCALE in en ja zh-Hans zh-Hant; do
  cp -R "SystemStrings/$TORMIE_LOCALE.lproj" build/Tormie.app/
done
mkdir -p build/Tormie.app/TormieAssets
for TORMIE_ASSET in app-icon idle wave listening thinking saved rest photo scan-seal; do
  cp "$TORMIE_ASSET_SOURCE/$TORMIE_ASSET.png" "build/Tormie.app/TormieAssets/$TORMIE_ASSET.png"
done
mkdir -p build/Tormie.app/TormieAssets/Agents
for TORMIE_AGENT_MARK in pi codex claude; do
  cp "../website/public/assets/agents/$TORMIE_AGENT_MARK.png" build/Tormie.app/TormieAssets/Agents/
done
mkdir -p build/Tormie.app/TormieAssets/Fonts
cp ../../design/fonts/*.ttf ../../design/fonts/*-OFL.txt build/Tormie.app/TormieAssets/Fonts/
# Derive simulator icon sizes from the approved master, without changing source artwork.
sips -z 120 120 "$TORMIE_ASSET_SOURCE/app-icon.png" --out build/Tormie.app/AppIcon60x60@2x.png >/dev/null
sips -z 180 180 "$TORMIE_ASSET_SOURCE/app-icon.png" --out build/Tormie.app/AppIcon60x60@3x.png >/dev/null
/usr/libexec/PlistBuddy -c 'Add :CFBundleIcons dict' build/Tormie.app/Info.plist
/usr/libexec/PlistBuddy -c 'Add :CFBundleIcons:CFBundlePrimaryIcon dict' build/Tormie.app/Info.plist
/usr/libexec/PlistBuddy -c 'Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles array' build/Tormie.app/Info.plist
/usr/libexec/PlistBuddy -c 'Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles:0 string AppIcon60x60' build/Tormie.app/Info.plist
codesign --force --sign - build/Tormie.app
printf 'Built %s\n' "$(pwd)/build/Tormie.app"
