# RC round on the MacBook Pro: struck-through text and "Undo Edit"

Branch `claude/project-thread-mhcz4s` (commit given in the job, or newer). Mathias' wish (18.12.): "I strike through a
line, but Claude doesn't know which one I mean … edits often go wrong" and "an Undo for an Edit in the menu".

- Part 1 (helper only): when he strikes through printed text in a LaTeX document and sends it with Edit, the Mac works
  out which words and which source line his strokes hit (SyncTeX plus the PDF's text, read with PDFKit by `stelle.js`,
  JavaScript for Automation) and draws the spot large with the printed text under his strokes (`stelle.png`). Both go
  into the message to the project's Claude, e.g. `- durchgestrichen (main.tex, Zeile 9): „Paragraph 3 recalls“`. The
  cloud only has a stand-in for PDFKit; this round runs the real one.
- Part 2 "Undo Edit": in a LaTeX document the card of a finished Edit (also Suggestion, Typeset, text from photos) has a
  ↶ button in its header with one item, "Undo This Edit". Mathias' app also has "Undo Edit" in the lasso menu (after the
  Edit entries; it undoes the edit at the lassoed spot, otherwise the latest one). The server hands the job to the Mac
  again; the Mac takes back that edit's change to the source with git (later changes elsewhere stay), typesets again and
  puts back the strokes the edit had cleared away. If later changes touched the same lines, it undoes nothing and the card
  says why in orange ("Undo didn't work: …"); the old answer stays and ↶ can be tried again.
- Walter's edition: ↶ in the card as well, but no "Undo Edit" in the lasso menu.

Everything runs against a throwaway local server (wrangler dev) and a test helper with the fake Claude. Nothing touches
the real server, the live helper, real folders or iCloud. Fingers can't write in the iPad simulator (pencil only), so a
debug link draws the strike: `debug/strike?text=…` finds the words with the app's PDF search and draws a slightly wavy
line through them, and with `&ask=write` lassos just that line and sends it as Edit.

## Rules

- Only on the MacBook Pro. If `sysctl -n hw.model` prints `Mac15,12` (the Air): do nothing, report that.
- No changes of your own to the app or any code, no builds besides the ones below, no installing software (brew, npm
  install, installers, curl | bash). `npx wrangler` only from the symlinked node_modules.
- Never touch: the live helper (`~/Library/Application Support/BetterNotes-Helfer`, its launchd job), real project
  folders (`~/Documents/ClaudeCode/*` except the checkout's `git fetch` and `Sascha/notizbuch-patches/<this round>`),
  iCloud Drive, the real server (`*.workers.dev`), `Sascha/notizbuch-zugang.txt` (secret: never read out, print or copy).
- Load: before booting the simulator or running xcodebuild, read `helfer.log` of the live helper (read only). Lernwort
  lines in the last 10 minutes → Sascha is practising: wait 10 minutes and check again.
- Simulator: only `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` (iPad Pro 11-inch M4), always by UDID, never `booted`. Before
  using it: `pgrep -fl xcodebuild; pgrep -fl simctl`. If another session's xcodebuild or simctl runs (a bare
  `log stream` does not count), wait: check every 5 minutes, at most 30 minutes, then report. Don't touch other apps,
  servers or dialogs that aren't from this round. Never click or answer a keychain window.
- Never hand simctl a file under `~/Documents` (macOS then asks whether "SimulatorTrampoline" may access the Documents
  folder, and every simctl call hangs until someone answers). Never answer that dialog yourself.
- Never uninstall `de.beiglboeck.notizbuch` (it holds other threads' test library). Its settings are backed up in step 3
  and restored in step 11. Install nothing on real devices; no archive, no upload.
- Keep the Mac awake for the round: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`. Report only hosts/ports of servers, never keys.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-mhcz4s
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM
W=$(mktemp -d /tmp/bn-undo-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/undo-$NUM && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
# build-walter.sh (step 1) installs Walter's app on the simulator: was it there before? (cleanup removes it only if not)
xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch.walter >/dev/null 2>&1 && echo walter-da > $W/walter-vorher
```

## 1. Builds (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
cd $N && BN_NUMBER=$NUM ./build-walter.sh simulator $SIM > $W/build-walter-sim.log 2>&1; echo "exit $?"
# Release compiles without the debug code: only compiled, for the simulator, nothing signed or installed
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release \
  -destination "generic/platform=iOS Simulator" -derivedDataPath $W/dd-release ARCHS=arm64 CODE_SIGNING_ALLOWED=NO \
  build > $W/build-release.log 2>&1; echo "exit $?"
grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log $W/build-release.log \
  | grep -E "AnswerCard|Ask\.swift|AskOverlay|CanvasController|SyncEngine" | sort -u
```

Expected: all three exit 0. Report every `error:` line verbatim (and the listed warnings). If a build fails: stop, do
step 11, report. build-walter.sh also installs Walter's app on the simulator; this round doesn't use it.

## 2. Local server, tests, the real PDFKit

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
echo $! > $W/wrangler.pid
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"
# wait (max 2 min) until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
```

2a Tests on macOS (real LaTeX, fake Claude, all in temp folders), one after the other, BEFORE the test helper of 2c.
They get this server to themselves: asks.mjs leaves a library entry without a page count, and the app's sync stops at
such an entry. So after 2a stop this server and start a fresh one for 2c (same port, new `--persist-to` folder):

```sh
cd $N/server && BASE=$B KEY=testkey $NODEBIN/node test/undo.mjs > $W/server-undo.log 2>&1; echo "exit $?"; tail -1 $W/server-undo.log
cd $N/server && BASE=$B KEY=testkey $NODEBIN/node test/asks.mjs > $W/server-asks.log 2>&1; echo "exit $?"; tail -1 $W/server-asks.log
cd $N && $NODEBIN/node claude-fragen/test/markierung-test.mjs > $W/markierung.log 2>&1; echo "exit $?"; tail -2 $W/markierung.log
cd $N && BASE=$B KEY=testkey PATH=$NODEBIN:$PATH $NODEBIN/node claude-fragen/test/markierung-helper-test.mjs > $W/markierung-helper.log 2>&1; echo "exit $?"; tail -1 $W/markierung-helper.log
cd $N && BASE=$B KEY=testkey PATH=$NODEBIN:$PATH $NODEBIN/node claude-fragen/test/undo-helper-test.mjs > $W/undo-helper.log 2>&1; echo "exit $?"; tail -1 $W/undo-helper.log
```

Then: `kill $(cat $W/wrangler.pid)`, start wrangler again exactly as above but with `--persist-to $W/persist2`, wait
until it answers.

Expected (cloud results): `27 passed, 0 failed`, `138 passed, 0 failed`, `… ok, 0 fehlgeschlagen` (54 in the cloud;
fewer here, because the part with a real document needs pdftotext, which this Mac doesn't have: it says
"übersprungen"), and the two helper tests either `18 passed, 0 failed` / `45 passed, 0 failed` or, without pdftotext,
`pdftotext fehlt: Test übersprungen`. Report FAIL lines verbatim.

2b The real PDFKit (this is the part the cloud can't test):

```sh
cd $N && PATH=$NODEBIN:$PATH $NODEBIN/node claude-fragen/test/stelle-probe-mac.mjs $OUT > $W/stelle-probe.log 2>&1; echo "exit $?"; cat $W/stelle-probe.log
```

Expected: `9 ok, 0 fehlgeschlagen`, among them "Zeichen von PDFKit (… ms)", "stelle.png gezeichnet", "Bild …×…", and
the line `- durchgestrichen (main.tex, Zeile 6): „the limit exists“; die gedruckte Zeile: „…“`. Look at
`$OUT/stelle-probe.png`: the printed lines around "Hence the limit exists", a blue line through "the limit exists", a
pink frame around it. Report the log and what the picture shows. If PDFKit fails here, still go on with 2c–9 (the
helper then sends the message without the struck text) and report it.

2c The test helper for the simulator (iCloud project folder "Seminar" with `main.tex`: 30 paragraphs, each its own
source line, "Paragraph K recalls …" in line 3 + 2K, two pages; `stelle.js` runs with the real osascript and PDFKit,
everything else as in the tests; the fake Claude needs 8 s per job and only changes the source if the helper told it the
right line, e.g. "Paragraph 3 recalls" → "Revised 3 recalls" only after `durchgestrichen (main.tex, Zeile 9)`):

```sh
cd $N && BASE=$B KEY=testkey DELAY=8 $NODEBIN/node test/undo/undo-sim-helfer.mjs > $W/sim-helfer.json 2> $W/sim-helfer.err &
echo $! > $W/sim-helfer.pid
# wait (max 4 min) until $W/sim-helfer.json has a line, then:
cat $W/sim-helfer.json
J() { $NODEBIN/node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").split("\n")[0])[process.argv[2]])' $W/sim-helfer.json $1; }
DOC=$(J doc); TMP=$(J tmp); PROJ=$(J proj); FAKE=$(J fake); STELLE=$(J stelle); echo $DOC $TMP
# the asks of the document, oldest first: id | mode | status | undo | undone | undoError | first line of the answer
ASKS() { curl -s -H "$H" $B/api/doc/$DOC/asks | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const a of JSON.parse(s).asks.sort((x,y)=>x.created-y.created))console.log([a.id,a.mode,a.status,a.undo||"-",a.undone?"undone":"-",a.undoError?"undoError: "+a.undoError.slice(0,90):"-",(a.answer||"").split("\n")[0].slice(0,120)].join(" | "))})'; }
# wait until no ask is open, claimed or local (max 3 min), then 5 s more for the app to load the new PDF
WAIT() { for i in $(seq 1 90); do ASKS | grep -qE "\| (open|claimed|local) \|" || { sleep 5; return 0; }; sleep 2; done; echo "still waiting"; }
# the paragraphs in question as they stand in the source
SRC() { grep -nE "^(Paragraph|Revised|Twice revised) (3|7|9|27) " $PROJ/main.tex | cut -c1-40; }
# the struck-through lines the helper sent to Claude (newest last)
SENT() { $NODEBIN/node -e 'const l=require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map(JSON.parse).filter(c=>c.args&&c.args.includes("-p"));for(const c of l){const p=c.args[c.args.indexOf("-p")+1];console.log((p.split("\n").find(x=>x.includes("durchgestrichen"))||"(no struck line)").slice(0,200),/stelle\.png/.test(p)?"[with stelle.png]":"[no stelle.png]")}' $FAKE; }
```

## 3. Mathias' Debug app (no edition override)

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND eventMessage CONTAINS "-Debug:"' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
xcrun simctl terminate $SIM de.beiglboeck.notizbuch 2>/dev/null
xcrun simctl launch $SIM de.beiglboeck.notizbuch
xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"
O() { xcrun simctl openurl $SIM "notizbuch://debug/$1"; sleep 1.5; }
```

Tap Open (if iOS asks) and Apply; close the settings with `O "settings?close"`. Below, `O X` opens
`notizbuch://debug/X`. `O state` writes the document's asks to app.log.

## 4. Strike through → Edit → the Mac names the line (Part 1 with the real PDFKit)

- 4a `O "folder?name=Seminar"`, then `O "open?id=$DOC"` (if app.log says "open: kein Dokument": `O docs` and take the id
  of "main" in Seminar from app.log) → screenshot `u01-doc`.
- 4b `O "strike?text=Paragraph%203%20recalls&ask=write"` → app.log: `strike: Seite 0, x …, y …: Paragraph 3 recalls`
  and `strike: gefragt (write)` → screenshot `u02-struck` (a line through "Paragraph 3 recalls" and a speech bubble).
- 4c `WAIT; ASKS; SRC` → one ask `write | answered | … | Done (test): the struck words are in paragraph 3 (main.tex,
  line 9); I revised them.`; source line 9 starts with "Revised 3 recalls" → screenshot `u03-edited` (the page says
  "Revised 3 recalls", the struck line is gone).
- 4d What the helper sent: `SENT` → `- durchgestrichen (main.tex, Zeile 9): „Paragraph 3 recalls“; die gedruckte
  Zeile: „…“ [with stelle.png]`. `cat $STELLE` → a line with `"status":0`, `"zeichen":` > 0, `"bild":true`,
  `"fehler":null` (this is the real osascript). `grep "Stelle:" $TMP/helfer.out | tail -1` → `Stelle: 1 Striche, durch,
  N Zeichen, Bild (… ms)`. The picture: `cp "$(ls -t $TMP/home/chats/*/fragen/*/stelle.png | head -1)" $OUT/u04-stelle.png`
  → look at it: the printed text around paragraph 3, the stroke through "Paragraph 3 recalls", a pink frame. Report
  all of it.

## 5. Undo from the card

- 5a `O "card?ask=<id of 4c>"` → the card with the answer, and ↶ in its header (left of the copy button) → screenshot
  `u05-card`.
- 5b Tap ↶ → a small menu with "Undo This Edit" → screenshot `u06-menu` → tap "Undo This Edit" → a short spinner, then
  "Waiting for the Mac to undo the edit …" or "Undoing the edit …" → screenshot `u07-undoing` (if it is already done,
  note that instead).
- 5c Within about 20 s the card shows "↶ Undone. The source is back to how it was before this edit (main.tex); later
  changes elsewhere stay. Your stroke is back.", a divider, "The edit was:" and the old answer; the line under the title
  ends with "· undone <time>"; no ↶ any more → screenshot `u08-undone`. Close the card (tap outside or swipe it down).
- 5d The page shows "Paragraph 3 recalls" again with the line through it, and the speech bubble is a gray ↶ →
  screenshot `u09-page-undone`. `SRC` → line 9 "Paragraph 3 recalls". `git -C $PROJ log --format=%s -3` → newest
  "Rückgängig vom iPad (main): Done (test): …", then "Auftrag vom iPad (main): …". `tail -1 $PROJ/AUFTRAEGE.md` → "…
  rückgängig gemacht („Undo Edit“ in der App) …". `grep "rückgängig gemacht" $TMP/helfer.out` → "… 1 Striche
  zurückgeholt".

## 6. "Undo Edit" in the lasso menu

- 6a `O "strike?text=Paragraph%207%20recalls&ask=write"`; `WAIT; ASKS; SRC` → a new answered ask "… paragraph 7
  (main.tex, line 17) …"; line 17 "Revised 7 recalls".
- 6b `O menu` → report the `menu: …` line from app.log. Expected: it contains `| Undo Edit |` right after the Edit
  group.
- 6c `O "tool?mode=lasso&edit"`, then `O lassoall` (selects all strokes, here the struck line of paragraph 3 that came
  back in 5d; the menu opens by itself) → screenshot `u10-lasso-menu`: an entry "Undo Edit" after the Edit entries. Tap "Undo Edit" → the card of
  the paragraph 7 edit opens: "Waiting …"/"Undoing …", then "↶ Undone …" → screenshot `u11-lasso-undone`. Close the
  card. `SRC` → line 17 "Paragraph 7 recalls". `O menu` → no "Undo Edit" any more (nothing left to undo). Then
  `O "tool?mode=pen"`.

## 7. Conflict: a later edit on the same line

- 7a `O "strike?text=Paragraph%209%20recalls&ask=write"`; `WAIT`; then `O "strike?text=Revised%209%20recalls&ask=write"`;
  `WAIT; ASKS; SRC` → two more answered asks for paragraph 9 (call them first and second); line 21 "Twice revised 9
  recalls". (If app.log says `strike: „Revised 9 recalls“ nicht gefunden`, wait 10 s and run the strike link once more.)
- 7b `O "card?ask=<id of first>"` → tap ↶ → "Undo This Edit" → within about 20 s, in orange above the answer: "Undo
  didn't work: Later changes touched the same lines (main.tex), so I didn't undo anything. To take it back anyway, lasso
  the place and say with Edit what should go back." The ↶ is still there → screenshot `u12-conflict`. `SRC` → still
  "Twice revised 9 recalls". Close the card.
- 7c `O "undo?ask=<id of second>"` → app.log `undo: … angenommen`; `WAIT; SRC` → line 21 "Revised 9 recalls". Then
  `O "card?ask=<id of first>"` → tap ↶ → "Undo This Edit" → "↶ Undone …", no orange line any more → screenshot
  `u13-conflict-resolved`. `SRC` → "Paragraph 9 recalls". Close the card → screenshot `u14-page` (the struck lines of
  paragraph 9 are back).

## 8. Walter's edition (the same Debug app as Walter's edition)

```sh
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter
```

- 8a `O "open?id=$DOC"`, `O "strike?text=Paragraph%2027%20recalls&ask=write"` → app.log `strike: Seite 1, …` (the
  second page); `WAIT; ASKS; SRC` → answered "… paragraph 27 (main.tex, line 57) …"; line 57 "Revised 27 recalls".
- 8b `O menu` → the `menu: …` line has no "Undo Edit". `O "tool?mode=lasso&edit"`, `O lassoall` → the menu opens by
  itself → screenshot `w01-lasso-menu` (no "Undo Edit") → tap outside to close it, `O "tool?mode=pen"`.
- 8c `O "card?ask=<id of 8a>"` → ↶ in the header → screenshot `w02-card` → tap ↶ → "Undo This Edit" → "↶ Undone …" →
  screenshot `w03-undone`. `SRC` → line 57 "Paragraph 27 recalls".

## 9. The server's view

`ASKS` → five asks, all `write | answered`, each with `undone`, none with an undoError (the conflict's message went away
with the successful second try). `SENT` → five lines with the right "Zeile" (9, 17, 21, 21, 57), all `[with
stelle.png]`. `cat $STELLE` → five lines, all status 0 with characters and a picture.

## 10. Report

FETCH_HEAD, `$NUM`, the three build results with every `error:` line, the results of 2a and 2b (with what
`stelle-probe.png` shows), each of 4a–8c (✓ or what differs, with the screenshot name), the outputs of 4d and 9, and
the path of `$OUT`.

If something fails: don't fix code. Report what you saw (screenshot, the app.log lines around it, `tail -40
$TMP/helfer.out`, `ASKS`).

## 11. Cleanup

```sh
kill $(cat $W/sim-helfer.pid) $(cat $W/wrangler.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty now
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"   # its settings as before
cp $W/app.log $W/sim-helfer.err $W/*.log $OUT/ 2>/dev/null
cp $TMP/helfer.out $FAKE $STELLE $OUT/ 2>/dev/null
[ -f $W/walter-vorher ] || xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter   # only Walter's, if step 1 added it
```

Leave `de.beiglboeck.notizbuch` installed and the simulator booted as it was. `$W` and `$TMP` can go after the report.
