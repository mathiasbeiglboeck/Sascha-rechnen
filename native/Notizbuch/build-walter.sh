#!/bin/bash
# Walters App (Wunsch 6.12.): dieselbe App, gebaut mit BN_EDITION=walter (Edition.swift: kürzeres Lasso-Menü, keine
# Ausgänge an Claude/ChatGPT, keine Lernwörter, kein Zeigestift; Live-Teilen ja; jeder neue Ordner ist ein Projekt am
# Mac), eigener Bundle-ID und dem Namen „Notizbuch“ auf dem Home-Bildschirm. Konto und Server stellt der
# Einrichtungslink ein (notizbuch-walter://setup?url=…&key=…, siehe walter-einrichten.md). Eigenes Link-Schema
# (BN_URL_SCHEME, seit 6.12.): Auf einem Gerät mit beiden Apps landet Walters Link so nie in Mathias' App. Eigenes Icon
# (seit 15.12.): AppIconWalter, Tafelgrün mit Kreidestrich (walter-icon.py), damit man die beiden Apps nicht verwechselt.
#
#   ./build-walter.sh simulator [UDID]  baut für den Simulator und installiert dort (nur der angegebene Simulator)
#   ./build-walter.sh archive           Archiv für TestFlight unter build-walter/, lädt NICHTS hoch
#   ./build-walter.sh upload            lädt das Archiv zu App Store Connect hoch (nur nach Mathias' OK)
#
# Für TestFlight braucht es einmal in App Store Connect eine App mit der Bundle-ID unten (Mathias' Konto,
# Team R5W5PMUZKF); Xcode muss am Mac mit diesem Konto angemeldet sein.
set -euo pipefail
cd "$(dirname "$0")"

BUNDLE_ID="${WALTER_BUNDLE_ID:-de.beiglboeck.notizbuch.walter}"
TEAM="${WALTER_TEAM:-R5W5PMUZKF}"
OUT="$PWD/build-walter"
# Versionsnummer: BN_NUMBER, sonst die Zahl der Commits. Ohne beides (Ordner ohne git) nur für den Simulator 1: TestFlight
# braucht für jeden Upload eine höhere Nummer als zuvor
NUMBER="${BN_NUMBER:-$(git rev-list --count HEAD 2>/dev/null || true)}"
if [ -z "$NUMBER" ]; then
  if [ "${1:-}" = archive ]; then
    echo "Kein git in diesem Ordner: Nummer angeben, etwa BN_NUMBER=260 ./build-walter.sh archive (höher als die letzte in TestFlight)" >&2
    exit 1
  fi
  NUMBER=1
fi
# Version: bleibt 1.294 (der erste TestFlight-Build, 6.12.), nur die Build-Nummer steigt. Apple prüft den ersten Build
# einer Version für externe Tester ganz, spätere derselben Version meist nicht mehr. Eine neue Version (WALTER_VERSION=…)
# nur für einen großen Schritt
VERSION="${WALTER_VERSION:-1.294}"
COMMON=(BN_EDITION=walter BN_URL_SCHEME=notizbuch-walter PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID"
        INFOPLIST_KEY_CFBundleDisplayName=Notizbuch INFOPLIST_KEY_ITSAppUsesNonExemptEncryption=NO
        ASSETCATALOG_COMPILER_APPICON_NAME=AppIconWalter
        MARKETING_VERSION="$VERSION" CURRENT_PROJECT_VERSION="$NUMBER")

case "${1:-}" in
  simulator)
    SIM="${2:?Simulator-UDID angeben (nie booted)}"
    xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug \
      -destination "id=$SIM" -derivedDataPath "$OUT/sim" "${COMMON[@]}" build
    APP=$(find "$OUT/sim/Build/Products" -maxdepth 2 -name 'Notizbuch.app' -path '*iphonesimulator*' | head -1)
    xcrun simctl install "$SIM" "$APP"
    echo "Installiert im Simulator $SIM: $BUNDLE_ID (Version $VERSION, Build $NUMBER)"
    ;;
  archive)
    rm -rf "$OUT/Notizbuch-Walter.xcarchive"
    xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release \
      -destination 'generic/platform=iOS' -archivePath "$OUT/Notizbuch-Walter.xcarchive" \
      -allowProvisioningUpdates DEVELOPMENT_TEAM="$TEAM" CODE_SIGN_STYLE=Automatic "${COMMON[@]}" archive
    echo "Archiv: $OUT/Notizbuch-Walter.xcarchive (Version $VERSION, Build $NUMBER). Hochladen erst nach OK: ./build-walter.sh upload"
    ;;
  upload)
    test -d "$OUT/Notizbuch-Walter.xcarchive" || { echo "Erst ./build-walter.sh archive" >&2; exit 1; }
    cat > "$OUT/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key><string>app-store-connect</string>
	<key>destination</key><string>upload</string>
	<key>teamID</key><string>$TEAM</string>
	<key>signingStyle</key><string>automatic</string>
	<key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST
    xcodebuild -exportArchive -archivePath "$OUT/Notizbuch-Walter.xcarchive" -exportPath "$OUT/export" \
      -exportOptionsPlist "$OUT/ExportOptions.plist" -allowProvisioningUpdates
    echo "Hochgeladen. In App Store Connect › TestFlight erscheint der Build nach der Verarbeitung (meist 10–30 min)."
    ;;
  *)
    sed -n '2,14p' "$0"
    exit 2
    ;;
esac
