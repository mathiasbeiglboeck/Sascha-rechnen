# RC round on the MacBook Pro: Walter's next update = Mathias' app without the extras (wish of 19.12.)

Branch `claude/project-thread-99xvsb` (the commit given in the job, or newer). Mathias, 19.12.: give Walter his own
app as the next update, skipping what Walter doesn't need or what is too complicated, "like the annotating feature".
The branch is Mathias' app 398 (`claude/project-thread-xjyzgf` 06b7af2) plus one change for Walter's edition:

- Walter's lasso list loses Annotate and Annotate+ and gains "Undo Edit" (only when the document has an edit to undo).
  In LaTeX documents: Typeset, + Space ‖ Edit, Edit+ ‖ Undo Edit ‖ Ask, Ask+ ‖ scissors, copy, trash.
- Everything else Walter gets from 398 without code of its own: the lasso list always with short names (fix of 16.12.,
  build 348 never reached him), ↶ "Undo This Edit" in the card, "Remove Claude's Marks" (long press on the eraser), the
  library sync fix.
- Still not in Walter's edition (code unchanged, checked here): the microphone (Speak) and the list for a lasso around an
  empty spot, the countdown, talk mode (his camera stays "Scan Paper Notes" / "Choose Photos"), Suggestion, the −
  level, the gray-ink header and "Send to Claude/ChatGPT" in the share menu.
- Mathias' edition is unchanged (step 5).

Everything runs against a throwaway local server (wrangler dev) and the test helper of the undo round
(`test/undo/undo-sim-helfer.mjs`, project "Seminar", fake Claude). Nothing touches the real server, the live helper,
real folders or iCloud. Fingers can't write in the iPad simulator; debug links draw (`debug/strike`, `fingerlasso?ink`).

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
- Keep the Mac awake for the round: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`. Report only hosts/ports of servers, never keys.
- No upload and no change in App Store Connect in this round. Uploading is step 10 and only after Mathias writes it in
  the thread in his own words.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-99xvsb
git -C $REPO rev-parse FETCH_HEAD  # report it
git -C $REPO show FETCH_HEAD:native/Notizbuch/test/walter/rc-runde-6.md > /dev/null && echo "round file there"
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM   # build number, must be > 398
W=$(mktemp -d /tmp/bn-walter6-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/walter-testflight-$NUM && mkdir -p $OUT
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
  | grep -E "CanvasController|Edition" | sort -u
```

Expected: all three exit 0. Report every `error:` line verbatim (and the listed warnings). If a build fails: stop, do
step 9, report.

## 2. Local server and the test helper

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
echo $! > $W/wrangler.pid
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"
# wait (max 2 min) until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
cd $N && BASE=$B KEY=testkey DELAY=8 $NODEBIN/node test/undo/undo-sim-helfer.mjs > $W/sim-helfer.json 2> $W/sim-helfer.err &
echo $! > $W/sim-helfer.pid
# wait (max 4 min) until $W/sim-helfer.json has a line, then:
J() { $NODEBIN/node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").split("\n")[0])[process.argv[2]])' $W/sim-helfer.json $1; }
DOC=$(J doc); TMP=$(J tmp); PROJ=$(J proj); echo $DOC $TMP
# the asks of the document, oldest first: id | mode | status | undo | undone | first line of the answer
ASKS() { curl -s -H "$H" $B/api/doc/$DOC/asks | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const a of JSON.parse(s).asks.sort((x,y)=>x.created-y.created))console.log([a.id,a.mode,a.status,a.undo||"-",a.undone?"undone":"-",(a.answer||"").split("\n")[0].slice(0,120)].join(" | "))})'; }
# wait until no ask is open, claimed or local (max 3 min), then 5 s more for the app to load the new PDF
WAIT() { for i in $(seq 1 90); do ASKS | grep -qE "\| (open|claimed|local) \|" || { sleep 5; return 0; }; sleep 2; done; echo "still waiting"; }
SRC() { grep -nE "^(Paragraph|Revised) (3|7) " $PROJ/main.tex | cut -c1-40; }
```

## 3. Mathias' Debug app as Walter's edition (debug links only reach this app)

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "InkCanvasView")' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
xcrun simctl terminate $SIM de.beiglboeck.notizbuch 2>/dev/null
xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter
xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"
O() { xcrun simctl openurl $SIM "notizbuch://debug/$1"; sleep 1.5; }
```

Tap Open (if iOS asks) and Apply; close the settings with `O "settings?close"`. Below, `O X` opens
`notizbuch://debug/X`. "Report the lines" means the app.log lines named in the step, verbatim.

## 4. Walter's edition

- 4a `O "folder?name=Seminar"`, then `O "open?id=$DOC"` (if app.log says "open: kein Dokument": `O docs` and take the
  id of "main" in Seminar from app.log) → screenshot `w01-doc`. `O menu` → report the `menu: …` line. Expected exactly:
  `menu: LaTeX-Dokument: Typeset + Space | Edit Edit+ | Ask Ask+` (no Speak, no Suggestion, no Annotate, nothing
  with −, no Undo Edit yet).
- 4b `O "strike?text=Paragraph%203%20recalls&ask=write"` → app.log `strike: … gefragt (write)`. Right away (the fake
  Claude needs 8 s) screenshot `w02-running`: the top row shows clock, date, Wi-Fi and battery, and NO countdown left
  of Wi-Fi. `WAIT; ASKS; SRC` → one ask `write | answered`; line 9 starts with "Revised 3 recalls".
- 4c `O menu` → expected exactly: `menu: LaTeX-Dokument: Typeset + Space | Edit Edit+ | Undo Edit | Ask Ask+`. Then
  `O "tool?mode=lasso&edit"`, `O "fingerlasso?ink"`, `O lassoall` → wait 2 s → screenshot `w03-list`. Expected: the
  app's own list opens by itself below the probe ink with exactly Typeset, + Space, Edit, Edit+, Undo Edit, Ask, Ask+
  (short words) and the symbols scissors, copy, trash; no microphone, no Annotate, no Suggestion, no −, no arrow to page
  on. Report the „Menü mit allen Einträgen: …“ and „Menü nach dem Lasso: …“ lines.
- 4d Tap **Undo Edit** in the open list (if your tool can't tap it: `O "spot?choose=Undo%20Edit"` → app.log
  `spot: Undo Edit gewählt`). The card of the paragraph 3 edit opens: "Waiting for the Mac to undo the edit …" or
  "Undoing the edit …", then within about 20 s "↶ Undone …" → screenshot `w04-undone`. Close the card (tap outside).
  `SRC` → line 9 "Paragraph 3 recalls". `O menu` → no "Undo Edit" any more. `O "fingerlasso?off"`, `O "tool?mode=pen"`.
- 4e The card: `O "strike?text=Paragraph%207%20recalls&ask=write"`; `WAIT; ASKS; SRC` → line 17 "Revised 7 recalls".
  `O "card?ask=<id of this ask>"` → ↶ in the card's header → tap ↶ → "Undo This Edit" → "↶ Undone …" → screenshot
  `w05-card-undone`. Close the card. `SRC` → line 17 "Paragraph 7 recalls".
- 4f A lasso around an empty spot opens nothing in Walter's edition (in Mathias' it opens Speak | Ask− Ask Ask+):
  `O "tool?mode=lasso&edit"`, `O "spotlasso?page=1&x=120&y=300&w=200&h=80"` → app.log `spotlasso: Seite 1, …, 0 Striche
  darin` (if it says more than 0 strokes, try `y=600`) → `O spot` → expected `spot: keine Liste offen` → screenshot
  `w06-empty-spot` (no list, no microphone panel). Tap an empty spot, `O "tool?mode=pen"`.
- 4g Long-press the eraser button in the toolbar (about 1 s) → screenshot `w07-eraser-menu`: "Remove Claude's Notes"
  and "Remove Claude's Marks". Tap "Remove Claude's Marks" → flash "Removed 2 marks" and the two bubbles are gone →
  tap ↶ in the toolbar once → both bubbles back → screenshot `w08-marks-back`. If your tool cannot long-press:
  `O "clearmarks?undo"` instead and report its two `clearmarks: …` lines (2 removed, then Rückgängig with 2 to see).
- 4h Long-press the camera icon in the toolbar (right of the share icon) → screenshot `w09-camera-menu`: "Scan Paper
  Notes" and "Choose Photos" only (no "Take Photo (No Flash)", no "Talk Mode"). Tap outside. Then tap the share icon →
  screenshot `w10-share-menu`: "Share Live (Link)", "This Page as PDF", "This Page as Image", "Everything as PDF"; no
  header "Gray ink is only visible to you", no "Send to Claude" / "Send to ChatGPT". Tap outside. If your tool cannot
  long-press, skip the camera part and say so.

## 5. Mathias' edition (same Debug app, without the override)

```sh
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
xcrun simctl launch $SIM de.beiglboeck.notizbuch
```

- 5a `O "open?id=$DOC"`, `O menu` → expected exactly: `menu: LaTeX-Dokument: Speak | Typeset + Space | Edit− Edit
  Edit+ | Suggestion− Suggestion Suggestion+ | Annotate− Annotate Annotate+ | Ask− Ask Ask+` (both edits are undone, so
  no Undo Edit) → screenshot `m01-mathias-doc`.
- 5b `O "tool?mode=lasso&edit"`, `O "spotlasso?page=1&x=120&y=300&w=200&h=80"` (same spot as 4f), `O spot` → the
  list without strokes is open (Speak, Ask−, Ask, Ask+) → screenshot `m02-mathias-spot`. Tap an empty spot,
  `O "tool?mode=pen"`, `O close`.

## 6. Archive for TestFlight (must; uploads nothing)

```sh
cd $N && BN_NUMBER=$NUM ./build-walter.sh archive > $W/archive.log 2>&1; echo "exit $?"
X=$N/build-walter/Notizbuch-Walter.xcarchive
plutil -extract ApplicationProperties.CFBundleShortVersionString raw $X/Info.plist   # 1.294
plutil -extract ApplicationProperties.CFBundleVersion raw $X/Info.plist              # $NUM
plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.0 raw $X/Products/Applications/Notizbuch.app/Info.plist  # notizbuch-walter
plutil -extract CFBundleIcons~ipad.CFBundlePrimaryIcon.CFBundleIconName raw $X/Products/Applications/Notizbuch.app/Info.plist  # AppIconWalter
plutil -extract BNEdition raw $X/Products/Applications/Notizbuch.app/Info.plist      # walter
cp -R $X $OUT/ && cp $W/*.log $OUT/
```

Keep `$W`: step 10 uploads from `$N`.

## 7. Report

FETCH_HEAD, `$NUM`, the three build results with every `error:` line, each of 4a–5b (✓ or what differs, with the
screenshot name and the lines asked for), whether your tool could tap and long-press, the archive result with the five
values, and the path of `$W`.

## 8. If something fails

Don't fix code. Report what you saw (screenshot, the app.log lines around it, `tail -40 $TMP/helfer.out`, `ASKS`).

## 9. Cleanup

```sh
kill $(cat $W/sim-helfer.pid) $(cat $W/wrangler.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty now
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"   # its settings as before
cp $W/app.log $W/sim-helfer.err $OUT/ 2>/dev/null
cp $TMP/helfer.out $OUT/ 2>/dev/null
[ -f $W/walter-vorher ] || xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter   # only Walter's, if step 1 added it
```

Leave `de.beiglboeck.notizbuch` installed and the simulator booted as it was. `$TMP` can go after the report; keep `$W`
until step 10 is done.

## 10. Upload (only after Mathias writes in the thread, in his own words, that it may go up)

```sh
cd $N && ./build-walter.sh upload > $W/upload.log 2>&1; echo "exit $?"; tail -5 $W/upload.log
cp $W/upload.log $OUT/
```

Xcode on the Pro must have Mathias' Apple account (it was signed out again on 16.12.); if the upload fails with code 70,
stop and report. Keychain prompts (codesign) are Mathias' to confirm on the Pro; never click dialogs. The group
"Intern" gets the build by itself (Mathias tests first); for Walter it has to be added to the group "Walter" in App
Store Connect afterwards, only after Mathias says so.
