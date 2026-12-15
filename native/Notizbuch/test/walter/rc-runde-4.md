# RC round on the MacBook Pro: Walter's app, wishes of 15.12. (Pencil Pro, gaps during a job, photos of paper notes)

Branch `claude/project-thread-ti8c3h` (commit `2e718a2` or newer: it holds the test helper and this file). Changes for Walter's edition since build 299:

- Squeezing the Apple Pencil Pro switches lasso ↔ pen (double tap stays the eraser); the lasso menu opens by itself
  BELOW the selection (above only if there is no room).
- Helper: while Claude works on an Ask or Edit in a LaTeX project, a gap (lasso line downwards) opens within seconds:
  the helper restacks the A4 pages without LaTeX instead of waiting for the job.
- Photos of paper notes: in a LaTeX document a camera in the toolbar (tap: the system's document scanner, long press:
  also "Choose Photos"); after the photos Walter taps where the text should go, and the project's Claude types it into
  the .tex. In a project folder: "New LaTeX Document from Photos" (camera icon): name, photos, then Claude writes the
  document. Server and helper parts are new too.

Everything runs against a throwaway local server (wrangler dev) and a test helper with the fake Claude. Nothing touches
the real server, the live helper, real folders or iCloud. The camera itself can't run in the simulator (no camera
there: the app shows the photo picker instead); debug links feed two sample sheets instead.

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
  servers or dialogs that aren't from this round.
- Never uninstall `de.beiglboeck.notizbuch` (it holds other threads' test library). Its sync settings are backed up in
  step 3 and restored in step 11. The Walter app (`de.beiglboeck.notizbuch.walter`) is installed by this round only and
  uninstalled at its end.
- Keep the Mac awake for the round: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`. Report only hosts/ports of servers, never keys.
- No upload and no change in App Store Connect in this round. Uploading is step 12 and only after Mathias writes "ja"
  in the thread.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-ti8c3h
git -C $REPO rev-parse FETCH_HEAD  # report it; must be 2e718a2… or newer
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM   # build number, must be > 299
W=$(mktemp -d /tmp/bn-walter4-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/walter-testflight-$NUM && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
```

## 1. Builds (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
cd $N && BN_NUMBER=$NUM ./build-walter.sh simulator $SIM > $W/build-walter-sim.log 2>&1; echo "exit $?"
grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log \
  | grep -E "PaperPhotos|CanvasController|EditorView|LibraryView|SyncEngine|Ask\.swift|AnswerCard|InkCanvasView" | sort -u
A=$N/build-walter/sim/Build/Products/Debug-iphonesimulator/Notizbuch.app
for K in CFBundleURLTypes.0.CFBundleURLSchemes.0 CFBundleShortVersionString CFBundleVersion BNEdition NSCameraUsageDescription; do
  printf '%s = ' $K; plutil -extract $K raw "$A/Info.plist" 2>&1; done
```

Expected: both exit 0. Walter's app: scheme `notizbuch-walter`, version `1.294`, build `$NUM`, BNEdition `walter`,
NSCameraUsageDescription "The camera photographs paper notes so that Claude can type their text into your
documents.". Report every `error:` line verbatim (and the listed warnings). If a build fails: stop, do step 11, report.

## 2. Local server, helper tests, test helper

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
echo $! > $W/wrangler.pid
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"
# wait (max 2 min) until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
```

2a Helper tests on macOS (real LaTeX, fake Claude, all in temp folders), BEFORE the test helper starts:

```sh
cd $N && BASE=$B KEY=testkey $NODEBIN/node claude-fragen/test/fotos-test.mjs > $W/fotos-test.log 2>&1; echo "exit $?"; tail -3 $W/fotos-test.log
cd $N && $NODEBIN/node claude-fragen/test/latex-a4-test.mjs > $W/latex-a4-test.log 2>&1; echo "exit $?"; tail -2 $W/latex-a4-test.log
```

Expected: `29 passed, 0 failed` and `120 bestanden, 0 fehlgeschlagen` (cloud results). Report FAIL lines verbatim.

2b The test helper for the simulator (iCloud project folder "Thesis" with `main.tex`; the fake Claude needs 20 s per
job, types a fixed paragraph "FROMPHOTO: Lemma. …" for photos, and writes a fixed text into a new document "Notes from
Photos"):

```sh
cd $N && BASE=$B KEY=testkey DELAY=20 $NODEBIN/node test/walter/fotos-sim-helfer.mjs > $W/sim-helfer.json 2> $W/sim-helfer.err &
echo $! > $W/sim-helfer.pid
# wait (max 4 min) until $W/sim-helfer.json has a line, then:
cat $W/sim-helfer.json
DOC=$($NODEBIN/node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").split("\n")[0]).doc)' $W/sim-helfer.json); echo $DOC
TMP=$($NODEBIN/node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").split("\n")[0]).tmp)' $W/sim-helfer.json); echo $TMP
```

## 3. Mathias' Debug app as Walter's edition (debug links only reach this app)

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Fotos")' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)   # again after installing
xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter
xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"
```

Tap Open (if iOS asks) and Apply; close the settings with `notizbuch://debug/settings?close`. Below, `open X` means
`xcrun simctl openurl $SIM "notizbuch://debug/X"`; give the app 1–2 s after each.

## 4. New LaTeX document from photos (folder)

- 4a `open folder?name=Thesis` → screenshot `f01-folder`. Expected: the card "main"; top right, among the icons, a
  camera ("New LaTeX Document from Photos") next to the document icon ("New LaTeX Document").
- 4b Tap the camera icon → alert "New LaTeX Document from Photos" with a Name field and the buttons Cancel and "Take
  Photos" → screenshot `f02-alert` → Cancel.
- 4c `open texfromphotos?name=Notes%20from%20Photos&n=2` → "Sending photos …", then the note "Claude is writing “Notes
  from Photos” from the 2 photos. …" → screenshot `f03-sent`. Within ~15 s a card "Notes from Photos" appears in the
  folder → screenshot `f04-card`.
- 4d Open it right away (tap the card) → the page says "Claude is writing this document from your 2 photos. …" →
  screenshot `f05-placeholder`. About 20–40 s later the page shows "Notes 1 … Lemma … Notes 2 … Remark …" by itself →
  screenshot `f06-written`. Back to the folder (`open close`).

## 5. Text from photos in the open document, and a gap while Claude types

- 5a `open open?id=$DOC` (the document "main") → screenshot `p01-toolbar`. If app.log says "open: kein Dokument":
  `open docs` and take the id of "main" in Thesis from app.log ("doc <id> „main“ in Thesis …"). Expected: after the share icon a camera icon.
  Then `open tool?mode=pen&edit`.
- 5b Tap the camera icon (finger) → in the simulator the photo picker appears (no camera) → screenshot `p02-picker` →
  Cancel. Nothing else happens.
- 5c `open photos?n=2` → within ~2 s a bar at the top: "Tap where the text from the 2 photos should go" with a Cancel
  button → screenshot `p03-prompt`. Tap Cancel → the bar disappears → screenshot `p04-cancelled`.
- 5d `open photos?n=2`, then `open phototap?page=0&x=300&y=300` → flash "Claude is typing the text from the 2 photos
  here", a speech bubble at that spot → screenshot `p05-asked`. Note the time.
- 5e Immediately (Claude needs 20 s): `open gapline?y0=520&y1=640`, then every 2 s `open gaps` until a gap is listed
  (app.log line "Lücken-Debug: …"). Expected: the gap appears within ~5 s, while the speech bubble still waits →
  screenshot `p06-gap-during-job`. Report the times (app.log): phototap, gapline, first log line listing the gap.
- 5f After the answer (~20–40 s after 5d) the page shows "FROMPHOTO: Lemma. The value of the game …" after sentence 8,
  and the gap is still there → screenshot `p07-text-inserted`. Check on the server:
  `curl -s -H "$H" $B/api/doc/$DOC/asks | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).asks.map(a=>[a.mode,a.status,a.fotos].join(" ")).join("\n")))'`
  → a line `fotos answered 2`.

## 6. Lasso menu below the selection, squeeze

```sh
xcrun simctl openurl $SIM "notizbuch://debug/tool?mode=lasso&edit"; sleep 1
xcrun simctl openurl $SIM "notizbuch://debug/fingerlasso?ink"; sleep 1; grep fingerlasso $W/app.log | tail -1
```

The log names the sample writing's frame in window points. Drag one finger in a loop around it (start and end close
together). Expected: the menu opens by itself, BELOW the selection (Typeset, Edit, Ask … in Walter's edition) →
screenshot `l01-menu-below`. Tap an empty spot, then `open fingerlasso?off` and `open tool?mode=pen`.

Squeeze (can't be done with a real Pencil here): `open status?tap=squeeze`, wait 1 s, again. Expected in app.log:
"Status-Debug: squeeze → … Leiste an … Menüs an … Werkzeug lasso", then the same with "Werkzeug pen".

## 7. Walter's own app (real UI path, no debug links)

```sh
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
xcrun simctl launch $SIM de.beiglboeck.notizbuch.walter
xcrun simctl openurl $SIM "notizbuch-walter://setup?url=$B&key=testkey"     # Open, Apply, Done
```

- 7a Open the folder "Thesis" → the camera icon is there → screenshot `w01-folder`. Long-press the folder card on the
  start page (go back first) → its menu contains "Delete Folder" → screenshot `w02-folder-menu` → tap outside (never
  Delete). Long-press the card "main" in the folder → "Delete" is in the menu → screenshot `w03-doc-menu` → tap outside.
- 7b Open "main" → camera icon after the share icon → tap it → the photo picker. If the simulator's photo library has
  pictures, pick two → Add → the bar "Tap where the text from the 2 photos should go" → tap with a finger on the page
  (anywhere in the text) → flash "Claude is typing …" and a bubble → screenshot `w04-asked`. If the library is empty:
  `xcrun simctl addmedia $SIM $OUT/f05-placeholder.png $OUT/p01-toolbar.png` first. About 20–40 s later the text
  "FROMPHOTO …" appears once more → screenshot `w05-answered`.

## 8. Archive for TestFlight (must; uploads nothing)

```sh
cd $N && BN_NUMBER=$NUM ./build-walter.sh archive > $W/archive.log 2>&1; echo "exit $?"
X=$N/build-walter/Notizbuch-Walter.xcarchive
plutil -extract ApplicationProperties.CFBundleShortVersionString raw $X/Info.plist   # 1.294
plutil -extract ApplicationProperties.CFBundleVersion raw $X/Info.plist              # $NUM
plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.0 raw $X/Products/Applications/Notizbuch.app/Info.plist  # notizbuch-walter
plutil -extract NSCameraUsageDescription raw $X/Products/Applications/Notizbuch.app/Info.plist
cp -R $X $OUT/ && cp $W/*.log $OUT/
```

Keep `$W`: step 12 uploads from `$N`.

## 9. Report

FETCH_HEAD, `$NUM`, both build results with every `error:` line, the Info.plist values, 2a results, each of 4a–7b
(✓ or what differs, with the screenshot name; for 5e the three times), the archive result and the path of `$W`.

## 10. If something fails

Don't fix code. Report what you saw (screenshot, the app.log lines around it, `tail -40 $TMP/helfer.out`).

## 11. Cleanup

```sh
kill $(cat $W/sim-helfer.pid) $(cat $W/wrangler.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty now
xcrun simctl terminate $SIM de.beiglboeck.notizbuch.walter; xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"   # its sync settings as before
```

Leave `de.beiglboeck.notizbuch` installed. Copy `$W/app.log`, `$W/sim-helfer.err` and the test logs to `$OUT`. Keep `$W`
until step 12 is done.

## 12. Upload (only after Mathias writes "ja" in the thread)

```sh
cd $N && ./build-walter.sh upload > $W/upload.log 2>&1; echo "exit $?"; tail -5 $W/upload.log
```

On 9.12. this failed with code 70 ("App Store Connect access for R5W5PMUZKF is required": Xcode on the Pro had no
Apple account signed in). If that happens again: stop and report; Mathias signs in under Xcode › Settings › Accounts.
The internal group "Intern" (Mathias) gets the build by itself after Apple's processing; for Walter it has to be added
to the external group "Walter" in App Store Connect.
