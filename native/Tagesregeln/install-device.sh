#!/bin/zsh
# Tagesregeln bauen und auf iPads installieren. Läuft an dem Mac, an dem die iPads per Kabel hängen und Xcode mit dem
# Apple-Konto angemeldet ist (MacBook Air): Xcode legt App-IDs und Profile selbst an (Team R5W5PMUZKF). Nichts wird
# gelöscht; ist die App schon drauf, kommt die neue darüber und die Einträge bleiben.
#
# Aufruf aus einer Kopie des Repos (etwa git clone -b <Zweig> … /tmp/tr-src):
#   zsh install-device.sh [--zugang DATEI|HOST:PFAD] [--ohne-konto] [--nur-bauen] GERÄT …   GERÄT = pro | mini | alt | UDID
# --zugang: notizbuch-zugang.txt (Zeilen „URL:“ und „Schlüssel:“), auch per scp vom Pro, etwa
#   mathiasbeiglbock@mathiass-macbook-pro:Documents/ClaudeCode/Sascha/notizbuch-zugang.txt
#   Dann bekommt die App ihre Einrichtung gleich mit (Shared/Setup.local.json, nur in der Bau-Kopie, nie im Repository,
#   wird danach gelöscht): Das Widget gleicht sofort ab, auch wenn die App nie geöffnet wurde. Der Schlüssel wird nie ausgegeben.
# --ohne-konto: nur mit den Profilen, die schon am Mac liegen (etwa „iOS Team Provisioning Profile: *“ mit iPad Pro und
#   mini), ohne Apple zu fragen; ohne diese Angabe legt Xcode fehlende App-IDs und Profile im Entwicklerkonto an.
# --nur-bauen: nur bauen und prüfen, die App bleibt in /tmp/Tagesregeln-<Build>.app (ohne --zugang ohne Einrichtung).
set -euo pipefail
SRC="${0:A:h}"
TEAM=R5W5PMUZKF
B=de.beiglboeck.tagesregeln

ZUGANG=""
NUR_BAUEN=0
KONTO=(-allowProvisioningUpdates -allowProvisioningDeviceRegistration)
GERAETE=()
while [ $# -gt 0 ]; do
  case "$1" in
    --zugang) ZUGANG="$2"; shift 2 ;;
    --nur-bauen) NUR_BAUEN=1; shift ;;
    --ohne-konto) KONTO=(); shift ;;
    *) GERAETE+=("$1"); shift ;;
  esac
done
[ $NUR_BAUEN = 1 ] || [ ${#GERAETE} -gt 0 ] || { echo "Welche iPads? pro, mini, alt oder eine UDID (oder --nur-bauen)."; exit 1; }

udid() {
  case "$1" in
    pro)  echo 00008132-001439343C45001C ;;   # iPad Pro 11" (M4)
    mini) echo 00008020-001D70D62246002E ;;   # iPad mini 5
    alt)  echo 00008027-000128D026E1402E ;;   # iPad Pro 12,9" (4. Gen.)
    *-*)  echo "$1" ;;
    *) echo "Unbekanntes Gerät „$1“ (pro, mini, alt oder UDID). Abbruch, nichts geändert." >&2; return 1 ;;
  esac
}
for g in "${GERAETE[@]}"; do udid "$g" >/dev/null; done

W=$(mktemp -d /tmp/tagesregeln-bau.XXXXXX)
trap 'rm -rf "$W"' EXIT

echo "1/5 Werkzeug prüfen und Code kopieren"
xcrun devicectl --version >/dev/null 2>&1 || { echo "Xcode fehlt (xcrun devicectl). Abbruch, nichts geändert."; exit 1; }
# Build-Nummer: Zahl der Commits (wie bei den anderen Apps), ohne volle git-Geschichte Datum und Uhrzeit; BUILD=… geht vor
COMMIT=$(git -C "$SRC" rev-parse --short HEAD 2>/dev/null || echo "ohne git")
if [ -z "${BUILD:-}" ]; then
  if [ "$(git -C "$SRC" rev-parse --is-shallow-repository 2>/dev/null)" = false ]; then
    BUILD=$(git -C "$SRC" rev-list --count HEAD)
  else
    BUILD=$(date +%y%m%d.%H%M)
  fi
fi
echo "   Build $BUILD ($COMMIT)"
mkdir -p "$W/src"
rsync -a --exclude build --exclude 'Shared/Setup.local.json' --exclude xcuserdata "$SRC/" "$W/src/"

if [ -n "$ZUGANG" ]; then
  if [ -f "$ZUGANG" ]; then
    cp "$ZUGANG" "$W/zugang.txt"
  else
    scp -q -o BatchMode=yes -o ConnectTimeout=15 "$ZUGANG" "$W/zugang.txt" ||
      { echo "Zugang „$ZUGANG“ nicht lesbar. Abbruch, nichts geändert."; exit 1; }
  fi
  chmod 600 "$W/zugang.txt"
  # Werte nie ausgeben: nur prüfen und in die Bau-Kopie schreiben
  python3 - "$W/zugang.txt" "$W/src/Shared/Setup.local.json" <<'PY'
import json, re, sys
werte = {}
for line in open(sys.argv[1], encoding="utf-8"):
    m = re.match(r"^\s*(URL|Schlüssel)\s*:\s*(\S+)\s*$", line)
    if m:
        werte[m.group(1)] = m.group(2)
url, key = werte.get("URL", ""), werte.get("Schlüssel", "")
if not url.startswith("https://") or len(key) < 16:
    sys.exit("Im Zugang fehlen „URL:“ (https) oder „Schlüssel:“. Abbruch, nichts geändert.")
json.dump({"url": url.rstrip("/"), "key": key}, open(sys.argv[2], "w"))
print("   Einrichtung kommt mit (" + url.split("/")[2] + ")")
PY
  rm -f "$W/zugang.txt"
fi

echo "2/5 Bauen (signiert, Release; Protokoll bei Fehlern in /tmp/tagesregeln-bau.log)"
if ! (cd "$W/src" && xcodebuild -project Tagesregeln.xcodeproj -scheme Tagesregeln -configuration Release \
      -destination 'generic/platform=iOS' -derivedDataPath "$W/dd" \
      "${KONTO[@]}" \
      DEVELOPMENT_TEAM=$TEAM CODE_SIGN_STYLE=Automatic CURRENT_PROJECT_VERSION="$BUILD" build) > "$W/bau.log" 2>&1; then
  cp "$W/bau.log" /tmp/tagesregeln-bau.log
  grep -E "error:|requires a provisioning profile|No Accounts|No profiles" "$W/bau.log" | sort -u | head -30
  echo "Bauen gescheitert. Abbruch, nichts installiert."
  exit 1
fi
APP="$W/dd/Build/Products/Release-iphoneos/Tagesregeln.app"
EXT="$APP/PlugIns/TagesregelnWidget.appex"

echo "3/5 Prüfen"
[ -d "$APP" ] && [ -d "$EXT" ] || { echo "App oder Widget fehlt im Build. Abbruch, nichts installiert."; exit 1; }
[ "$(plutil -extract CFBundleIdentifier raw "$APP/Info.plist")" = $B ] || { echo "Falsche Bundle-ID der App. Abbruch."; exit 1; }
[ "$(plutil -extract CFBundleIdentifier raw "$EXT/Info.plist")" = $B.widget ] || { echo "Falsche Bundle-ID des Widgets. Abbruch."; exit 1; }
codesign --verify --deep --strict "$APP" || { echo "Signatur ungültig. Abbruch, nichts installiert."; exit 1; }
for x in "$APP" "$EXT"; do
  codesign -d --entitlements - --xml "$x" > "$W/ent.plist" 2>/dev/null
  G=$(plutil -extract keychain-access-groups.0 raw "$W/ent.plist" 2>/dev/null || echo fehlt)
  [ "$G" = "$TEAM.$B" ] || { echo "Schlüsselbund-Gruppe von ${x:t} ist „$G“ statt $TEAM.$B. Abbruch."; exit 1; }
done
if [ -n "$ZUGANG" ]; then
  [ -f "$APP/Setup.local.json" ] && [ -f "$EXT/Setup.local.json" ] ||
    { echo "Die Einrichtung fehlt in App oder Widget. Abbruch, nichts installiert."; exit 1; }
fi
security cms -D -i "$APP/embedded.mobileprovision" > "$W/profil.plist" 2>/dev/null
echo "   ok: Build $(plutil -extract CFBundleVersion raw "$APP/Info.plist"), Profil „$(plutil -extract Name raw "$W/profil.plist")“"

if [ $NUR_BAUEN = 1 ]; then
  if [ -n "$ZUGANG" ]; then
    echo "Fertig gebaut und geprüft, nichts installiert (die App enthält den Schlüssel und wird nicht aufbewahrt)."
  else
    rm -rf "/tmp/Tagesregeln-$BUILD.app"
    cp -R "$APP" "/tmp/Tagesregeln-$BUILD.app"
    echo "Fertig gebaut: /tmp/Tagesregeln-$BUILD.app (nichts installiert)"
  fi
  exit 0
fi
plutil -extract ProvisionedDevices xml1 -o "$W/geraete.plist" "$W/profil.plist" 2>/dev/null || : > "$W/geraete.plist"

FEHLER=0
for g in "${GERAETE[@]}"; do
  U=$(udid "$g")
  echo "4/5 $g ($U)"
  if ! grep -q "$U" "$W/geraete.plist"; then
    echo "   Das Profil kennt dieses iPad nicht (in Xcode registrieren). Übersprungen."
    FEHLER=1; continue
  fi
  ok=0
  for i in {1..48}; do
    if xcrun devicectl device info apps --device "$U" > "$W/apps.txt" 2>&1; then ok=1; break; fi
    [ $i = 1 ] && echo "   warte auf das iPad (bis zu 4 Minuten, am iPad „Vertrauen“ tippen, falls gefragt)"
    sleep 5
  done
  if [ $ok = 0 ]; then
    echo "   iPad nicht erreichbar: $(tail -2 "$W/apps.txt" | tr '\n' ' ')"
    FEHLER=1; continue
  fi
  if grep -q "$B" "$W/apps.txt"; then echo "   vorher: $(grep "$B" "$W/apps.txt" | head -1 | tr -s ' ')"; else echo "   vorher: nicht installiert"; fi
  if ! xcrun devicectl device install app --device "$U" "$APP" > "$W/install.txt" 2>&1; then
    tail -5 "$W/install.txt"
    echo "   Installieren gescheitert."
    FEHLER=1; continue
  fi
  xcrun devicectl device info apps --device "$U" > "$W/apps2.txt" 2>&1 || true
  echo "   jetzt: $(grep "$B" "$W/apps2.txt" | head -1 | tr -s ' ')"
  # Einmal starten: Dann kennt das iPad das Widget sicher und der erste Abgleich läuft (gesperrt geht das nicht, macht nichts)
  if xcrun devicectl device process launch --device "$U" $B > "$W/start.txt" 2>&1; then
    echo "   gestartet"
  else
    echo "   Start ging nicht ($(grep -oE 'Locked|locked|trust[a-z ]*' "$W/start.txt" | head -1 || echo 'siehe unten')): App einmal am iPad öffnen"
    grep -iE "error|fehl" "$W/start.txt" | head -2 || true
  fi
done

echo "5/5 Fertig$( [ $FEHLER = 0 ] && echo ': alle iPads haben Tagesregeln '"$BUILD" || echo ', aber nicht überall (siehe oben)')"
exit $FEHLER
