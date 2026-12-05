#!/bin/zsh
# Baut die Lernwörter-App fürs iPad (Release, signiert mit Mathias' Entwicklerkonto) und installiert sie auf Wunsch.
#
#   native/Lernwoerter/bauen.sh                          nur bauen: build/Release-iphoneos/Lernwoerter.app und
#                                                        build/Lernwoerter-<Nummer>.zip (zum Weitergeben an den Air)
#   native/Lernwoerter/bauen.sh <UDID>                   bauen und auf das iPad mit dieser UDID installieren
#   native/Lernwoerter/bauen.sh <UDID> einrichten        dazu einmal einrichten: startet die App mit dem
#                                                        Einrichtungslink (Server und Schlüssel aus der config.json
#                                                        des Helfers am Mac). Der Schlüssel wird nie ausgegeben
#
# Installieren geht über die alte App drüber, ihre Daten bleiben. Die Nummer ist die Zahl der Commits, die die App
# geändert haben; sie steht mit Commit und Zeit in der App unter dem Zahnrad.
set -euo pipefail
cd "$(dirname "$0")"
UDID="${1:-}"
EINRICHTEN="${2:-}"
TEAM=R5W5PMUZKF
BUNDLE=de.beiglboeck.lernwoerter
HELFER_CONFIG="${BETTERNOTES_HELFER_HOME:-$HOME/Library/Application Support/BetterNotes-Helfer}/config.json"

if git rev-parse --git-dir >/dev/null 2>&1; then
  if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
    echo "Achtung: flacher Klon, die Versionsnummer wäre zu klein. Erst git fetch --unshallow" >&2
    exit 1
  fi
  NUMBER=$(git rev-list --count HEAD -- .)
  COMMIT=$(git rev-parse --short=7 HEAD)
  DATE=$(git log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' -- .)
  if [ -n "$(git status --porcelain -- . 2>/dev/null)" ]; then
    COMMIT="$COMMIT+"
    DATE=$(date '+%d.%m.%Y %H:%M')
  fi
else
  NUMBER="${LW_NUMBER:-0}"
  COMMIT="${LW_COMMIT:-ohne-git}"
  DATE="${LW_DATE:-$(date '+%d.%m.%Y %H:%M')}"
fi

echo "1/3 Bauen: Lernwörter $NUMBER ($COMMIT, $DATE)"
rm -rf build
mkdir -p build
xcodebuild -project Lernwoerter.xcodeproj -scheme Lernwoerter -configuration Release \
  -destination 'generic/platform=iOS' -allowProvisioningUpdates \
  DEVELOPMENT_TEAM=$TEAM CODE_SIGN_STYLE=Automatic PRODUCT_BUNDLE_IDENTIFIER=$BUNDLE \
  MARKETING_VERSION="$NUMBER" CURRENT_PROJECT_VERSION="$NUMBER" LW_COMMIT="$COMMIT" LW_DATE="$DATE" \
  SYMROOT="$PWD/build" build > build/build.log 2>&1 \
  || { tail -40 build/build.log; echo "Bauen ging nicht (ganzes Protokoll: $PWD/build/build.log)"; exit 1; }
APP="$PWD/build/Release-iphoneos/Lernwoerter.app"
codesign --verify --deep --strict "$APP"
[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist")" = "$BUNDLE" ] || { echo "Falsche Bundle-ID"; exit 1; }
(cd build/Release-iphoneos && ditto -c -k --keepParent Lernwoerter.app "../Lernwoerter-$NUMBER.zip")
echo "   fertig: $APP"
echo "   zum Weitergeben: $PWD/build/Lernwoerter-$NUMBER.zip"

if [ -z "$UDID" ]; then exit 0; fi

echo "2/3 Auf das iPad $UDID installieren (bis zu 4 Minuten warten, bis es da ist)"
for i in {1..48}; do
  if xcrun devicectl device info apps --device "$UDID" >/dev/null 2>&1; then break; fi
  sleep 5
done
xcrun devicectl device install app --device "$UDID" "$APP"

if [ "$EINRICHTEN" != "einrichten" ]; then
  echo "3/3 Einrichten übersprungen (die App behält Server und Schlüssel von früher)"
  exit 0
fi
echo "3/3 Einrichten mit Server und Schlüssel des Helfers"
[ -r "$HELFER_CONFIG" ] || { echo "Keine config.json des Helfers gefunden ($HELFER_CONFIG). In der App unter dem Zahnrad eintragen."; exit 1; }
URL=$(plutil -extract url raw -o - "$HELFER_CONFIG")
KEY=$(plutil -extract key raw -o - "$HELFER_CONFIG")
enc() { osascript -l JavaScript -e 'function run(a) { return encodeURIComponent(a[0]) }' "$1"; }
LINK="lernwoerter://setup?url=$(enc "$URL")&key=$(enc "$KEY")"
# Nichts davon ausgeben: Der Link enthält den Schlüssel
xcrun devicectl device process launch --device "$UDID" --payload-url "$LINK" $BUNDLE >/dev/null 2>&1 \
  || { echo "Starten mit dem Link ging nicht. In der App unter dem Zahnrad eintragen."; exit 1; }
unset KEY LINK
# Nachsehen, ob die App die Adresse gespeichert hat (nur die Adresse, nie den Schlüssel)
sleep 4
T=$(mktemp -d)
if xcrun devicectl device copy from --device "$UDID" --domain-type appDataContainer --domain-identifier $BUNDLE \
     --source Library/Preferences --destination "$T/prefs" >/dev/null 2>&1 \
   && GESPEICHERT=$(plutil -extract serverAdresse raw -o - "$T/prefs/$BUNDLE.plist" 2>/dev/null) \
   && [ "$GESPEICHERT" = "$URL" ]; then
  echo "   eingerichtet: $URL"
else
  echo "   Ob es geklappt hat, ist nicht zu sehen. In der App: Zahnrad oben links, „Speichern und prüfen“."
fi
rm -rf "$T"
