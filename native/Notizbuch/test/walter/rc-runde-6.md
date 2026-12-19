# RC round on the MacBook Pro: Walter's next update = Mathias' app 398 without the extras (wish of 19.12.)

Branch `claude/project-thread-99xvsb` (the commit given in the job, or newer) = Mathias' app 398
(`claude/project-thread-xjyzgf` 06b7af2: voice Ask + countdown) plus Walter's edition brought up to it. Mathias, 19.12.
22:01: give Walter his app as the next update, skipping what isn't necessary or too complicated, "like the annotating
feature"; 23:45, more precisely: "I would not leave out voice, the countdown, and the talk mode for him. Just leave out
the gray ink privacy and a note and a note plus and the minus versions."

Walter's edition now:
- Lasso list (always the list with short names, fix of 16.12.; build 348 never reached him): Speak (blue microphone,
  first) ‖ Typeset, + Space ‖ Edit, Edit+ ‖ Undo Edit (only when the document has an edit to undo) ‖ Ask, Ask+ ‖
  scissors, copy, trash. No Annotate/Annotate+, no Suggestion, nothing with −.
- Voice: Speak opens the field to talk (DE|EN). A lasso around an empty spot (or only printed PDF text) opens the short
  list Speak | Ask Ask+. The field offers Edit, Edit+, Ask, Ask+ in LaTeX documents (Ask, Ask+ in others).
- Countdown (hourglass left of Wi-Fi) for his own open questions. For his account it needs the server of this branch
  (an older server answers his app 403, then it shows nothing); in this round the app uses the main key.
- Camera, long press: two sections, "Paper Notes" (Scan Paper Notes, Choose Photos) and "Board or Slides in a Talk"
  (Take Photo (No Flash), Scan Board or Slides (May Flash), Choose Photos from a Talk, Talk Mode: Always at the End).
  Paper notes: "Tap where the text from the photo should go" + Cancel. Talk photos: "Tap where the content of the photo
  should go" + At the End + Cancel; they go into the section "Talk notes" (at the end) or at the tapped spot.
- From 398 without code of its own: ↶ "Undo This Edit" in the card, "Remove Claude's Marks" (long press on the eraser),
  the library sync fix.
- Still not in his edition: Suggestion, the − level, the gray-ink header and "Send to Claude/ChatGPT" in the share menu,
  the battery hiding the menu (his bar stays).
- Mathias' edition is unchanged (step 5).

Everything runs against a throwaway local server (wrangler dev) and the test helper of the undo round
(`test/undo/undo-sim-helfer.mjs`: project "Seminar", fake Claude, the real helper code including the countdown
forecast). Nothing touches the real server, the live helper, real folders or iCloud. Fingers can't write in the iPad
simulator; debug links draw (`debug/strike`, `fingerlasso?ink`). The simulator has no usable speech recognizer:
`debug/voice?script=1` turns the microphone off and the words come from `debug/voice?say=…`. There is no camera either:
`debug/photos` hands the app sample photos as if just taken.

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
  and restored in step 9. Install nothing on real devices.
- Keep the Mac awake for the round: `caffeinate` (step 0, killed in step 9).
- Screenshots: `shot <name>` (step 0) saves them under `$W/shots`. Report only hosts/ports of servers, never keys.
- No upload and no change in App Store Connect in this round. Uploading is step 10 and only after Mathias writes it in
  the thread in his own words.
- Shell variables don't carry over between commands: step 0 writes them and the helper functions to
  `/tmp/bn-walter6-env.sh`, and every later block starts with `. /tmp/bn-walter6-env.sh`. Builds take minutes: give
  them a long timeout (10 min) or run them in the background and wait.

## 0. Setup

```sh
S=~/Documents/ClaudeCode/Sascha
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-99xvsb
git -C $REPO rev-parse FETCH_HEAD  # report it
git -C $REPO show FETCH_HEAD:native/Notizbuch/test/walter/rc-runde-6.md > /dev/null && echo "round file there"
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM   # build number, must be > 398
W=$(mktemp -d /tmp/bn-walter6-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
printf 'W=%s\nNUM=%s\n' "$W" "$NUM" > /tmp/bn-walter6-env.sh
cat >> /tmp/bn-walter6-env.sh <<'ENVEOF'
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/walter-testflight-$NUM
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"
O() { xcrun simctl openurl $SIM "notizbuch://debug/$1"; sleep 1.5; }
shot() { xcrun simctl io $SIM screenshot $W/shots/$1.png > /dev/null 2>&1 && echo "screenshot $1.png"; }
# the newest app.log lines of this round's debug links, without the prefix
LOG() { grep -E "menu:|Menü|lassoall:|strike:|undo:|card:|spot:|spotlasso:|Liste ohne Striche|Sprache|Countdown-Debug|photo|Fotos-Debug|clearmarks:|Bibliothek-Debug" $W/app.log | tail -${1:-3} | sed -E 's/^.*Notizbuch\[[^]]*\] //'; }
J() { $NODEBIN/node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").split("\n")[0])[process.argv[2]])' $W/sim-helfer.json $1; }
# the asks of the document, oldest first: id | mode | effort | status | undo | undone | talk | spoken words | answer
ASKS() { curl -s -H "$H" $B/api/doc/$DOC/asks | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const a of JSON.parse(s).asks.sort((x,y)=>x.created-y.created))console.log([a.id,a.mode||"ask",a.effort||"-",a.status,a.undo||"-",a.undone?"undone":"-",a.vortrag||"-",a.gesprochen?"„"+a.gesprochen.slice(0,40)+"“":"-",(a.answer||"").split("\n")[0].slice(0,100)].join(" | "))})'; }
# wait until no ask is open or claimed (max 3 min), then 5 s more for the app to load the new PDF
WAIT() { for i in $(seq 1 90); do ASKS | grep -qE "\| (open|claimed|local) \|" || { sleep 5; return 0; }; sleep 2; done; echo "still waiting"; }
SRC() { grep -nE "^(Paragraph|Revised) (3|7) " $PROJ/main.tex | cut -c1-40; }
[ -f $W/ids.sh ] && . $W/ids.sh
ENVEOF
. /tmp/bn-walter6-env.sh
mkdir -p $OUT $W/shots
caffeinate -dimsu > /dev/null 2>&1 & echo $! > $W/caffeinate.pid
# build-walter.sh (step 1) installs Walter's app on the simulator: was it there before? (cleanup removes it only if not)
xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch.walter >/dev/null 2>&1 && echo walter-da > $W/walter-vorher
```

## 1. Builds (must)

```sh
. /tmp/bn-walter6-env.sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
cd $N && BN_NUMBER=$NUM ./build-walter.sh simulator $SIM > $W/build-walter-sim.log 2>&1; echo "exit $?"
# Release compiles without the debug code: only compiled, for the simulator, nothing signed or installed
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release \
  -destination "generic/platform=iOS Simulator" -derivedDataPath $W/dd-release ARCHS=arm64 CODE_SIGNING_ALLOWED=NO \
  build > $W/build-release.log 2>&1; echo "exit $?"
grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log $W/build-release.log \
  | grep -E "CanvasController|EditorView|Edition|ClaudeCountdown|StatusLine|VoiceInput|LibraryView" | sort -u
```

Expected: all three exit 0. Report every `error:` line verbatim (and the listed warnings). If a build fails: stop, do
step 9, report.

## 2. Local server and the test helper

```sh
. /tmp/bn-walter6-env.sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else stop and report what listens there)
(cd $N/server && PATH=$NODEBIN:$PATH exec $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --inspector-port 10235 \
  --var SECRET:testkey --persist-to $W/persist) > $W/wrangler.log 2>&1 &
for i in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' -H "$H" $B/api/library)" = 200 ] && { echo "server ok"; break; }; sleep 2; done
cd $N && BASE=$B KEY=testkey DELAY=8 $NODEBIN/node test/undo/undo-sim-helfer.mjs > $W/sim-helfer.json 2> $W/sim-helfer.err &
echo $! > $W/sim-helfer.pid
for i in $(seq 1 120); do [ -s $W/sim-helfer.json ] && break; sleep 2; done
printf 'DOC=%s\nTMP=%s\nPROJ=%s\n' "$(J doc)" "$(J tmp)" "$(J proj)" > $W/ids.sh
. $W/ids.sh; echo "$DOC $TMP"; ASKS; SRC
```

Expected: "server ok", a document id and a temp folder, no asks yet, lines 9 and 17 "Paragraph 3 recalls" and
"Paragraph 7 recalls". If the helper's JSON line doesn't come within 4 minutes: `tail -40 $W/sim-helfer.err`, step 9,
report.

## 3. Mathias' Debug app as Walter's edition (debug links only reach this app)

```sh
. /tmp/bn-walter6-env.sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Sprache" OR eventMessage CONTAINS "InkCanvasView")' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
xcrun simctl terminate $SIM de.beiglboeck.notizbuch 2>/dev/null
xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter
sleep 3; xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"
```

Tap Open (if iOS asks) and Apply; then `. /tmp/bn-walter6-env.sh; O "settings?close"`. Below, `O X` opens
`notizbuch://debug/X`, and `LOG n` prints the newest n lines about this round: report them verbatim. Text in `say=` is
percent-encoded: pass the URLs exactly as written. The simulator must be in portrait.

## 4. Walter's edition

- 4a Open the document: `. /tmp/bn-walter6-env.sh; O "folder?name=Seminar"; O "open?id=$DOC"; sleep 2; shot w01-doc; O menu; LOG 2`
  → `Bibliothek-Debug: open main` (if it says the document isn't there: `O docs` and take the id of "main" in Seminar
  from app.log) and exactly `menu: LaTeX-Dokument: Speak | Typeset + Space | Edit Edit+ | Ask Ask+` (no Suggestion, no
  Annotate, nothing with −, no Undo Edit yet).
- 4b An edit, and the countdown while it runs (the fake Claude needs 8 s, so run this block in one go):
  `. /tmp/bn-walter6-env.sh; O "strike?text=Paragraph%203%20recalls&ask=write"; sleep 1; O countdown; sleep 1; shot w02-running; LOG 3`
  → `strike: … gefragt (write)` and `Countdown-Debug: offen 1, letzte in … s, Mac da, Anzeige „…“` with a time such as
  „30 s“ or „1 min“ (or „…“ in the first seconds). Screenshot: the top row shows clock, date, then the hourglass with
  that time left of Wi-Fi and battery. If it already says `offen 0` (too late), say so; 4e has a second chance (same
  two commands right after its strike).
  Then `. /tmp/bn-walter6-env.sh; WAIT; ASKS; SRC; O countdown; sleep 1; LOG 1` → one ask `write | quick | answered`;
  line 9 starts with "Revised 3 recalls"; `Countdown-Debug: offen 0 …`, the hourglass is gone.
- 4c The list with Undo Edit: `. /tmp/bn-walter6-env.sh; O menu; LOG 1` → exactly
  `menu: LaTeX-Dokument: Speak | Typeset + Space | Edit Edit+ | Undo Edit | Ask Ask+`. Then
  `. /tmp/bn-walter6-env.sh; O "tool?mode=lasso&edit"; O "fingerlasso?ink"; O lassoall; sleep 2; shot w03-list; LOG 4`.
  Expected: the app's own list opens by itself below the probe ink with exactly Speak (blue microphone, first),
  Typeset, + Space, Edit, Edit+, Undo Edit, Ask, Ask+ (short words) and the symbols scissors, copy, trash; no Annotate,
  no Suggestion, no −, no arrow to page on. Report the „Menü mit allen Einträgen: …“ and „Menü nach dem Lasso: …“ lines.
- 4d Tap **Undo Edit** in the open list (if your tool can't tap it: `. /tmp/bn-walter6-env.sh; O "spot?choose=Undo%20Edit"; LOG 1`
  → `spot: Undo Edit gewählt`). The card of the paragraph 3 edit opens: "Waiting for the Mac to undo the edit …" or
  "Undoing the edit …", then within about 20 s "↶ Undone …" → `shot w04-undone`. Close the card (tap outside).
  `. /tmp/bn-walter6-env.sh; SRC; O menu; LOG 1; O "fingerlasso?off"; O "tool?mode=pen"` → line 9 "Paragraph 3 recalls";
  the menu has no "Undo Edit" any more.
- 4e The card: `. /tmp/bn-walter6-env.sh; O "strike?text=Paragraph%207%20recalls&ask=write"; sleep 1; O countdown; sleep 1; shot w02b-running; LOG 2`
  (only needed if 4b came too late), then `. /tmp/bn-walter6-env.sh; WAIT; ASKS; SRC` → line 17 "Revised 7 recalls".
  `O "card?ask=<id of this ask>"` → ↶ in the card's header → tap ↶ → "Undo This Edit" → "↶ Undone …" → `shot
  w05-card-undone`. Close the card. `SRC` → line 17 "Paragraph 7 recalls". (If your tool can't tap ↶:
  `O "undo?ask=<id>"` and report its two `undo: …` lines.)
- 4f Voice. A lasso around an empty spot (only printed text in it):
  `. /tmp/bn-walter6-env.sh; O "voice?script=1"; O "tool?mode=lasso&edit"; O "spotlasso?page=1&x=120&y=300&w=200&h=80"; sleep 2; O spot; shot w06-empty-spot; LOG 4`
  → `spotlasso: Seite 1, 120, 300, 200×80, 0 Striche darin` (if more than 0: use `y=600` here and below),
  `InkCanvasView: Liste ohne Striche bei …: Speak ‖ Ask | Ask+` and `spot: Liste bei …`. Screenshot: a short list (blue
  microphone, Ask, Ask+) next to a pink dashed outline of the rectangle; no Ask−.
  The field: `. /tmp/bn-walter6-env.sh; O "spot?choose=Speak"; sleep 1; shot w07-voice-field; LOG 3`
  → `spot: Speak gewählt` and `Sprache: Feld auf, Feld bei …, Status „Listening – just talk“, Text „“, Sprache de,
  Phase listening, Einträge Edit Edit+ Ask Ask+`. Screenshot: the field beside the outline: microphone, "Listening –
  just talk", DE|EN, ↺, ✕, the gray text "Say your question, or what Claude should change here. Then tap Ask or Edit
  below.", then Edit, Edit+, Ask, Ask+ (no Annotate, no Suggestion, nothing with −).
  Send: `. /tmp/bn-walter6-env.sh; O "voice?say=Was%20bedeutet%20dieser%20Absatz%3F"; O "voice?choose=Ask"; sleep 1; shot w08-voice-sent; LOG 3`
  → `Sprache: fertig erkannt, 27 Zeichen, ask quick`; screenshot: the hint "Question sent to Claude", field and outline
  gone, a bubble at the spot. `. /tmp/bn-walter6-env.sh; WAIT; ASKS | tail -1; O "tool?mode=pen"` → the newest ask
  `ask | quick | answered | … | „Was bedeutet dieser Absatz?“ | Done (test): …`.
- 4g Long-press the eraser button in the toolbar (about 1 s) → `shot w09-eraser-menu`: "Remove Claude's Notes" and
  "Remove Claude's Marks". Tap "Remove Claude's Marks" → flash "Removed N marks" and the bubbles are gone → tap ↶ in
  the toolbar once → the bubbles are back → `shot w10-marks-back`. If your tool cannot long-press:
  `. /tmp/bn-walter6-env.sh; O "clearmarks?undo"; LOG 2` and report its two `clearmarks: …` lines.
- 4h Long-press the camera icon in the toolbar (right of the share icon) → `shot w11-camera-menu`: two sections, "Paper
  Notes" with "Scan Paper Notes" and "Choose Photos", and "Board or Slides in a Talk" with "Take Photo (No Flash)",
  "Scan Board or Slides (May Flash)", "Choose Photos from a Talk" and the switch "Talk Mode: Always at the End" (off).
  Tap outside (don't switch Talk Mode on). Then tap the share icon → `shot w12-share-menu`: "Share Live (Link)", "This
  Page as PDF", "This Page as Image", "Everything as PDF"; no header "Gray ink is only visible to you", no "Send to
  Claude" / "Send to ChatGPT". Tap outside. If your tool cannot long-press, skip the camera menu and say so.
- 4i Paper notes (sample photos instead of the camera):
  `. /tmp/bn-walter6-env.sh; O "photos?n=1"; sleep 3; shot w13-paper-prompt; LOG 2`
  → `photos: 1 Zettel` and `Fotos-Debug: 1 Fotos bereit (… KB), warte auf die Stelle`. Screenshot: the prompt "Tap
  where the text from the photo should go" with only "Cancel" (no "At the End").
  `. /tmp/bn-walter6-env.sh; O photoend; LOG 1` → `photoend: Fotos von Zetteln, kein „At the End“` (the prompt stays).
  `. /tmp/bn-walter6-env.sh; O "phototap?page=0&x=100&y=300"; sleep 2; LOG 1; ASKS | tail -1`
  → `phototap: Seite 0, 100, 300` (no "(Vortrag)"); the newest ask `fotos | quick | open` (or claimed) with `-` in the
  talk column.
- 4j Photos from a talk:
  `. /tmp/bn-walter6-env.sh; O "photos?n=1&board"; sleep 3; shot w14-talk-prompt; LOG 2`
  → `photos: 1 Tafelfotos (Vortrag)` and `Fotos-Debug: 1 Fotos bereit …`. Screenshot: "Tap where the content of the
  photo should go" with "At the End" and "Cancel".
  `. /tmp/bn-walter6-env.sh; O photoend; sleep 1; shot w15-talk-sent; LOG 1; ASKS | tail -1`
  → `photoend: ans Ende`; the newest ask `fotos | quick | …` with `ende` in the talk column. Screenshot: next to the
  camera a small number (photo jobs in progress), if they are still running.
  `. /tmp/bn-walter6-env.sh; WAIT; ASKS` → both photo asks answered.

## 5. Mathias' edition (same Debug app, without the override)

```sh
. /tmp/bn-walter6-env.sh
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
xcrun simctl launch $SIM de.beiglboeck.notizbuch
```

- 5a `. /tmp/bn-walter6-env.sh; sleep 3; O "open?id=$DOC"; sleep 2; O menu; shot m01-mathias-doc; LOG 1` → expected
  exactly `menu: LaTeX-Dokument: Speak | Typeset + Space | Edit− Edit Edit+ | Undo Edit | Suggestion− Suggestion
  Suggestion+ | Annotate− Annotate Annotate+ | Ask− Ask Ask+` (the photo jobs of 4i/4j count as undoable edits, so
  "Undo Edit" is there).
- 5b `. /tmp/bn-walter6-env.sh; O "tool?mode=lasso&edit"; O "spotlasso?page=1&x=120&y=300&w=200&h=80"; sleep 2; O spot; shot m02-mathias-spot; LOG 3`
  (same spot as 4f) → `Liste ohne Striche bei …: Speak ‖ Ask− | Ask | Ask+`. Tap an empty spot,
  `. /tmp/bn-walter6-env.sh; O "tool?mode=pen"`.
- 5c Long-press the camera icon → `shot m03-mathias-camera`: no sections, "Take Photo (No Flash)", "Scan Board or
  Slides (May Flash)", "Choose Photos", "Talk Mode: Always at the End"; no "Scan Paper Notes". Tap outside (skip if your
  tool cannot long-press).
- 5d `. /tmp/bn-walter6-env.sh; O "photos?n=1"; sleep 3; shot m04-mathias-photo-prompt; LOG 2; O "photos?cancel"; LOG 1; O close`
  → `photos: 1 Zettel (Vortrag)` (in his app all photos are from a talk), the prompt "Tap where the content of the
  photo should go" with "At the End" and "Cancel"; then `photos: abgebrochen`.

## 6. Archive for TestFlight (must; uploads nothing)

```sh
. /tmp/bn-walter6-env.sh
cd $N && BN_NUMBER=$NUM ./build-walter.sh archive > $W/archive.log 2>&1; echo "exit $?"
X=$N/build-walter/Notizbuch-Walter.xcarchive; A=$X/Products/Applications/Notizbuch.app/Info.plist
plutil -extract ApplicationProperties.CFBundleShortVersionString raw $X/Info.plist   # 1.294
plutil -extract ApplicationProperties.CFBundleVersion raw $X/Info.plist              # $NUM
plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.0 raw $A                       # notizbuch-walter
plutil -extract CFBundleIcons~ipad.CFBundlePrimaryIcon.CFBundleIconName raw $A       # AppIconWalter
plutil -extract BNEdition raw $A                                                     # walter
# the texts iOS shows when the microphone, speech recognition and camera are used for the first time
plutil -extract NSMicrophoneUsageDescription raw $A
plutil -extract NSSpeechRecognitionUsageDescription raw $A
plutil -extract NSCameraUsageDescription raw $A
cp -R $X $OUT/ && cp $W/*.log $OUT/
```

Expected: exit 0, the five values in the comments, and three English sentences (none missing; since build 403 the
camera one names "paper notes, boards and slides"). Keep `$W`: step 10 uploads from `$N`.

## 7. Report

FETCH_HEAD, `$NUM`, the three build results with every `error:` line, each of 4a–5d (✓ or what differs, with the
screenshot names and the lines asked for), whether your tool could tap and long-press, the archive result with the
eight values, and the path of `$W`. Look at the screenshots w02-running (or w02b), w03-list, w06-empty-spot,
w07-voice-field, w11-camera-menu, w13-paper-prompt and w14-talk-prompt yourself (Read tool) and describe them.

## 8. If something fails

Don't fix code. Report what you saw (screenshot, the app.log lines around it, `tail -40 $TMP/helfer.out`, `ASKS`).

## 9. Cleanup

```sh
. /tmp/bn-walter6-env.sh
kill $(cat $W/sim-helfer.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
pkill -f "persist-to $W/persist"; sleep 2
for pid in $(lsof -tiTCP:8795 -sTCP:LISTEN); do kill $pid; done; sleep 1
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty now
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"   # its settings as before
cp $W/app.log $W/sim-helfer.err $OUT/ 2>/dev/null; cp -R $W/shots $OUT/
cp $TMP/helfer.out $OUT/ 2>/dev/null
[ -f $W/walter-vorher ] || xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter   # only Walter's, if step 1 added it
```

Leave `de.beiglboeck.notizbuch` installed and the simulator booted as it was. `$TMP` can go after the report; keep `$W`
and `/tmp/bn-walter6-env.sh` until step 10 is done.

## 10. Upload (only after Mathias writes in the thread, in his own words, that it may go up)

```sh
. /tmp/bn-walter6-env.sh      # if it is gone: W=<the path from the report>; N=$W/native/Notizbuch; OUT=…/walter-testflight-<NUM>
cd $N && ./build-walter.sh upload > $W/upload.log 2>&1; echo "exit $?"; tail -5 $W/upload.log
cp $W/upload.log $OUT/
```

Xcode on the Pro must have Mathias' Apple account; if the upload fails with code 70, stop and report. Keychain prompts
(codesign) are Mathias' to confirm on the Pro; never click dialogs. The group "Intern" gets the build by itself (Mathias
tests first); for Walter it has to be added to the group "Walter" in App Store Connect afterwards, only after Mathias
says so.
