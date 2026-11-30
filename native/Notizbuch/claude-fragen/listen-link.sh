#!/bin/zsh
# Adresse der Listen-Seite (Todo- und Einkaufsliste zum Abhaken am iPhone). Im Terminal ausführen:
#   zsh native/Notizbuch/claude-fragen/listen-link.sh
#
# Liest URL und Schlüssel aus der config.json des Helfers und rechnet daraus den Listen-Schlüssel (HMAC, wie listKeyFor im
# Server, src/mcp.js). Die Adresse landet in der Zwischenablage. Am iPhone in Safari öffnen, dann Teilen → „Zum
# Home-Bildschirm“: Ein Tipp aufs Symbol zeigt die Liste. Die Adresse ist ein Zugang zu den Listen: nicht weitergeben.
# Ist auf dem Server LISTEN_VERSION gesetzt (zum Sperren einer alten Adresse), denselben Wert hier mitgeben.
set -euo pipefail
HERE=${0:A:h}
CONF="${BETTERNOTES_HELFER_HOME:-$HOME/Library/Application Support/BetterNotes-Helfer}/config.json"
source "$HERE/finden.sh"
NODE=$(finde_node || true)
if [[ -z $NODE ]]; then echo "Node.js nicht gefunden (node)."; exit 1; fi
if [[ ! -f $CONF ]]; then echo "Keine config.json des Helfers. Zuerst einrichten.sh ausführen."; exit 1; fi
LINK=$(LISTEN_VERSION="${LISTEN_VERSION:-}" "$NODE" -e '
const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const v = process.env.LISTEN_VERSION;
const k = require("crypto").createHmac("sha256", c.key).update("listen" + (v ? ":" + v : "")).digest("base64url").slice(0, 32);
console.log(String(c.url).replace(/\/+$/, "") + "/l/" + k + "/");
' "$CONF")
print -rn -- "$LINK" | pbcopy
if curl -sS -m 15 "${LINK}api" 2>/dev/null | grep -q '"listen"'; then
  echo "Die Adresse der Listen-Seite ist in der Zwischenablage, und der Server antwortet darauf."
else
  echo "Die Adresse ist in der Zwischenablage, aber der Server antwortet noch nicht darauf (neuer Server schon oben?)."
fi
