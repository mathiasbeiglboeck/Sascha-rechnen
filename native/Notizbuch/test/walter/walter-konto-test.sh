#!/bin/bash
# Prüft walter-konto.sh ohne Server und ohne echten Schlüssel: ein falsches curl antwortet wie der Server, die
# Helfer-Konfiguration liegt in einem temporären HOME. Die echte Konfiguration, der echte Server und Walters Konto
# werden nicht berührt.
#
# Am Mac mit /bin/bash 3.2 und UTF-8 laufen lassen: dort brach am 6.12. „$ID“ (bash 3.2 las das erste Byte von “ als
# Teil des Variablennamens: „ID?: unbound variable“). Unter Linux geht es auch (mit einem kleinen plutil-Ersatz).
#
#   /bin/bash native/Notizbuch/test/walter/walter-konto-test.sh [Pfad/zu/walter-konto.sh]
set -uo pipefail
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
SKRIPT="${1:-$HERE/walter-konto.sh}"
BASH_BIN="${BASH_BIN:-/bin/bash}"
LOC=en_US.UTF-8
# grep ohne -q: mit pipefail endete die Pipe sonst mit 141 (locale -a bekam SIGPIPE), am Mac fiel der Test auf C.UTF-8 zurück
locale -a 2>/dev/null | grep -ix 'en_US.UTF-8' >/dev/null || LOC=C.UTF-8
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
CFGDIR="$T/home/Library/Application Support/BetterNotes-Helfer"
mkdir -p "$CFGDIR" "$T/bin"
printf '{"url":"http://127.0.0.1:9","key":"HAUPT-TESTKEY"}' > "$CFGDIR/config.json"

# Falsches curl: schreibt Methode, Pfad, Authorization und Daten ins Protokoll und antwortet wie
# curl -w '\n%{http_code}'. FAIL=<Code> lässt jede Anfrage mit diesem Code scheitern.
cat > "$T/bin/curl" <<'EOF'
#!/bin/bash
m=GET; url=""; auth=""; data=""
while [ $# -gt 0 ]; do
  case "$1" in
    -X) m="$2"; shift 2 ;;
    -H) case "$2" in Authorization:*) auth="$2" ;; esac; shift 2 ;;
    --data) data="$2"; shift 2 ;;
    -w) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
pfad="${url#http://127.0.0.1:9}"
echo "$m $pfad | $auth | $data" >> "$CURL_LOG"
if [ -n "${FAIL:-}" ]; then printf '{"fehler":"kaputt"}\n%s' "$FAIL"; exit 0; fi
case "$m $pfad" in
  "POST /api/konten/walter/schluessel") printf '{"id":"walter","schluessel":"walter.TEST1"}\n200' ;;
  "POST /api/konten/walter/sperren") printf '{"id":"walter","schluessel":"walter.TEST2"}\n200' ;;
  *) printf '{"ok":true}\n200' ;;
esac
EOF
chmod +x "$T/bin/curl"
if ! command -v plutil >/dev/null 2>&1; then
  cat > "$T/bin/plutil" <<'EOF'
#!/usr/bin/env python3
import json, sys
a = sys.argv[1:]
print(json.load(open(a[-1]))[a[a.index("-extract") + 1]])
EOF
  chmod +x "$T/bin/plutil"
fi

ok=0; bad=0
check() { if [ "$1" = 0 ]; then ok=$((ok + 1)); else bad=$((bad + 1)); echo "FEHLER: $2"; fi; }
has() { case "$1" in *"$2"*) return 0 ;; *) return 1 ;; esac; }
run() {
  : > "$T/curl.log"
  OUT=$(env HOME="$T/home" PATH="$T/bin:$PATH" CURL_LOG="$T/curl.log" LANG="$LOC" LC_ALL="$LOC" ${FAIL:+FAIL=$FAIL} \
    "$BASH_BIN" "$SKRIPT" "$@" 2>&1)
  CODE=$?
  LOG=$(cat "$T/curl.log")
}

echo "bash: $("$BASH_BIN" -c 'echo $BASH_VERSION'), Locale $LOC, Skript $SKRIPT"

run
check $CODE "anlegen endet mit $CODE: $OUT"
has "$OUT" "Konto „walter“ angelegt (Name Walter Schachermayer, alle seine Ordner unter „Walter“)."; check $? "anlegen: Zeile Konto angelegt fehlt: $OUT"
has "$OUT" "notizbuch-walter://setup?url=http://127.0.0.1:9&key=walter.TEST1"; check $? "anlegen: Einrichtungslink fehlt"
has "$OUT" "Key:    walter.TEST1"; check $? "anlegen: Schlüssel für die Eingabe von Hand fehlt"
has "$OUT" "den Ordner „Walter“ an."; check $? "anlegen: Hinweis zum iCloud-Ordner fehlt"
has "$OUT" "HAUPT-TESTKEY"; [ $? = 1 ]; check $? "anlegen gibt den Hauptschlüssel aus"
has "$LOG" "GET /api/konten | Authorization: Bearer HAUPT-TESTKEY"; check $? "anlegen: GET /api/konten fehlt"
has "$LOG" 'PUT /api/konten/haupt | Authorization: Bearer HAUPT-TESTKEY | {"name":"Mathias"}'; check $? "anlegen: Name des Hauptkontos fehlt"
has "$LOG" 'PUT /api/konten/walter | Authorization: Bearer HAUPT-TESTKEY | {"name":"Walter Schachermayer","wurzel":"Walter"}'; check $? "anlegen: Walters Konto falsch: $LOG"
has "$LOG" "POST /api/konten/walter/schluessel"; check $? "anlegen: Schlüssel nicht geholt"

run link
check $CODE "link endet mit $CODE: $OUT"
has "$OUT" "key=walter.TEST1"; check $? "link: Link fehlt"

run sperren
check $CODE "sperren endet mit $CODE: $OUT"
has "$OUT" "key=walter.TEST2"; check $? "sperren: neuer Link fehlt"
has "$OUT" "Der alte Schlüssel gilt nicht mehr"; check $? "sperren: Hinweis fehlt"
has "$LOG" "POST /api/konten/walter/sperren"; check $? "sperren: Anfrage fehlt"

run aus
check $CODE "aus endet mit $CODE: $OUT"
has "$OUT" "Konto „walter“ ist aus."; check $? "aus: Meldung fehlt: $OUT"
has "$LOG" "DELETE /api/konten/walter"; check $? "aus: DELETE fehlt"

FAIL=404 run
[ $CODE != 0 ]; check $? "404 bei GET /api/konten: Skript läuft weiter"
has "$OUT" "Der Server kennt noch keine Konten"; check $? "404: Hinweis aufs Server-Update fehlt: $OUT"
FAIL=500 run
[ $CODE != 0 ]; check $? "500: Skript läuft weiter"
has "$OUT" "Server antwortet 500"; check $? "500: Meldung fehlt: $OUT"
has "$OUT" "://setup"; [ $? = 1 ]; check $? "500: trotzdem ein Link ausgegeben"
unset FAIL

run quatsch
[ $CODE = 2 ]; check $? "unbekannter Befehl endet mit $CODE statt 2"
has "$OUT" "./walter-konto.sh link"; check $? "unbekannter Befehl: Hilfe fehlt"

echo "walter-konto: $ok ok, $bad Fehler"
[ $bad = 0 ]
