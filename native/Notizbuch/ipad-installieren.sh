#!/bin/zsh
# BetterNotes __NUMMER__ aufs iPad Pro, am MacBook Air (iPad per Kabel am Air). Holt nichts aus dem Netz außer vom Pro
# (Tailscale). Vorlage im Repo (native/Notizbuch/ipad-installieren.sh); ins Paket kommt eine Kopie, in der __NUMMER__
# durch die Versionsnummer ersetzt ist (sed). Aufruf am Air, eine Zeile:
#   P=mathiasbeiglbock@mathiass-macbook-pro:Documents/ClaudeCode/Sascha/notizbuch-patches/__PAKET__; scp $P/Notizbuch-__NUMMER__.zip $P/ipad-installieren.sh /tmp/ && zsh /tmp/ipad-installieren.sh
#
# Sichert vorher die Daten der App (Documents und Library/Application Support müssen klappen, sonst wird nichts
# installiert), installiert über die alte App (nichts wird gelöscht) und prüft vorher, dass die neue App genau die
# installierte Bundle-ID trägt (sonst käme eine zweite, leere App).
set -e
NUMMER=__NUMMER__
UDID=00008132-001439343C45001C
B=de.beiglboeck.notizbuch.R5W5PMUZKF
ZIP=/tmp/Notizbuch-$NUMMER.zip
W=$(mktemp -d)
SICHERUNG=~/Desktop/notizbuch-sicherung-ipadpro-$(date +%Y-%m-%d-%H%M)

echo "1/5 Werkzeug und Paket prüfen"
xcrun devicectl --version >/dev/null 2>&1 || { echo "Am Air fehlt Xcode (xcrun devicectl). Abbruch, nichts geändert."; exit 1; }
[ -f "$ZIP" ] || { echo "$ZIP fehlt (erst scp, siehe Kopf dieses Skripts). Abbruch, nichts geändert."; exit 1; }
ditto -x -k "$ZIP" $W/app
APP=$(find $W/app -maxdepth 2 -name "Notizbuch.app" | head -1)
[ -n "$APP" ] || { echo "Im Paket ist keine Notizbuch.app. Abbruch, nichts geändert."; exit 1; }
ID=$(plutil -extract CFBundleIdentifier raw "$APP/Info.plist")
VER=$(plutil -extract CFBundleShortVersionString raw "$APP/Info.plist")
[ "$ID" = "$B" ] || { echo "Die App im Paket heißt $ID statt $B. Abbruch, nichts geändert."; exit 1; }
[ "$VER" = "$NUMMER" ] || { echo "Die App im Paket ist $VER statt $NUMMER. Abbruch, nichts geändert."; exit 1; }

echo "2/5 iPad suchen (bis zu 4 Minuten, beim ersten Mal am iPad „Vertrauen“ tippen)"
for i in {1..48}; do
  if xcrun devicectl device info apps --device $UDID > $W/apps.txt 2>&1; then break; fi
  sleep 5
done
grep -q "$B" $W/apps.txt || { echo "Das iPad oder die App $B ist nicht zu finden. Abbruch, nichts geändert."; tail -5 $W/apps.txt; exit 1; }
echo "   vorher: $(grep "$B" $W/apps.txt | head -1 | tr -s ' ')"

echo "3/5 Notizbuch-Daten vom iPad sichern nach $SICHERUNG"
mkdir -p "$SICHERUNG/Library"
for d in Documents "Library/Application Support"; do
  xcrun devicectl device copy from --device $UDID --domain-type appDataContainer --domain-identifier $B \
    --source "$d" --destination "$SICHERUNG/$d" >/dev/null ||
    { echo "Sichern von $d hat nicht geklappt. Abbruch, nichts installiert."; exit 1; }
done
# Einstellungen und Zwischenspeicher nur, wenn es geht (Library/Caches und SplashBoard sind oft gesperrt: nie)
for d in Library/Preferences Library/HTTPStorages "Library/Saved Application State"; do
  xcrun devicectl device copy from --device $UDID --domain-type appDataContainer --domain-identifier $B \
    --source "$d" --destination "$SICHERUNG/$d" >/dev/null 2>&1 || echo "   (Hinweis: $d nicht gesichert, macht nichts)"
done
N=$(find "$SICHERUNG" -type f | wc -l | tr -d ' ')
[ "$N" -gt 10 ] || { echo "Sicherung hat nur $N Dateien, das ist verdächtig. Abbruch, nichts installiert."; exit 1; }
echo "   gesichert: $N Dateien"

echo "4/5 App $NUMMER installieren (über die alte, nichts wird gelöscht)"
xcrun devicectl device install app --device $UDID "$APP"

echo "5/5 Nachsehen"
xcrun devicectl device info apps --device $UDID > $W/apps2.txt 2>&1 || true
echo "   jetzt: $(grep "$B" $W/apps2.txt | head -1 | tr -s ' ')"
echo "Fertig: BetterNotes $NUMMER ist auf dem iPad. Die Sicherung bleibt auf dem Schreibtisch."
rm -rf $W
