#!/bin/zsh
# Prüfen am Mac, ohne Simulator und ohne iPad:
#   1. Logik-Tests (Tests/main.swift: Tage, Zusammenführen, Statistik, TAGESREGELN.md)
#   2. Vorschau-Bilder des Widgets (Tools/render, dieselben SwiftUI-Ansichten wie im Widget)
#   3. App und Widget für den Simulator übersetzen, unsigniert (startet keinen Simulator; mit --ohne-xcode überspringen)
# Aufruf: zsh Tools/check.sh [--ohne-xcode] [Ordner für die Bilder, Standard /tmp/tagesregeln-vorschau]
set -euo pipefail
cd "${0:A:h}/.."

XCODE=1
OUT=/tmp/tagesregeln-vorschau
for a in "$@"; do
  case "$a" in
    --ohne-xcode) XCODE=0 ;;
    *) OUT="$a" ;;
  esac
done
W=$(mktemp -d /tmp/tagesregeln-check.XXXXXX)
trap 'rm -rf "$W"' EXIT
TARGET="$(uname -m)-apple-macos14.0"

echo "1/3 Logik-Tests"
xcrun swiftc -O Shared/Model.swift Shared/Stats.swift Tests/main.swift -o "$W/tests"
"$W/tests"

echo "2/3 Vorschau-Bilder nach $OUT"
xcrun swiftc -parse-as-library -target "$TARGET" Shared/*.swift Widget/Entry.swift Widget/Intents.swift \
  Widget/WidgetViews.swift Tools/render/Render.swift -o "$W/render"
"$W/render" "$OUT"

if [ "$XCODE" = 1 ]; then
  echo "3/3 App und Widget übersetzen (Simulator, unsigniert)"
  if xcodebuild -project Tagesregeln.xcodeproj -scheme Tagesregeln -configuration Debug -sdk iphonesimulator \
      -destination 'generic/platform=iOS Simulator' -derivedDataPath "$W/dd" CODE_SIGNING_ALLOWED=NO build \
      > "$W/xcode.log" 2>&1; then
    echo "   ok ($(grep -c 'warning:' "$W/xcode.log" || true) Warnungen)"
    grep 'warning:' "$W/xcode.log" | grep -v '^ld: warning' | sort -u | head -20 || true
  else
    cp "$W/xcode.log" /tmp/tagesregeln-xcode.log
    grep -E 'error:' "$W/xcode.log" | sort -u | head -40
    echo "Übersetzen gescheitert, ganzes Protokoll: /tmp/tagesregeln-xcode.log"
    exit 1
  fi
else
  echo "3/3 übersprungen (--ohne-xcode)"
fi
echo "Alles in Ordnung."
