#!/bin/zsh
# Fotoschau für iPad und iPhone bauen.
#
#   zsh build.sh sim [UDID]                 Simulator: bauen, installieren, Testfotos, Selbsttest (Ergebnis in $OUT)
#   zsh build.sh device [--nur-bauen] GERÄT …   signiert bauen und per Kabel installieren; GERÄT = pro | mini | iphone | UDID
#
# Läuft aus einer Kopie des Repos (etwa git clone -b <Zweig> … /tmp/fs-ios). Nichts wird gelöscht: Ist die App schon auf
# dem Gerät, kommt die neue darüber (Vormerkungen und Einstellungen bleiben). Build-Nummer = Zahl der Commits.
# Simulator: Standard ist das iPad Pro 11" (M4) am MacBook Pro. Testfotos kommen nur beim ersten Mal dazu (MEDIA=1: neu).
set -euo pipefail
SRC="${0:A:h}"
TEAM=R5W5PMUZKF
B=de.beiglboeck.fotoschau.ios
MODE="${1:-}"
[ $# -gt 0 ] && shift

COMMIT=$(git -C "$SRC" rev-parse --short HEAD 2>/dev/null || echo dev)
if [ -z "${BUILD:-}" ]; then
  if [ "$(git -C "$SRC" rev-parse --is-shallow-repository 2>/dev/null)" = false ]; then
    BUILD=$(git -C "$SRC" rev-list --count HEAD)
  else
    BUILD=$(date +%y%m%d.%H%M)
  fi
fi
W=$(mktemp -d /tmp/fotoschau-ios.XXXXXX)
trap 'rm -rf "$W"' EXIT

bauen() {   # $1 = Configuration, $2 = Ziel, Rest = zusätzliche Einstellungen
  local conf="$1" dest="$2"; shift 2
  if ! (cd "$SRC" && xcodebuild -project Fotoschau.xcodeproj -scheme Fotoschau -configuration "$conf" \
        -destination "$dest" -derivedDataPath "$W/dd" "$@" \
        CURRENT_PROJECT_VERSION="$BUILD" FS_COMMIT="$COMMIT" build) > "$W/bau.log" 2>&1; then
    cp "$W/bau.log" /tmp/fotoschau-ios-bau.log
    grep -E "error:|requires a provisioning profile|No Accounts|No profiles" "$W/bau.log" | sort -u | head -40 || true
    echo "Bauen gescheitert (ganzes Protokoll: /tmp/fotoschau-ios-bau.log). Nichts installiert."
    exit 1
  fi
  cp "$W/bau.log" /tmp/fotoschau-ios-bau.log
  local warnungen=$(grep -E ": warning:" "$W/bau.log" | sort -u | grep -c . || true)
  echo "   gebaut: Build $BUILD ($COMMIT), $warnungen Warnungen"
  [ "$warnungen" = 0 ] || grep -E ": warning:" "$W/bau.log" | sort -u | sed 's|^.*/Fotoschau/||' | head -20
}

case "$MODE" in
sim)
  U="${1:-91F50B23-AB29-42E8-AB32-9C7ADC4FFF59}"
  OUT="${OUT:-/tmp/fotoschau-ios-selftest}"
  echo "1/5 Bauen für den Simulator"
  bauen Debug "id=$U" CODE_SIGNING_ALLOWED=NO
  APP="$W/dd/Build/Products/Debug-iphonesimulator/Fotoschau.app"
  echo "2/5 Simulator $U und App"
  xcrun simctl boot "$U" 2>/dev/null || true
  xcrun simctl bootstatus "$U" -b > /dev/null
  xcrun simctl install "$U" "$APP"
  xcrun simctl privacy "$U" grant photos "$B"
  echo "3/5 Testfotos"
  MARK="$HOME/Library/Caches/fotoschau-ios/media-$U"
  if [ ! -f "$MARK" ] || [ "${MEDIA:-0}" = 1 ]; then
    # Aus /tmp, nicht aus Documents: sonst fragt der Simulator nach dem Ordner und hängt.
    mkdir -p "$W/media" "${MARK:h}"
    cp "$SRC"/TestPhotos/fotoschau-test-* "$W/media/"
    xcrun simctl addmedia "$U" "$W/media/"*
    date > "$MARK"
    echo "   6 Testfotos hinzugefügt"
  else
    echo "   schon im Simulator (MEDIA=1 fügt sie neu hinzu)"
  fi
  echo "4/5 Selbsttest"
  xcrun simctl terminate "$U" "$B" 2>/dev/null || true
  DATA=$(xcrun simctl get_app_container "$U" "$B" data)
  LOG="$DATA/Documents/selftest/log.txt"
  # Reinstalling keeps the app's data: the log of an earlier run must not count.
  rm -rf "$DATA/Documents/selftest"
  xcrun simctl launch "$U" "$B" -selftest > /dev/null
  for i in {1..170}; do
    sleep 2
    [ -f "$LOG" ] || continue
    # „SHOT name“ im Protokoll: Bildschirmfoto vom Simulator (das Teilen-Menü läuft außerhalb der App).
    for name in $(sed -n 's/^SHOT //p' "$LOG"); do
      [ -f "$W/sim-$name.png" ] || xcrun simctl io "$U" screenshot "$W/sim-$name.png" > /dev/null 2>&1 || true
    done
    grep -q "^DONE" "$LOG" && break
  done
  echo "5/5 Ergebnis"
  rm -rf "$OUT"
  mkdir -p "$OUT"
  cp -R "$DATA/Documents/selftest/." "$OUT/" 2>/dev/null || true
  for f in "$W"/sim-*.png(N); do cp "$f" "$OUT/"; done
  if [ -f "$OUT/log.txt" ]; then cat "$OUT/log.txt"; else echo "Kein Protokoll (App abgestürzt?)"; fi
  echo "Bilder: $OUT"
  grep -qE "^DONE pass=[0-9]+ fail=0$" "$OUT/log.txt" 2>/dev/null
  ;;

device)
  NUR_BAUEN=0
  GERAETE=()
  for a in "$@"; do
    case "$a" in
      --nur-bauen) NUR_BAUEN=1 ;;
      *) GERAETE+=("$a") ;;
    esac
  done
  [ $NUR_BAUEN = 1 ] || [ ${#GERAETE} -gt 0 ] || { echo "Welche Geräte? pro, mini, iphone oder UDID (oder --nur-bauen)."; exit 1; }
  udid() {
    case "$1" in
      pro)    echo 00008132-001439343C45001C ;;   # iPad Pro 11" (M4)
      mini)   echo 00008020-001D70D62246002E ;;   # iPad mini 5
      iphone) echo 00008150-001645A61E08401C ;;   # iPhone Air
      *-*)    echo "$1" ;;
      *) echo "Unbekanntes Gerät „$1“ (pro, mini, iphone oder UDID). Abbruch, nichts geändert." >&2; return 1 ;;
    esac
  }
  for g in "${GERAETE[@]}"; do udid "$g" > /dev/null; done
  echo "1/4 Bauen (signiert, Release)"
  bauen Release 'generic/platform=iOS' -allowProvisioningUpdates DEVELOPMENT_TEAM=$TEAM CODE_SIGN_STYLE=Automatic
  APP="$W/dd/Build/Products/Release-iphoneos/Fotoschau.app"
  echo "2/4 Prüfen"
  [ -d "$APP" ] || { echo "Die App fehlt im Build. Abbruch, nichts installiert."; exit 1; }
  [ "$(plutil -extract CFBundleIdentifier raw "$APP/Info.plist")" = $B ] || { echo "Falsche Bundle-ID. Abbruch."; exit 1; }
  codesign --verify --deep --strict "$APP" || { echo "Signatur ungültig. Abbruch, nichts installiert."; exit 1; }
  security cms -D -i "$APP/embedded.mobileprovision" > "$W/profil.plist" 2>/dev/null
  echo "   ok: Build $(plutil -extract CFBundleVersion raw "$APP/Info.plist"), Profil „$(plutil -extract Name raw "$W/profil.plist")“"
  if [ $NUR_BAUEN = 1 ]; then
    rm -rf "/tmp/Fotoschau-iOS-$BUILD.app"
    cp -R "$APP" "/tmp/Fotoschau-iOS-$BUILD.app"
    echo "Fertig gebaut: /tmp/Fotoschau-iOS-$BUILD.app (nichts installiert)"
    exit 0
  fi
  plutil -extract ProvisionedDevices xml1 -o "$W/geraete.plist" "$W/profil.plist" 2>/dev/null || : > "$W/geraete.plist"
  FEHLER=0
  for g in "${GERAETE[@]}"; do
    U=$(udid "$g")
    echo "3/4 $g ($U)"
    if ! grep -q "$U" "$W/geraete.plist"; then
      echo "   Das Profil kennt dieses Gerät nicht (in Xcode registrieren). Übersprungen."
      FEHLER=1; continue
    fi
    ok=0
    for i in {1..36}; do
      if xcrun devicectl device info apps --device "$U" > "$W/apps.txt" 2>&1; then ok=1; break; fi
      [ $i = 1 ] && echo "   warte auf das Gerät (bis zu 3 Minuten; entsperren, am Kabel lassen, „Vertrauen“ tippen, falls gefragt)"
      sleep 5
    done
    if [ $ok = 0 ]; then
      echo "   nicht erreichbar: $(tail -2 "$W/apps.txt" | tr '\n' ' ')"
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
  done
  echo "4/4 Fertig$( [ $FEHLER = 0 ] && echo ": Fotoschau $BUILD ist drauf" || echo ', aber nicht überall (siehe oben)')"
  exit $FEHLER
  ;;

*)
  sed -n 2,9p "$0"
  exit 1
  ;;
esac
