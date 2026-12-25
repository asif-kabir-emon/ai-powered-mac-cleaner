#!/bin/bash
# Builds "build/Mac Cleaner.app", and "build/Mac-Cleaner.zip" to share it.
#   BUNDLE_NODE=/path/to/node  put a standalone Node.js inside, so users need not install it (not Homebrew's, which needs other files)
#   SIGN_IDENTITY="..."        sign with a Developer ID; without it the app is signed for local use only
set -euo pipefail
cd "$(dirname "$0")/.."
command -v swiftc >/dev/null || { echo "Install Apple's command line tools first: xcode-select --install"; exit 1; }

version=$(node -p 'require("./package.json").version')
app="build/Mac Cleaner.app"
zip="build/Mac-Cleaner.zip"
rm -rf "$app" "$zip"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/helper"
res="$app/Contents/Resources"

cp -R src public package.json package-lock.json LICENSE "$res/helper/"
(cd "$res/helper" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent)
find "$res/helper/node_modules" -type f \( -name '*.map' -o -name '*.ts' -o -name '*.mts' -o -name '*.cts' \) -delete
cp macos/AppIcon.icns "$res/"

if [ -n "${BUNDLE_NODE:-}" ]; then
  if otool -L "$BUNDLE_NODE" | grep -qE '@rpath/libnode|/opt/homebrew|/usr/local'; then echo "That Node.js needs other files on this Mac. Use the one from nodejs.org."; exit 1; fi
  cp "$BUNDLE_NODE" "$res/node"
  license="$(dirname "$BUNDLE_NODE")/../LICENSE"
  if [ -f "$license" ]; then cp "$license" "$res/node-LICENSE.txt"; fi
fi

cat > "$app/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>local.mac-cleaner.app</string>
  <key>CFBundleName</key><string>Mac Cleaner</string>
  <key>CFBundleExecutable</key><string>Mac Cleaner</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.utilities</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSHumanReadableCopyright</key><string>MIT licence</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
P

swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos15.0" macos/main.swift -o "$app/Contents/MacOS/Mac Cleaner"

if [ -n "${SIGN_IDENTITY:-}" ]; then
  if [ -f "$res/node" ]; then codesign --force --options runtime --timestamp --entitlements macos/node.entitlements -s "$SIGN_IDENTITY" "$res/node"; fi
  codesign --force --options runtime --timestamp -s "$SIGN_IDENTITY" "$app"
else
  if [ -f "$res/node" ]; then codesign --force --entitlements macos/node.entitlements -s - "$res/node"; fi
  codesign --force -s - "$app"
fi
codesign --verify --strict "$app"
ditto -c -k --norsrc --keepParent "$app" "$zip"
echo "Built $zip ($(du -h "$zip" | cut -f1 | tr -d ' '))"
echo "Built $app ($(du -sh "$app" | cut -f1 | tr -d ' '))"
