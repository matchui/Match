#!/bin/bash
# Build the startup/idle adapter inside a local GUI Bench checkout. Node 22.13+.
set -euo pipefail
cd "$(dirname "$0")"
root=$(cd "${1:?pass an absolute path to huacnlee/gui-bench}" && pwd)
case "${2:-appkit}" in
  appkit) name=match-appkit ;;
  catalyst) name=match ;;
  *) echo "Expected appkit or catalyst" >&2; exit 2 ;;
esac
dest="$root/apps/$name/target/release"
app="$dest/MatchGUI.app"
mkdir -p "$app/Contents/"{MacOS,Resources}
# Compile the upstream data definitions directly so both apps use identical orders.
node --input-type=module - "$root/apps/nsh/src/data.ts" <<'JS' > "$app/Contents/Resources/dashboard.js"
import { stripTypeScriptTypes } from 'node:module'
import { readFileSync } from 'node:fs'
console.log(stripTypeScriptTypes(readFileSync(process.argv[2], 'utf8')).replace(/^export /gm, ''))
console.log(readFileSync('dashboard.js','utf8'))
JS
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>match-bench</string>
<key>CFBundleIdentifier</key><string>dev.matchui.guibench</string>
<key>CFBundleName</key><string>MatchGUI</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>UIDeviceFamily</key><array><integer>6</integer></array>
<key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/></dict>
</dict></plist>
PLIST
exe="$app/Contents/MacOS/$name-bench"
if [[ "$name" == match-appkit ]]; then
  plist="$app/Contents/Info.plist"
  plutil -remove UIDeviceFamily "$plist"
  plutil -remove UIApplicationSceneManifest "$plist"
  plutil -replace CFBundleIdentifier -string dev.matchui.appkitbench "$plist"
  plutil -replace CFBundleExecutable -string "$name-bench" "$plist"
  xcrun swiftc -O -wmo -D MATCH_EMBEDDED_ONLY -module-name MatchAppKit -o "$exe" \
    appkit/main.swift Preparation.swift ../../macos/MatchAppKit/*.swift \
    ../../ios/MatchUI/Match{Runtime,Wire}.swift ../../ios/MatchUIKit/MU{FixedRowList,Data,Requirements,Vector}.swift
else
  sdk=$(xcrun --sdk macosx --show-sdk-path)
  xcrun swiftc -O -wmo -target arm64-apple-ios26.0-macabi -sdk "$sdk" \
    -F "$sdk/System/iOSSupport/System/Library/Frameworks" -I "$sdk/System/iOSSupport/usr/lib/swift" \
    -module-name MatchGUI -o "$exe" main.swift Preparation.swift \
    ../../ios/MatchUIKit/*.swift ../../ios/MatchUI/Match{BundleStore,IconMap,PatchStore,Runtime,Wire}.swift
fi
codesign -f -s - "$app"
ln -sf "MatchGUI.app/Contents/MacOS/$name-bench" "$dest/$name-bench"
