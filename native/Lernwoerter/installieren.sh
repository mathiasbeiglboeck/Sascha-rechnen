#!/bin/zsh
# Spielt die fertige Lernwörter-App auf Saschas iPads und richtet sie ein. Am MacBook Pro im Terminal:
#
#   zsh installieren.sh             beide iPads (iPad Pro und iPad mini)
#   zsh installieren.sh <UDID> …    nur diese
#
# Kein Kabel nötig, wenn die iPads wach und im selben WLAN wie der Mac sind (sonst per Kabel anstecken). Die App kommt
# aus der neuesten Lernwoerter-<Nummer>.zip neben diesem Skript, sonst aus build/ von bauen.sh. Eingerichtet wird mit
# Server und Schlüssel des Helfers am Mac (seine config.json); der Schlüssel wird nie angezeigt. Installieren geht über
# eine ältere Lernwörter-App drüber (ihre Daten bleiben), andere Apps bleiben unberührt.
set -uo pipefail
cd "$(dirname "$0")"
BUNDLE=de.beiglboeck.lernwoerter
HELFER_CONFIG="${BETTERNOTES_HELFER_HOME:-$HOME/Library/Application Support/BetterNotes-Helfer}/config.json"
typeset -A NAMEN
NAMEN=(00008132-001439343C45001C "iPad Pro" 00008020-001D70D62246002E "iPad mini")
GERAETE=("$@")
[ ${#GERAETE[@]} -eq 0 ] && GERAETE=(00008132-001439343C45001C 00008020-001D70D62246002E)

W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT

# Die App
ZIP=$(ls -t Lernwoerter-*.zip 2>/dev/null | head -1)
if [ -n "$ZIP" ]; then
  ditto -x -k "$ZIP" "$W/app" && APP="$W/app/Lernwoerter.app"
elif [ -d build/Release-iphoneos/Lernwoerter.app ]; then
  APP="$PWD/build/Release-iphoneos/Lernwoerter.app"
else
  echo "Keine fertige App gefunden (Lernwoerter-*.zip oder build/). Erst bauen.sh laufen lassen."
  exit 1
fi
codesign --verify --deep --strict "$APP" 2>/dev/null || { echo "Die App ist nicht richtig signiert."; exit 1; }
VERSION=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Info.plist")
echo "Lernwörter $VERSION"

# Server und Schlüssel für den Einrichtungslink (nur in Variablen, nie ausgegeben)
[ -r "$HELFER_CONFIG" ] || { echo "Keine config.json des Helfers gefunden ($HELFER_CONFIG)."; exit 1; }
URL=$(plutil -extract url raw -o - "$HELFER_CONFIG")
KEY=$(plutil -extract key raw -o - "$HELFER_CONFIG")
enc() { osascript -l JavaScript -e 'function run(a) { return encodeURIComponent(a[0]) }' "$1"; }
LINK="lernwoerter://setup?url=$(enc "$URL")&key=$(enc "$KEY")"
unset KEY

erreichbar() { xcrun devicectl device info apps --device "$1" > "$W/apps.txt" 2>&1; }
# Hat die App auf dem iPad schon diesen Server gespeichert? (nur die Adresse wird verglichen)
eingerichtet() {
  rm -rf "$W/prefs"
  xcrun devicectl device copy from --device "$1" --domain-type appDataContainer --domain-identifier $BUNDLE \
    --source Library/Preferences --destination "$W/prefs" >/dev/null 2>&1 || return 1
  [ "$(plutil -extract serverAdresse raw -o - "$W/prefs/$BUNDLE.plist" 2>/dev/null)" = "$URL" ]
}

FEHLER=0
for U in "${GERAETE[@]}"; do
  N="${NAMEN[$U]:-$U}"
  echo
  echo "== $N"
  da=0
  for i in {1..60}; do
    if erreichbar "$U"; then da=1; break; fi
    [ $i -eq 1 ] && echo "   nicht erreichbar: bitte einschalten, entsperren und ins selbe WLAN wie der Mac (oder per Kabel). Ich warte bis zu 10 Minuten …"
    sleep 10
  done
  if [ $da -eq 0 ]; then echo "   übersprungen (nicht erreichbar)"; FEHLER=1; continue; fi

  if ! xcrun devicectl device install app --device "$U" "$APP" > "$W/install.txt" 2>&1; then
    echo "   Installieren ging nicht:"; tail -5 "$W/install.txt" | sed 's/^/     /'; FEHLER=1; continue
  fi
  echo "   installiert"

  if eingerichtet "$U"; then echo "   war schon eingerichtet, fertig"; continue; fi
  ok=0
  for i in {1..30}; do
    # Ausgabe verwerfen: Sie könnte den Link mit dem Schlüssel enthalten
    if xcrun devicectl device process launch --device "$U" --payload-url "$LINK" $BUNDLE >/dev/null 2>&1; then
      for j in {1..12}; do
        sleep 5
        if eingerichtet "$U"; then ok=1; break; fi
        [ $j -eq 2 ] && echo "   Falls am $N „In „Lernwörter“ öffnen?“ steht: auf „Öffnen“ tippen."
      done
      break
    fi
    [ $i -eq 1 ] && echo "   Bitte das $N entsperren, dann richte ich die App ein (bis zu 5 Minuten) …"
    sleep 10
  done
  if [ $ok -eq 1 ]; then
    echo "   eingerichtet, fertig"
  else
    echo "   Einrichten hat nicht geklappt. In der App: Zahnrad oben links, Adresse und Schlüssel eintragen, „Speichern und prüfen“."
    FEHLER=1
  fi
done
unset LINK URL
echo
[ $FEHLER -eq 0 ] && echo "Alles fertig." || echo "Nicht alles hat geklappt (siehe oben). Das Skript kann einfach noch einmal laufen."
exit $FEHLER
