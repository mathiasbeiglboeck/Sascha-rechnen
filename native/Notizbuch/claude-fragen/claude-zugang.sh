#!/bin/zsh
# Langlebiger Claude-Zugang für den Helfer (`claude setup-token`, ein Jahr gültig). Ohne ihn nimmt der Helfer die
# Anmeldung von Claude Code im Terminal, und die läuft nach einiger Zeit ab („this login reached its time limit“).
# Im Terminal am Mac, im Ordner des Repos:
#   zsh native/Notizbuch/claude-fragen/claude-zugang.sh            # einrichten, nach einem Jahr erneuern
#   zsh native/Notizbuch/claude-fragen/claude-zugang.sh entfernen  # wieder die Anmeldung im Terminal
# Der Schlüssel liegt danach nur in claude-token im Ordner des Helfers (Rechte 600); das Skript gibt ihn nirgends aus
# und leert danach Zwischenablage und Fenster. Der Helfer liest die Datei vor jedem Aufruf von Claude, ein Neustart ist
# nicht nötig.
set -euo pipefail

HERE=${0:A:h}
DEST="${BETTERNOTES_HELFER_HOME:-$HOME/Library/Application Support/BetterNotes-Helfer}"
FILE="$DEST/claude-token"

if [[ ${1:-} == entfernen ]]; then
  rm -f "$FILE"
  echo "Schlüssel entfernt: Der Helfer nimmt wieder die Anmeldung von Claude Code im Terminal."
  exit 0
fi

if [[ ! -d $DEST ]]; then echo "Der Helfer ist an diesem Mac nicht eingerichtet (es fehlt $DEST)."; exit 1; fi
if ! grep -q "claude-token" "$DEST/helfer.mjs" 2>/dev/null; then
  echo "Der Helfer an diesem Mac kennt den Schlüssel noch nicht. Zuerst aktualisieren:"
  echo "  zsh $HERE/einrichten.sh"
  exit 1
fi
source "$HERE/finden.sh"
CLAUDE=$(finde_claude || finde_app_claude || true)
if [[ -z $CLAUDE ]]; then echo "Claude Code nicht gefunden (claude)."; exit 1; fi

echo "Gleich öffnet sich der Browser: dort mit deinem Claude-Konto anmelden und den Zugang erlauben."
echo "Danach zeigt Claude hier einen langen Schlüssel an, der mit sk-ant- beginnt."
echo
"$CLAUDE" setup-token
echo
echo "Jetzt den Schlüssel oben markieren (nur ihn; geht er über mehrere Zeilen, alle davon) und mit ⌘C kopieren."

# Der Schlüssel aus der Zwischenablage: ohne Leerzeichen, Zeilenumbrüche und Rahmenstriche, Text davor oder danach
# (etwa „export CLAUDE_CODE_OAUTH_TOKEN=“) fällt weg
schluessel() {
  LC_CTYPE=UTF-8 pbpaste | perl -CS -0777 -ne 's/[\s\x{2500}-\x{257F}|]//g; print $1 if /(sk-ant-[A-Za-z0-9_-]{20,})/'
}

versuch=0
while true; do
  echo "Ist er kopiert, hier Enter drücken (nicht einfügen)."
  read -rs ENTER || true
  while read -rs -t 0.2 REST; do :; done  # versehentlich Eingefügtes verwerfen
  TOKEN=$(schluessel || true)
  if [[ -z $TOKEN ]]; then
    echo "In der Zwischenablage steht kein Schlüssel (sk-ant-…)."
  else
    echo "Prüfe den Schlüssel mit einer kurzen Frage an Claude …"
    if ANTWORT=$(cd "$DEST" && CLAUDE_CODE_OAUTH_TOKEN=$TOKEN DISABLE_AUTOUPDATER=1 "$CLAUDE" -p "Antworte nur mit: OK" \
        --model haiku --tools "" --strict-mcp-config --no-session-persistence --output-format text 2>&1) \
        && [[ $ANTWORT == *OK* ]]; then
      GEPRUEFT=1
      break
    fi
    MELDUNG=$(print -r -- "$ANTWORT" | sed -E 's/sk-ant-[A-Za-z0-9_-]+/…/g' | grep -v '^[[:space:]]*$' | tail -n 1)
    if ! print -r -- "$ANTWORT" | grep -qiE '401|authenticat|invalid|bearer|log ?in'; then
      # Kein Fehler der Anmeldung (etwa kein Netz oder das Nutzungslimit): ablegen, der Helfer merkt es bei der nächsten Frage
      echo "Konnte den Schlüssel nicht prüfen ($MELDUNG). Er wird trotzdem abgelegt."
      GEPRUEFT=0
      break
    fi
    echo "Claude nimmt ihn nicht an ($MELDUNG)."
  fi
  versuch=$((versuch + 1))
  if (( versuch >= 3 )); then echo "Abgebrochen. Das Skript noch einmal starten, dann gibt es einen neuen Schlüssel."; exit 1; fi
  echo "Bitte noch einmal genau den Schlüssel markieren und mit ⌘C kopieren."
done

umask 077
print -r -- "$TOKEN" > "$FILE.neu"
chmod 600 "$FILE.neu"
mv -f "$FILE.neu" "$FILE"
unset TOKEN ANTWORT
printf '' | pbcopy        # den Schlüssel nicht in der Zwischenablage lassen
clear && printf '\e[3J'   # und nicht im Fenster (samt Verlauf)
(( GEPRUEFT )) && echo "Der Schlüssel funktioniert."
echo "Fertig: Der Helfer nimmt ab jetzt diesen Schlüssel statt der Anmeldung im Terminal (wartet er gerade auf eine"
echo "Anmeldung, spätestens in zwei Minuten). Er gilt ein Jahr, also bis etwa $(date -v+1y '+%d.%m.%Y');"
echo "dann dieses Skript noch einmal ausführen: zsh $HERE/claude-zugang.sh"
