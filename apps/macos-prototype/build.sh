#!/bin/bash
set -euo pipefail
export MACOSX_DEPLOYMENT_TARGET=14.0
source_root="$(cd "$(dirname "$0")" && pwd)"
bundle_path="${1:-$source_root/../../outputs/Tormie.app}"
source_commit="$(git -C "$source_root" rev-parse --verify HEAD 2>/dev/null || true)"
source_dirty=false
if [[ -n "$source_commit" && -n "$(git -C "$source_root" status --porcelain --untracked-files=normal)" ]]; then
  source_dirty=true
fi
node_path="$(command -v node)"
uninstall_sources="$(mktemp -dt tormie-uninstaller)"
trap 'rm -rf "$uninstall_sources"' EXIT
{
  printf 'let systemPackageLifecycle = #"""\n'
  cat "$source_root/../../scripts/release/macos/pkg-lifecycle.sh"
  printf '"""#\n'
} > "$uninstall_sources/SystemPackageLifecycle.swift"
# An explicit command permits an account-only verification bundle when the optional local Harness is unavailable.
pi_path=""
mkdir -p "$bundle_path/Contents/MacOS" "$bundle_path/Contents/Resources/prototype"
"$node_path" "$source_root/package-connections.mjs" "$bundle_path/Contents/Resources/prototype/node_modules"
"$node_path" "$source_root/package-runtime.mjs" "$bundle_path/Contents/Resources/runtime"
"$node_path" "$source_root/package-scenes.mjs" "$bundle_path/Contents/Resources/prototype/web/vendor/three"
"$node_path" "$source_root/package-editor.mjs" "$bundle_path/Contents/Resources/prototype/vendor/vditor"
"$node_path" "$source_root/package-map.mjs" "$bundle_path/Contents/Resources/prototype/web/vendor/maplibre"
sparkle_flags=()
if [[ -n "${TORMIE_SPARKLE_ROOT:-}${TORMIE_MAC_UPDATE_FEED:-}${TORMIE_MAC_UPDATE_PUBLIC_KEY:-}" ]]; then
  : "${TORMIE_SPARKLE_ROOT:?Point to the pinned Sparkle distribution}"
  : "${TORMIE_MAC_UPDATE_FEED:?Provide the release appcast URL}"
  : "${TORMIE_MAC_UPDATE_PUBLIC_KEY:?Provide the release appcast public key}"
  mkdir -p "$bundle_path/Contents/Frameworks"
  /usr/bin/ditto "$TORMIE_SPARKLE_ROOT/Sparkle.framework" "$bundle_path/Contents/Frameworks/Sparkle.framework"
  cp "$TORMIE_SPARKLE_ROOT/LICENSE" "$bundle_path/Contents/Resources/Sparkle-LICENSE.txt"
  sparkle_flags=(-F "$TORMIE_SPARKLE_ROOT" -framework Sparkle -Xlinker -rpath -Xlinker @executable_path/../Frameworks)
elif [[ -e "$bundle_path/Contents/Frameworks/Sparkle.framework" ]]; then
  echo 'Use a clean build bundle when switching updater configurations.' >&2
  exit 1
fi
swiftc -swift-version 5 -O ${sparkle_flags[@]+"${sparkle_flags[@]}"} -framework Cocoa -framework WebKit -framework Carbon -framework AuthenticationServices -framework CoreLocation -framework UserNotifications "$source_root/TerminalIntegration.swift" "$source_root/MacLifecycleActions.swift" "$source_root/MacUpdates.swift" "$source_root/InstallationLifecycle.swift" "$source_root/TormieMac.swift" "$source_root/MacShortcuts.swift" "$source_root/FloatingCapture.swift" "$source_root/ShareCardExport.swift" "$source_root/NativeWorkspaceServices.swift" "$source_root/MacDeviceCaptions.swift" "$source_root/../ios/LiveCaptionCore.swift" "$source_root/../ios/LiveCaptionAudio.swift" "$source_root/RecordWindows.swift" -o "$bundle_path/Contents/MacOS/TormiePiPrototype"
swiftc -swift-version 5 -O -framework Security "$source_root/SessionVault.swift" -o "$bundle_path/Contents/Resources/TormieSessionVault"
swiftc -swift-version 5 -O -parse-as-library -framework Cocoa "$source_root/TerminalIntegration.swift" "$source_root/UninstallHelper.swift" "$uninstall_sources/SystemPackageLifecycle.swift" -o "$bundle_path/Contents/Resources/TormieUninstall"
helper="$bundle_path/Contents/Resources/prototype"
# Rebuilding an older output must also retire the previous bundled method and packagers.
rm -f "$helper"/package-*.mjs "$helper/skills/quiet-planning/SKILL.md"
rmdir "$helper/skills/quiet-planning" 2>/dev/null || true
for module in "$source_root/"*.mjs; do
  case "${module##*/}" in package-*.mjs) continue ;; esac
  cp "$module" "$helper/"
done
cp "$source_root/pi-guard.ts" "$helper/"
"$node_path" "$source_root/package-shared-capabilities.mjs" "$bundle_path/Contents/packages/capabilities"
cp -R "$source_root/acp-catalog" "$source_root/web" "$bundle_path/Contents/Resources/prototype/"
"$node_path" "$source_root/package-cards.mjs" "$bundle_path/Contents/Resources/prototype/card-tool-catalog.json"
"$node_path" "$source_root/package-desktop.mjs" "$bundle_path/Contents/Resources/prototype/web/"
mkdir -p "$bundle_path/Contents/Resources/prototype/web/design"
cp "$source_root/../../design/workspace-sharing.css" "$bundle_path/Contents/Resources/prototype/web/design/"
mkdir -p "$bundle_path/Contents/Resources/prototype/web/design/fonts"
cp "$source_root/../../design/fonts/"*.woff2 "$source_root/../../design/fonts/"*-OFL.txt "$bundle_path/Contents/Resources/prototype/web/design/fonts/"
mkdir -p "$bundle_path/Contents/Resources/prototype/web/assets/agents"
cp "$source_root/../website/public/assets/agents/"{pi,codex,claude}.png "$bundle_path/Contents/Resources/prototype/web/assets/agents/"
mkdir -p "$bundle_path/Contents/Resources/prototype/web/assets/plugins"
cp "$source_root/../ios/Resources/ConnectApps/"{github,linear,notion,gmail,context7,deepwiki,skill-journal,skill-enrich,skill-audio,skill-polish,skill-clarity,skill-writer}.png "$bundle_path/Contents/Resources/prototype/web/assets/plugins/"
cp "$source_root/../ios/Resources/ConnectApps/README.md" "$bundle_path/Contents/Resources/prototype/web/assets/plugins/"
mkdir -p "$bundle_path/Contents/Resources/prototype/web/design/assets/tormie"
cp "$source_root/../../design/assets/tormie/"{idle,wave,saved,thinking,rest,scan-seal}.png "$bundle_path/Contents/Resources/prototype/web/design/assets/tormie/"
cp "$source_root/../../design/assets/tormie/macos-icon.png" "$bundle_path/Contents/Resources/TormieIcon.png"
python3 - "$bundle_path" <<'PYICON'
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess, sys
resources=Path(sys.argv[1])/'Contents/Resources'
with TemporaryDirectory(prefix='tormie-icon-') as temp:
    iconset=Path(temp)/'Tormie.iconset'
    iconset.mkdir()
    for size in (16,32,128,256,512):
        for scale in (1,2):
            suffix='@2x' if scale==2 else ''
            output=iconset/f'icon_{size}x{size}{suffix}.png'
            subprocess.run(['sips','-z',str(size*scale),str(size*scale),str(resources/'TormieIcon.png'),'--out',str(output)],check=True,stdout=subprocess.DEVNULL)
    subprocess.run(['iconutil','-c','icns',str(iconset),'-o',str(resources/'Tormie.icns')],check=True)
PYICON
cp "$source_root/../../design/assets/tormie/wave.png" "$bundle_path/Contents/Resources/prototype/web/wave.png"
python3 - "$bundle_path" "$node_path" "$pi_path" "${TORMIE_PROTO_DATA:-}" "${TORMIE_SERVICE_URL:-https://api.tormie.com}" "$source_commit" "$source_dirty" <<'PY'
import json, plistlib, sys
from pathlib import Path
bundle=Path(sys.argv[1])
import shutil, os
runtime={'node':'runtime/node','pi':''}
runtime['service']=sys.argv[5]
if sys.argv[4]: runtime['data']=sys.argv[4]
if os.environ.get('TORMIE_SESSION_NAMESPACE'): runtime['sessionNamespace']=os.environ['TORMIE_SESSION_NAMESPACE']
(bundle/'Contents/Resources/runtime.json').write_text(json.dumps(runtime))
with (bundle/'Contents/Info.plist').open('wb') as f:
    info={'CFBundleName':'Tormie','CFBundleDisplayName':'Tormie','CFBundleIconFile':'Tormie.icns','CFBundleExecutable':'TormiePiPrototype','CFBundleIdentifier':'com.cubxxw.tormie.pi-prototype','CFBundleURLTypes':[{'CFBundleURLName':'com.cubxxw.tormie.records','CFBundleURLSchemes':['tormie']}],'CFBundleVersion':os.environ.get('TORMIE_MAC_BUILD','3'),'CFBundleShortVersionString':os.environ.get('TORMIE_MAC_VERSION','0.2.0'),'CFBundlePackageType':'APPL','LSMinimumSystemVersion':'14.0','NSHighResolutionCapable':True,'NSMicrophoneUsageDescription':'Record original audio when you choose voice capture.','NSCameraUsageDescription':'Record original video when you choose video capture.','NSLocationUsageDescription':'Add your current location to a note when you choose to.','NSAppTransportSecurity':{'NSAllowsLocalNetworking':True}}
    if sys.argv[6]:
        info['TormieSourceCommit'] = sys.argv[6]
        info['TormieSourceDirty'] = sys.argv[7] == 'true'
    plistlib.dump(info,f)
PY
if [[ ${#sparkle_flags[@]} -gt 0 ]]; then
  python3 "$source_root/../../scripts/release/macos/configure_update.py" "$bundle_path"
fi
"$node_path" "$source_root/package-cli.mjs" "$bundle_path"
codesign --force --deep --preserve-metadata=entitlements --sign - "$bundle_path" >/dev/null 2>&1
echo "$bundle_path"
