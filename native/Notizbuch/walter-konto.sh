#!/bin/bash
# Walters Konto am Notizbuch-Server (Wunsch 6.12.): einmal anlegen, nachdem der Server mit dem Zweig
# claude/project-thread-o5pd5k aktualisiert ist. Gibt den Einrichtungslink für sein iPad aus. Adresse und Hauptschlüssel
# kommen aus der Konfiguration des Helfers an diesem Mac; der Hauptschlüssel wird nie ausgegeben.
#
#   ./walter-konto.sh            Konto „walter“ (Name Walter Schachermayer, Wurzel „Walter“) anlegen und den Link ausgeben
#   ./walter-konto.sh link       den Link noch einmal ausgeben
#   ./walter-konto.sh sperren    neuer Schlüssel, der alte gilt nicht mehr (dann neuer Link für Walter)
#   ./walter-konto.sh aus        Konto abschalten (seine Dokumente bleiben am Mac und am Server)
#
# Der Link ist Walters persönlicher Schlüssel: nur ihm schicken. Siehe walter-einrichten.md.
set -euo pipefail
# Variablen vor „“ oder anderen Nicht-ASCII-Zeichen immer mit {}: /bin/bash 3.2 am Mac liest sonst im UTF-8-Locale das
# erste Byte von “ als Teil des Namens („ID?: unbound variable“, 6.12.)

ID=walter
# Der Name steht bei geteilten Ordnern und ist der Autor seiner neuen Papers (\author in der Vorlage, Wunsch 6.12.)
NAME="Walter Schachermayer"
WURZEL=Walter
CFG="$HOME/Library/Application Support/BetterNotes-Helfer/config.json"
test -f "$CFG" || { echo "Keine Helfer-Konfiguration ($CFG). Ist der Helfer eingerichtet?" >&2; exit 1; }
URL=$(plutil -extract url raw -o - "$CFG")
KEY=$(plutil -extract key raw -o - "$CFG")
case "$URL" in https://*|http://127.0.0.1:*) ;; *) echo "Unerwartete Server-Adresse in der Helfer-Konfiguration" >&2; exit 1 ;; esac

# api METHODE PFAD [JSON]: gibt die Antwort aus, bricht bei einem Fehler mit der Meldung des Servers ab
api() {
  local out code
  out=$(curl -sS -X "$1" -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
    ${3:+--data "$3"} -w $'\n%{http_code}' "$URL$2")
  code=${out##*$'\n'}
  out=${out%$'\n'*}
  if [ "$code" -ge 300 ]; then
    if [ "$code" = 404 ] && [ "$2" = /api/konten ]; then
      echo "Der Server kennt noch keine Konten: erst notizbuch-server-aktualisieren.sh claude/project-thread-o5pd5k" >&2
    else
      echo "Server antwortet $code: $out" >&2
    fi
    exit 1
  fi
  printf '%s' "$out"
}
# Den Schlüssel aus der Antwort {id, schluessel} (plutil liest JSON nur aus einer Datei)
schluessel() {
  local f
  f=$(mktemp)
  printf '%s' "$1" > "$f"
  plutil -extract schluessel raw -o - "$f"
  rm -f "$f"
}
link() {
  echo
  echo "Einrichtungslink für Walters iPad (sein persönlicher Schlüssel, nur ihm schicken):"
  echo
  echo "  notizbuch-walter://setup?url=${URL}&key=${1}"
  echo
  echo "Nur auf Walters iPad öffnen, nie in deiner eigenen App bestätigen. Ist der Link in der Mail nicht antippbar:"
  echo "kopieren und in Walters App unter Sync (Zahnrad) bei „Setup Link“ auf Paste tippen. Oder dort von Hand:"
  echo "  Server: ${URL}"
  echo "  Key:    ${1}"
  echo "Builds bis 1.294 (294) kennen den Link nur als notizbuch://setup?… (gleicher Rest)."
  echo
}

case "${1:-anlegen}" in
  anlegen)
    api GET /api/konten >/dev/null
    api PUT /api/konten/haupt '{"name":"Mathias"}' >/dev/null
    api PUT /api/konten/$ID "{\"name\":\"$NAME\",\"wurzel\":\"$WURZEL\"}" >/dev/null
    echo "Konto „${ID}“ angelegt (Name ${NAME}, alle seine Ordner unter „${WURZEL}“)."
    link "$(schluessel "$(api POST /api/konten/$ID/schluessel)")"
    echo "Der Helfer legt innerhalb einer Minute in iCloud Drive › Claude icloud › Notizbuch den Ordner „${WURZEL}“ an."
    echo "Den im Finder mit Walter teilen: Rechtsklick › Share › Collaborate, seine Apple-ID, „Can make changes“."
    ;;
  link)
    link "$(schluessel "$(api POST /api/konten/$ID/schluessel)")"
    ;;
  sperren)
    link "$(schluessel "$(api POST /api/konten/$ID/sperren)")"
    echo "Der alte Schlüssel gilt nicht mehr. Walter tippt den neuen Link einmal an."
    ;;
  aus)
    api DELETE /api/konten/$ID >/dev/null
    echo "Konto „${ID}“ ist aus. Seine Dokumente bleiben; ./walter-konto.sh legt es wieder an (neuer Link)."
    ;;
  *)
    sed -n '2,11p' "$0"
    exit 2
    ;;
esac
