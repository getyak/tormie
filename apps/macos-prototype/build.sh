#!/bin/bash
set -euo pipefail
source_root="$(cd "$(dirname "$0")" && pwd)"
bundle_path="${1:-$source_root/../../outputs/Tormie Pi Prototype.app}"
node_path="$(command -v node)"
pi_path="$(command -v pi)"
mkdir -p "$bundle_path/Contents/MacOS" "$bundle_path/Contents/Resources/prototype"
swiftc -swift-version 5 -O -framework Cocoa -framework WebKit -framework AuthenticationServices "$source_root/TormieMac.swift" -o "$bundle_path/Contents/MacOS/TormiePiPrototype"
swiftc -swift-version 5 -O -framework Security "$source_root/SessionVault.swift" -o "$bundle_path/Contents/Resources/TormieSessionVault"
cp "$source_root/"*.mjs "$source_root/pi-guard.ts" "$bundle_path/Contents/Resources/prototype/"
cp -R "$source_root/web" "$source_root/skills" "$bundle_path/Contents/Resources/prototype/"
cp "$source_root/../../design/assets/tormie/macos-icon.png" "$bundle_path/Contents/Resources/TormieIcon.png"
icon_set="$(mktemp -d)/Tormie.iconset"
mkdir -p "$icon_set"
for icon_size in 16 32 128 256 512; do
  sips -z "$icon_size" "$icon_size" "$bundle_path/Contents/Resources/TormieIcon.png" --out "$icon_set/icon_${icon_size}x${icon_size}.png" >/dev/null
  double_size=$((icon_size * 2))
  sips -z "$double_size" "$double_size" "$bundle_path/Contents/Resources/TormieIcon.png" --out "$icon_set/icon_${icon_size}x${icon_size}@2x.png" >/dev/null
done
iconutil -c icns "$icon_set" -o "$bundle_path/Contents/Resources/Tormie.icns"
rm -rf "$(dirname "$icon_set")"
cp "$source_root/../../design/assets/tormie/wave.png" "$bundle_path/Contents/Resources/prototype/web/wave.png"
python3 - "$bundle_path" "$node_path" "$pi_path" "${TORMIE_PROTO_DATA:-}" "${TORMIE_SERVICE_URL:-https://smile-m4-minimac-mini.tail25e61f.ts.net:18443}" <<'PY'
import json, plistlib, sys
from pathlib import Path
bundle=Path(sys.argv[1])
runtime={'node':sys.argv[2],'pi':sys.argv[3]}
if sys.argv[4]: runtime['data']=sys.argv[4]
runtime['service']=sys.argv[5]
(bundle/'Contents/Resources/runtime.json').write_text(json.dumps(runtime))
with (bundle/'Contents/Info.plist').open('wb') as f:
    plistlib.dump({'CFBundleName':'Tormie','CFBundleDisplayName':'Tormie','CFBundleIconFile':'Tormie.icns','CFBundleExecutable':'TormiePiPrototype','CFBundleIdentifier':'com.cubxxw.tormie.pi-prototype','CFBundleVersion':'1','CFBundleShortVersionString':'0.1.0','CFBundlePackageType':'APPL','LSMinimumSystemVersion':'14.0','NSHighResolutionCapable':True,'NSAppTransportSecurity':{'NSAllowsLocalNetworking':True}},f)
PY
codesign --force --deep --sign - "$bundle_path" >/dev/null 2>&1
echo "$bundle_path"
