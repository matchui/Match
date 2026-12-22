#!/bin/sh
# Builds MatchGlassGallery.app. The vtool step records the real SDK version:
# without it AppKit runs the app in compatibility mode and draws no glass.
set -e
cd "$(dirname "$0")/.."
swift build -c release --product MatchGlassGallery
app=Gallery/MatchGlassGallery.app
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp .build/release/MatchGlassGallery "$app/Contents/MacOS/"
cat > "$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>MatchGlassGallery</string>
<key>CFBundleIdentifier</key><string>dev.matchui.glass-gallery</string>
<key>CFBundleName</key><string>Match Glass Gallery</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSPrincipalClass</key><string>NSApplication</string>
</dict></plist>
EOF
sdk=$(xcrun --sdk macosx --show-sdk-version)
vtool -set-build-version macos 14.0 "$sdk" -replace -output "$app/Contents/MacOS/MatchGlassGallery" "$app/Contents/MacOS/MatchGlassGallery"
codesign -f -s - "$app" >/dev/null
echo "built $app (sdk $sdk)"
