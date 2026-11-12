#!/bin/sh
set -eu
# Run under dev-ios-session; the probe has its own synthetic bundle and no service account.
: "${IOS_SIMULATOR_ID:?Run under dev-ios-session with an allowlisted Simulator}"
TORMIE_PROOF_DIR="${1:?Pass an absolute artifact directory outside Git}"
case "$TORMIE_PROOF_DIR" in /*) ;; *) echo 'Use an absolute artifact path.' >&2; exit 1;; esac
if [ -e "$TORMIE_PROOF_DIR/native-proof.json" ]; then echo 'Choose a fresh artifact directory.' >&2; exit 1; fi
cd "$(dirname "$0")/../.."
mkdir -p "$TORMIE_PROOF_DIR/ShareProof.app/TormieAssets"
TORMIE_PROOF_SDK="$(xcrun --sdk iphonesimulator --show-sdk-path)"
xcrun --sdk iphonesimulator swiftc -parse-as-library -target arm64-apple-ios26.0-simulator -sdk "$TORMIE_PROOF_SDK" apps/ios/LiveCore.swift apps/ios/ChatMedia.swift apps/ios/ServiceClient.swift apps/ios/ShareCardCore.swift apps/ios/ShareCardRenderer.swift apps/ios/ShareCardStudio.swift apps/ios/Tests/ShareCardRenderProbe.swift -o "$TORMIE_PROOF_DIR/ShareProof.app/ShareProof"
cat > "$TORMIE_PROOF_DIR/ShareProof.app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.tormie.qa.shareproof</string><key>CFBundleExecutable</key><string>ShareProof</string><key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1.0</string><key>CFBundleName</key><string>Tormie Share Proof</string><key>CFBundlePackageType</key><string>APPL</string><key>LSRequiresIPhoneOS</key><true/><key>DTPlatformName</key><string>iphonesimulator</string><key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array><key>UILaunchScreen</key><dict/></dict></plist>
PLIST
cp design/assets/tormie/idle.png "$TORMIE_PROOF_DIR/ShareProof.app/TormieAssets/"
codesign --force --sign - "$TORMIE_PROOF_DIR/ShareProof.app"
xcrun simctl boot "$IOS_SIMULATOR_ID" 2>/dev/null || true
xcrun simctl bootstatus "$IOS_SIMULATOR_ID" -b
xcrun simctl install "$IOS_SIMULATOR_ID" "$TORMIE_PROOF_DIR/ShareProof.app"
xcrun simctl launch "$IOS_SIMULATOR_ID" com.tormie.qa.shareproof
sleep 3
TORMIE_PROOF_CONTAINER="$(xcrun simctl get_app_container "$IOS_SIMULATOR_ID" com.tormie.qa.shareproof data)"
cp "$TORMIE_PROOF_CONTAINER"/Documents/native-* "$TORMIE_PROOF_DIR/"
xcrun simctl io "$IOS_SIMULATOR_ID" screenshot "$TORMIE_PROOF_DIR/studio.png"
xcrun simctl terminate "$IOS_SIMULATOR_ID" com.tormie.qa.shareproof

xcrun simctl uninstall "$IOS_SIMULATOR_ID" com.tormie.qa.shareproof
