# RC round on the MacBook Pro: Ask by voice (and the countdown, in one app)

Branch `claude/project-thread-xjyzgf` (commit given in the job, or newer). It contains the countdown branch
`claude/project-thread-djxrqx` (merged at 1fafcaf), so this one app carries both features.

Mathias' wish (19.12.): ask Claude by voice — lasso a spot, talk, the iPad turns it into text on the device (German or
English), and it goes out as a normal Ask/Edit/Annotate with the spot. Plus: "is there a way to also lasso an empty spot
(or with just the pdf's text) so that one doesn't need to paint something in order to start the speech mode".

- Lasso around ink: the usual list, with a blue microphone ("Speak") as its first entry.
- Lasso around NO ink (an empty spot, or only printed PDF text): a short list `Speak | Ask− Ask Ask+`, and the spot gets
  a pink dashed outline. Ask without words explains the spot (like the ∞); on an empty notebook spot it refuses with a
  hint.
- Speak opens the voice field next to the spot: microphone (red while listening), status, DE|EN, ↺ (start over),
  ✕, the recognized text (sure part black, unsure rest gray), then Claude's entries (Edit/Suggestion in LaTeX documents,
  Annotate, Ask, each with −/+). While it is open a new lasso only moves the spot (no menu). Choosing an entry sends the
  words with the spot (`gesprochen` on the server; the words are also printed above the spot in the question image).
  Empty words are never sent. Not in Walter's app.
- The simulator has no usable speech recognizer, so this round uses `debug/voice?script=1`: no microphone, the text
  comes from `debug/voice?say=…`. The real microphone and recognizer are only testable on the iPad.

## Rules

All rules of `test/undo/rc-runde.md` apply unchanged (read its "Rules" section from the same commit): only the MacBook
Pro; only simulator `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` by UDID; load check in the live helper's `helfer.log` first
(read only); wait while another session's xcodebuild/simctl runs; never touch the live helper, real project folders,
iCloud Drive, the real server or `Sascha/notizbuch-zugang.txt`; never uninstall `de.beiglboeck.notizbuch`; no installs
on real devices, no devicectl, no archive or upload, no code changes of your own; never answer keychain or
"SimulatorTrampoline" dialogs; `caffeinate` during the round. Never hand simctl a file under `~/Documents`.

Shell variables don't carry over between commands: step 0 writes them (and helper functions) to
`/tmp/bn-sprache-env.sh`; every later block starts with `. /tmp/bn-sprache-env.sh`. Builds take minutes: long timeout
(10 min) or run them in the background and wait.

## 0. Setup

```sh
S=~/Documents/ClaudeCode/Sascha
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-xjyzgf
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM
COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)
DATE=$(TZ=Europe/Vienna date -r $(git -C $REPO log -1 --format=%ct FETCH_HEAD) '+%d.%m.%Y %H:%M')
W=$(mktemp -d /tmp/bn-sprache-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
printf 'W=%s\nNUM=%s\nCOMMIT=%s\nDATE="%s"\n' "$W" "$NUM" "$COMMIT" "$DATE" > /tmp/bn-sprache-env.sh
cat >> /tmp/bn-sprache-env.sh <<'ENVEOF'
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/sprache-$NUM
H="Authorization: Bearer testkey"
T=http://127.0.0.1:8797            # throwaway server for the test (step 2)
B=http://127.0.0.1:8798            # throwaway server for the app (step 3)
SERVE() { D=$(mktemp -d $W/persist-$1-XXXX); (cd $N/server && PATH=$NODEBIN:$PATH exec $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port $1 --inspector-port $(($1 + 1440)) --var SECRET:testkey --persist-to $D) > $D.log 2>&1 &
  for i in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' -H "$H" http://127.0.0.1:$1/api/library)" = 200 ] && { echo "server $1 ok"; return 0; }; sleep 2; done; echo "server $1 not up, see $D.log"; return 1; }
UNSERVE() { pkill -f "persist-to $W/"; sleep 2; for p in 8797 8798; do for pid in $(lsof -tiTCP:$p -sTCP:LISTEN); do kill $pid; done; done; sleep 1; lsof -iTCP:8797 -sTCP:LISTEN; lsof -iTCP:8798 -sTCP:LISTEN; echo "ports checked"; }
O() { xcrun simctl openurl $SIM "notizbuch://debug/$1"; sleep 1.5; }
Z() { (cd $N && BASE=$B KEY=testkey $NODEBIN/node test/sprache/szenario.mjs "$@"); }
shot() { xcrun simctl io $SIM screenshot $W/shots/$1.png > /dev/null 2>&1 && echo "screenshot $1.png"; }
# the newest lines about this feature (field, lists, asks of the open document, countdown)
LOG() { grep -E "Sprache|Liste ohne Striche|spot:|spotlasso:|menu:|Stand:|Countdown-Debug|lassoall:" $W/app.log | tail -${1:-3} | sed -E 's/^.*Notizbuch\[[^]]*\] //'; }
ENVEOF
. /tmp/bn-sprache-env.sh
mkdir -p $OUT $W/shots $W/bilder
caffeinate -dimsu > /dev/null 2>&1 & echo $! > $W/caffeinate.pid
xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch.walter >/dev/null 2>&1 && echo walter-da > $W/walter-vorher
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
echo "W=$W N=$N OUT=$OUT NODEBIN=$NODEBIN COMMIT=$COMMIT DATE=$DATE"
```

## 1. Builds (must)

```sh
. /tmp/bn-sprache-env.sh; cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug \
  -destination "id=$SIM" -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
```
```sh
. /tmp/bn-sprache-env.sh; cd $N && BN_NUMBER=$NUM ./build-walter.sh simulator $SIM > $W/build-walter-sim.log 2>&1; echo "exit $?"
```
```sh
. /tmp/bn-sprache-env.sh; cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release \
  -destination "generic/platform=iOS Simulator" -derivedDataPath $W/dd-release ARCHS=arm64 CODE_SIGNING_ALLOWED=NO \
  build > $W/build-release.log 2>&1; echo "exit $?"
```
```sh
. /tmp/bn-sprache-env.sh; grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log $W/build-release.log \
  | grep -E "SpeechEngines|VoiceInput|VoicePanel|InkCanvasView|CanvasController|AskOverlay|AnswerCard|SyncEngine|Ask\.swift|ClaudeCountdown|StatusLine|EditorView" | sort -u
```

Expected: all three exit 0. Report every `error:` line verbatim with the file and line (and the listed warnings). If a
build fails: stop here, do step 5 (cleanup), report the errors. Don't fix code.

## 2. The server test on macOS (fresh server on port 8797)

```sh
. /tmp/bn-sprache-env.sh
lsof -iTCP:8797 -sTCP:LISTEN; lsof -iTCP:8798 -sTCP:LISTEN     # both must print nothing (else: report, don't kill)
SERVE 8797 && (cd $N/server && BASE=$T KEY=testkey $NODEBIN/node test/gesprochen.mjs > $W/server-gesprochen.log 2>&1; echo "exit $?"); tail -1 $W/server-gesprochen.log
UNSERVE
```

Expected `26 ok, 0 fehlgeschlagen`. Report FAIL lines verbatim.

## 3. The app on a fresh server (port 8798)

```sh
. /tmp/bn-sprache-env.sh
SERVE 8798
pgrep -fl xcodebuild; pgrep -fl simctl         # another session's? then wait (rules)
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null; ls $W/prefs-backup.plist
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Sprache" OR eventMessage CONTAINS "InkCanvasView:")' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
# the data container can move with an install: determine it again AFTER installing
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data); echo "$C" > $W/container
cp $N/test/links.pdf "$C/Documents/sprache-test.pdf"     # printed text for 3e
xcrun simctl terminate $SIM de.beiglboeck.notizbuch 2>/dev/null
xcrun simctl launch $SIM de.beiglboeck.notizbuch
sleep 3; xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"
```

Tap Open (if iOS asks) and Apply. Then `. /tmp/bn-sprache-env.sh; O "settings?close"; O new; O "tool?mode=lasso&edit"`
(a new notebook, lasso tool). Screenshots are whole screens; describe what you see near the spot. Text in `say=` is percent-encoded
(spaces `%20`): pass the URLs exactly as written. `LOG n` prints the
newest n lines about the feature; report them verbatim. The simulator must be in portrait.

- 3a Menu entries: `. /tmp/bn-sprache-env.sh; O menu; LOG 1`
  → `menu: kein LaTeX-Dokument: Speak | Annotate− Annotate Annotate+ | Ask− Ask Ask+`.
- 3b Lasso around an empty spot:
  `. /tmp/bn-sprache-env.sh; O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; O spot; shot s01-liste-leer; LOG 4`
  → `spotlasso: … 0 Striche darin`, `InkCanvasView: Liste ohne Striche bei …: Speak ‖ Ask− | Ask | Ask+` and
  `spot: Liste bei …: Speak Ask− Ask Ask+`. Screenshot: a short list (blue microphone, Ask−, Ask, Ask+) next to a pink
  dashed outline of the rectangle.
- 3c Ask without words on an empty notebook spot (must refuse):
  `. /tmp/bn-sprache-env.sh; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Ask"; sleep 0.5; shot s02-nichts-drin; sleep 3; LOG 2; Z stand`
  → `spot: Ask gewählt`; the screenshot shows the hint "There is nothing in the lasso – tap Speak and say what you
  mean" (since 398: "tap the microphone"); the list and the outline are gone; `Server: 0 Fragen`.
- 3d The voice field (scripted, no microphone):
  `. /tmp/bn-sprache-env.sh; O "voice?script=1"; O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; O "spot?choose=Speak"; sleep 1; shot s03-feld; LOG 4`
  → `Sprache: Feld auf, Feld bei …, Status „Listening – just talk“, Text „“, Sprache de, Phase listening, Einträge
  Annotate− Annotate Annotate+ Ask− Ask Ask+` (the `Sprache-Debug: state:` lines say the same). Screenshot: the field
  beside the outline: red microphone, "Listening – just talk", DE|EN with DE selected, ↺, ✕, the gray placeholder
  "Say your question, or what Claude should write here. Then tap Ask or Annotate below.", then Annotate−…Ask+.
  - Live text: `. /tmp/bn-sprache-env.sh; O "voice?say=Was%20bedeutet%20dieser%20Teil%20der%20Seite&pending=genau"; shot s04-text; LOG 1`
    → `Text „Was bedeutet dieser Teil der Seite genau“`; screenshot: the first part black, "genau" gray.
  - Language: `. /tmp/bn-sprache-env.sh; O "voice?lang=en"; shot s05-en; LOG 1; O "voice?lang=de"; LOG 1`
    → `Sprache en` (EN selected in the screenshot), then `Sprache de`.
  - Pause: `. /tmp/bn-sprache-env.sh; O "voice?pause"; shot s06-pause; LOG 1; O "voice?resume"; LOG 1`
    → `Status „Paused – tap the microphone to go on“ … Phase paused` (gray crossed-out microphone), then
    `Phase listening`.
  - A new lasso while it is open only moves the spot:
    `. /tmp/bn-sprache-env.sh; O "spotlasso?x=150&y=620&w=240&h=100"; sleep 2; O spot; O voice; shot s07-neue-stelle; LOG 4`
    → `Sprache: neue Stelle …`, `spot: keine Liste offen`, the field (with the same text) next to the new outline.
  - Start over and send:
    `. /tmp/bn-sprache-env.sh; O "voice?again"; LOG 1; O "voice?say=Bitte%20erkl%C3%A4re%20mir%20den%20Unterschied%20zwischen%20Martingal%20und%20Submartingal."; O "voice?choose=Ask"; sleep 0.5; shot s08-gesendet; sleep 3; O state; LOG 5; Z stand`
    → after `again`: `Text „“`; then `Sprache: fertig erkannt, 70 Zeichen, ask quick` and a `Sprache-Debug: state:`
    line (`…, sendet` or `kein Feld`, both fine); screenshot: hint "Question sent to Claude", the field and outline gone, a
    bubble at the spot; the `Stand:` line has the ask with `gesprochen „Bitte erkläre mir …“`; `Z stand`: one ask
    `open ask quick Seite 0 gesprochen „Bitte erkläre mir den Unterschied …“`.
  - The images Claude gets: `. /tmp/bn-sprache-env.sh; Z bilder $W/bilder`, then LOOK at both pictures (Read tool) and
    describe them: the question image should show the spoken words in „…“ printed on top, the empty spot below with a
    pink frame; the page image the whole page with the lasso drawn.
  - The countdown sees the question too (no helper, so "Mac offline"):
    `. /tmp/bn-sprache-env.sh; sleep 2; O countdown; sleep 1; shot s09-countdown; LOG 1`
    → `Countdown-Debug: offen 1, … Mac offline …`; the top line shows the computer symbol and "Mac offline".
- 3e Nothing said → nothing sent, the field stays:
  `. /tmp/bn-sprache-env.sh; O "spotlasso?x=120&y=300&w=260&h=110"; sleep 2; O "spot?choose=Speak"; sleep 1; O "voice?choose=Ask"; sleep 0.5; shot s10-leer; sleep 2; O voice; LOG 4; Z stand`
  → `Sprache: fertig erkannt, 0 Zeichen …`, the hint "Nothing was understood – please say it again", afterwards
  `Phase listening`, `Text „“` (field still open); still one ask on the server.
  Then `. /tmp/bn-sprache-env.sh; O "voice?cancel"; shot s11-zu; LOG 1` → `kein Feld`, the outline is gone.
- 3f Lasso around ink: `. /tmp/bn-sprache-env.sh; O "fingerlasso?ink"; O lassoall; sleep 2; O spot; shot s12-liste-tinte; LOG 3`
  → `lassoall: … Striche`, then `spot: Liste bei …: Speak …` — `Speak` is the FIRST entry; Annotate−…Ask+ and
  PencilKit's entries (Cut, Copy, …) follow as before. Screenshot: the selection list with the blue microphone at its
  start.
  `. /tmp/bn-sprache-env.sh; O "spot?choose=Speak"; sleep 1; O "voice?say=Mach%20daraus%20eine%20saubere%20Liste"; O "voice?choose=Annotate"; sleep 4; O state; LOG 4; Z stand; O "fingerlasso?off"`
  → `fertig erkannt, 30 Zeichen, write quick`; `Z stand` lists a second ask `write quick … gesprochen „Mach daraus eine
  saubere Liste“`.
- 3g Printed PDF text: `. /tmp/bn-sprache-env.sh; O close; sleep 2; O "import?file=sprache-test.pdf"; sleep 3; O "tool?mode=lasso&edit"; shot s13-pdf`
  (a PDF "Links-Test" opens; if not, say so and skip 3g). Then around the printed title:
  `. /tmp/bn-sprache-env.sh; O "spotlasso?x=70&y=40&w=330&h=90"; sleep 2; O spot; shot s14-liste-pdf; LOG 3`
  → `0 Striche darin`, the short list `Speak Ask− Ask Ask+` beside the outline around "Links-Test".
  `. /tmp/bn-sprache-env.sh; xcrun simctl openurl $SIM "notizbuch://debug/spot?choose=Ask"; sleep 0.5; shot s15-pdf-ask; sleep 4; O state; LOG 2; Z stand; Z bilder $W/bilder`
  → hint "Question sent to Claude"; a third ask `ask quick … gesprochen -` on the PDF document. Look at its question
  image: on top the fixed question "Was bedeutet die Stelle im pinken Rahmen? …", below the printed "Links-Test" in a
  pink frame. Describe it.
  `. /tmp/bn-sprache-env.sh; O "spotlasso?x=70&y=40&w=330&h=90"; sleep 2; O "spot?choose=Speak"; sleep 1; O "voice?lang=en"; O "voice?say=Explain%20what%20this%20heading%20is%20for"; O "voice?choose=Ask+"; sleep 4; LOG 3; Z stand`
  → `fertig erkannt, 32 Zeichen, ask thorough`; a fourth ask `ask thorough … gesprochen „Explain what this heading is
  for“`. (EN stays chosen for the next field; cleanup removes that setting.)
- 3h Answers with the spoken words in the card: `. /tmp/bn-sprache-env.sh; Z antworten; sleep 6; O "card?ask=last"; sleep 2; shot s16-karte; LOG 2`
  → `beantwortet 200` for each open ask; the card of the PDF's last ask shows, under its header, a line with a blue
  microphone and „Explain what this heading is for“, then the answer "Test answer from the stand-in helper. You said:
  …". (If the card shows an ask without words, try `O "card?ask=first"` and say which one you saw.)

## 4. Package for the devices (only if 1 and 3 passed; Release, signed, NOT installed)

Load check first. Then:

```sh
. /tmp/bn-sprache-env.sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release -destination 'generic/platform=iOS' \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=R5W5PMUZKF CODE_SIGN_STYLE=Automatic \
  PRODUCT_BUNDLE_IDENTIFIER=de.beiglboeck.notizbuch.R5W5PMUZKF MARKETING_VERSION=$NUM CURRENT_PROJECT_VERSION=$NUM \
  SYMROOT=$W/rel build > $W/build-device.log 2>&1; echo "exit $?"
APP=$W/rel/Release-iphoneos/Notizbuch.app
# Version and commit into the Info.plist (never into the entitlements), then re-sign with the SAME identity and the
# UNCHANGED entitlements
codesign -d --entitlements - --xml "$APP" > $W/ent.plist 2>/dev/null || codesign -d --entitlements :- "$APP" > $W/ent.plist
plutil -lint $W/ent.plist
codesign -d --extract-certificates=$W/cert "$APP" && SHA=$(shasum -a 1 $W/cert0 | awk '{print toupper($1)}')
security find-identity -v -p codesigning | grep -c "$SHA"     # must be 1
plutil -insert BNCommit -string "$COMMIT" "$APP/Info.plist"
plutil -insert BNDate -string "$DATE" "$APP/Info.plist"
codesign -f -s "$SHA" --entitlements $W/ent.plist "$APP"
codesign --verify --deep --strict "$APP"; echo "verify $?"
codesign -d --entitlements - "$APP" 2>&1 | grep -oE "application-identifier|team-identifier|get-task-allow|keychain-access-groups|[a-z.-]*icloud[a-z.-]*|aps-environment" | sort -u
for k in CFBundleIdentifier CFBundleShortVersionString BNCommit BNDate NSMicrophoneUsageDescription NSSpeechRecognitionUsageDescription; do echo "$k: $(plutil -extract $k raw "$APP/Info.plist")"; done
security cms -D -i "$APP/embedded.mobileprovision" > $W/prov.plist && plutil -extract Name raw $W/prov.plist && plutil -extract UUID raw $W/prov.plist && plutil -extract ProvisionedDevices json -o - $W/prov.plist
PK=$S/notizbuch-patches/sprache-countdown-$NUM && mkdir -p $PK
(cd $W/rel/Release-iphoneos && ditto -c -k --keepParent Notizbuch.app $PK/Notizbuch-$NUM.zip)
shasum -a 256 $PK/Notizbuch-$NUM.zip
# the install script of the last package knows all four devices (pro, mini, iphone, alt); only the number changes
V=$S/notizbuch-patches/marken-grau-386/ipad-installieren.sh
grep -c 386 $V                                  # report the count
sed -e "s/marken-grau-386/sprache-countdown-$NUM/g" -e "s/386/$NUM/g" $V > $PK/ipad-installieren.sh
grep -c 386 $PK/ipad-installieren.sh            # must be 0
diff $V $PK/ipad-installieren.sh                # only lines with the number or the package name may differ
zsh -n $PK/ipad-installieren.sh; echo "syntax $?"
ls -la $PK
```

Report: exit codes, verify, the entitlement keys found, the Info.plist values, the profile name, UUID and its device
UDIDs, the sha256, the diff, the package listing. If the Release build or signing fails: report verbatim, don't try
other ways. No install on any device: that happens later from the MacBook Air, only after Mathias says so.

## 5. Cleanup (always, also after a failure)

```sh
. /tmp/bn-sprache-env.sh
kill $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
UNSERVE                                        # the two lsof lines must print nothing
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(cat $W/container 2>/dev/null || xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
rm -f "$C/Documents/sprache-test.pdf"
[ -f $W/prefs-backup.plist ] && cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" && echo "settings restored"
plutil -remove sprache.sprache "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" 2>/dev/null; true
[ -f $W/walter-vorher ] || xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter   # installed by this round only
cp $W/shots/*.png $W/bilder/* $W/app.log $W/server-gesprochen.log $W/persist-*.log $OUT/ 2>/dev/null
grep -hE "error:|warning:" $W/build-*.log > $OUT/build-meldungen.txt 2>/dev/null; ls $OUT
```

Leave `de.beiglboeck.notizbuch` installed (the new Debug build) and the simulator booted as it was. Keep `$PK`. `$W`
and `/tmp/bn-sprache-env.sh` can go after the report.

## 6. Report

FETCH_HEAD, `$NUM`, the three build results with every `error:` line, the last line of step 2, each of 3a–3h (✓ or
what differs, with the screenshot name and what it shows near the spot), the `LOG` lines and `Z` outputs verbatim, what
the question images show, step 4's results, and the path of `$OUT`. Write the same report to `$OUT/bericht.md`. If
something fails: don't fix code; report what you saw (screenshot, the app.log lines around it).
