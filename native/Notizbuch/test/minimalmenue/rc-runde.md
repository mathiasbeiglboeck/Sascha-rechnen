# RC round on the MacBook Pro: minimal menu, movable speech bubbles, PencilKit selection dump (13.12.)

Branch `claude/project-thread-2y0uls` (= `claude/project-thread-ihk63v` 3c67ff2, which contains wulmti 2e6df4a, plus
this round's commits). App only: no server, no helper involved.

Mathias' wishes (13.12.):

1. **Minimal menu** for iPads without a Pencil Pro (no squeeze): switch between the full toolbar and a minimal menu with
   only four small icons, Pen, Eraser, Lasso and back to the full toolbar, at the very left edge of the screen, at
   about 2/3 of the height. Built: the existing rightmost button of the iPad toolbar (accessibility label now
   “Minimal Menu”, symbol arrow.down.right.and.arrow.up.left) no longer collapses the bar at the top; instead the top
   toolbar disappears (the own status line with clock, date and battery stays, without tabs) and a narrow column
   (40 pt wide) with the four icons sits flush at the left edge. Its middle is at 2/3 of the window height measured
   from the bottom, i.e. one third of the height from the top. The active tool has a gray background. The setting is
   stored on the device (`menuCollapsed`). Date tap and Pencil Pro squeeze hide the column like the toolbar.
2. **Speech bubbles movable**: touch a bubble of “Ask Claude” and hold still for 0.4 s, then drag: it lifts (bigger,
   more shadow), follows, and stays where it is released, relative to its question (stored only on this device,
   `Ask.markAt`). While dragging, the page must not scroll. A short tap still opens the answer card.
3. **Research** for scaling/rotating a lasso selection with two fingers: `notizbuch://debug/pkdump` logs PencilKit's
   classes and methods around selections and the view hierarchy under the canvas.

## Rules

- Only on the MacBook Pro. If `sysctl -n hw.model` prints `Mac15,12` (the Air): do nothing, report that.
- No changes of your own to the app or any code, no builds besides the ones below, nothing installed (brew, npm
  install, installers, curl | bash). No app changes or builds of your own on Mathias' messages: only this job.
- Never touch: the live helper (`~/Library/Application Support/BetterNotes-Helfer`, its launchd job; reading
  `helfer.log` for the load check is fine), real project folders (`~/Documents/ClaudeCode/*` except the checkout's
  `git fetch` and `Sascha/notizbuch-patches/minimalmenue-*`), iCloud Drive, the real server (`*.workers.dev`),
  `Sascha/notizbuch-zugang.txt` (secret: never read, print or copy). No device (no `devicectl`). Never
  `git checkout/reset/pull/merge` in `Sascha/notizbuch-build` (fetch only).
- Load: before booting the simulator and before each xcodebuild, read `helfer.log` of the live helper (read only).
  Lernwort lines in the last 10 minutes → Sascha is practising: wait 10 minutes and check again.
- Simulator: only `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` (iPad Pro 11-inch M4), always by UDID, never `booted`. Before
  using it and before each xcodebuild: `pgrep -fl xcodebuild; pgrep -fl simctl`. If another session's xcodebuild or
  simctl runs (a bare `log stream` does not count), wait: check every 5 minutes, at most 30 minutes, then report. Don't
  touch other apps, servers or dialogs that aren't from this round. Never uninstall `de.beiglboeck.notizbuch`.
- Keep the Mac awake: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`.
- All `notizbuch://…` links: `xcrun simctl openurl $SIM "<link>"`, then about 1.5 s before the next one. App log lines
  come from `$W/app.log` (step 2). “Report the lines” means: the matching lines from `$W/app.log` since the step began,
  with their times.
- Taps and drags: with your simulator tool (finger), in screen points of the simulator window. If a step needs a
  gesture your tool cannot do (hold, then drag), say so and go on.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
REPO=$S/notizbuch-build            # fetch only
git -C $REPO fetch origin claude/project-thread-2y0uls
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD)
COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)
DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)
echo "$NUM $COMMIT $DATE"          # report
git -C $REPO merge-base --is-ancestor 2e6df4a FETCH_HEAD && echo "has 2e6df4a"   # must print it
git -C $REPO merge-base --is-ancestor 3c67ff2 FETCH_HEAD && echo "has 3c67ff2"   # must print it
W=$(mktemp -d /tmp/bn-mini-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/minimalmenue-1213 && mkdir -p $OUT
caffeinate -dimsu &
```

## 1. Debug build for the simulator (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
grep -E "error:" $W/build-main.log | sort -u
grep -E "warning:" $W/build-main.log | grep -E "EditorView|AskOverlay|Gestures|CanvasController|Ask\.swift|DebugPencilKit|StatusLine" | sort -u
```

Report every `error:` line verbatim (file:line: message) and the warnings from these files. If the build fails: stop
here, do step 8 (cleanup) and report the errors verbatim (they come back to the cloud thread, which fixes them).

## 2. The app in the simulator

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "PK-Dump:")' > $W/app.log 2>&1 &
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
# The data container can move with an install: determine it again AFTER installing
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data); P="$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
plutil -remove menuCollapsed "$P" 2>/dev/null; true    # start with the full toolbar
xcrun simctl launch $SIM de.beiglboeck.notizbuch
```

If iPadOS asks “Open in …?” at the first link, tap Open. The simulator must be in portrait.

## 3. Minimal menu

- 3a `notizbuch://debug/new` (a new notebook opens), `notizbuch://debug/tool?mode=pen&edit`,
  `notizbuch://debug/fingerlasso?ink` (probe ink, so the page is not empty; report the „Asks-Debug: fingerlasso …“
  line), `notizbuch://debug/tool?mode=pen` → screenshot `01-full-bar`. `notizbuch://debug/status` → report the
  „Status-Debug: …“ line (expected `eingeklappt nein`, `Werkzeug pen`). `notizbuch://debug/docs` → NB = the id of the
  new notebook (report its line).
- 3b Real tap on the rightmost button of the toolbar (arrow.down.right.and.arrow.up.left, after the share button) →
  wait 1 s → screenshot `02-mini`. `notizbuch://debug/status` → expected `eingeklappt ja`. On the screenshot: no
  toolbar at the top; the top line still shows clock, date and battery (no tabs); at the very left edge a narrow
  column (about 40 pt wide, rounded only on its right side) with four small icons from top to bottom: pen tip, eraser,
  lasso, two diagonal arrows pointing outward. The pen tip has a gray background. Measure on the screenshot (pixels,
  then divide by the scale): x of the column's left and right edge, y of its top and bottom edge, and the screen
  height. Expected: left edge 0, width about 40 pt, middle of the column at about 1/3 of the screen height from the
  top. If the tap does not hit, use `notizbuch://debug/tool?collapsed=1` and say so.
- 3c Real taps on the column, each followed by 1 s, a screenshot and `notizbuch://debug/status` (report the Werkzeug
  value): eraser → `03-mini-eraser` (expected Werkzeug eraser, eraser highlighted); eraser again → `04-mini-eraser-off`
  (expected pen); lasso → `05-mini-lasso` (expected lasso); pen → `06-mini-pen` (expected pen).
- 3d Long press (about 1 s) on the eraser icon, if your tool can hold → screenshot `07-mini-eraser-menu` (expected a
  small menu “Remove Claude's Notes”). Do NOT tap that entry; close the menu by tapping an empty spot of the page far
  away from the column (e.g. the middle of the screen). If your tool cannot hold, say so.
- 3e `notizbuch://debug/status?tap=date` → screenshot `08-mini-date-hidden` (expected: the column is gone, the top line
  stays; log `Leiste aus`). `notizbuch://debug/status?tap=date` again → `09-mini-date-back` (column back).
- 3f `notizbuch://debug/status?tap=squeeze` → `10-mini-squeeze` (expected: column and top line gone). Again
  `…tap=squeeze` → `11-mini-squeeze-back` (column and top line back).
- 3g Pencil Pro roll → lasso while the column is visible: `notizbuch://debug/roll?deg=40&n=4&ms=150&around` → wait 1 s
  → screenshot `12-mini-roll` and report the „Rolle-Debug“ lines. Expected: the lasso icon is highlighted, and no flash
  hint “Lasso” at the top (the column shows the tool). Then `notizbuch://debug/tool?mode=pen`.
- 3h Persistence: `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`, `xcrun simctl launch …`, then
  `notizbuch://debug/open?id=$NB` → screenshot `13-mini-after-restart` (expected: still the minimal menu) and
  `notizbuch://debug/status` (expected `eingeklappt ja`).
- 3i Real tap on the fourth icon (the outward arrows) → wait 1 s → screenshot `14-full-again` (expected: the full
  toolbar is back at the top with the tabs, the column is gone); `notizbuch://debug/status` → `eingeklappt nein`.
- 3j Landscape, only if your simulator tool can rotate the simulator: rotate to landscape, `…debug/tool?collapsed=1`,
  screenshot `15-mini-landscape` (column at the left edge, middle at about 1/3 of the height from the top), then
  `…collapsed=0` and rotate back to portrait. Otherwise say that you skipped it.

## 4. Speech bubbles

Still in the notebook NB, full toolbar, pen.

- 4a `notizbuch://debug/markask?page=0` → report the „markask: …“ line, then `notizbuch://debug/state` (report the
  „Stand: …“ line). Screenshot `20-bubble`: a blue speech bubble (filled) at about x 460, y 200 page points of page 1
  (top right of an invisible 160 × 40 rectangle at 300, 200). Report its approximate screen position.
- 4b `notizbuch://debug/markmove?ask=last&dx=-200&dy=150` → report the „markmove: … von … nach …“ line and the
  „Sprechblase … losgelassen …“ line; screenshot `21-bubble-moved` (expected: the bubble about 200 pt further left and
  150 pt lower than in 20). `notizbuch://debug/state` → expected `… Blase -…, …` at the end of the ask.
- 4c Real gesture, if your tool can hold and then drag: put a finger on the bubble, hold still for about 0.8 s, then
  move 150 pt to the right and 100 pt down in about 1 s (several points), release. Wait 1 s → screenshot
  `22-bubble-dragged`. Report the lines „Sprechblase … abgehoben“ and „… losgelassen …“ and `notizbuch://debug/state`.
  Expected: the bubble at the new place, the page did NOT scroll (compare the probe ink's position with 21). If your
  tool cannot hold-then-drag, say so.
- 4d Real short tap on the bubble → wait 1 s → screenshot `23-bubble-card` (expected: the answer card “Test answer
  (debug/markask)” next to the bubble). Close the card (tap far away on the page or swipe it down) → 1 s.
- 4e A drag WITHOUT holding: put the finger on the bubble and move 200 pt up at once (no pause, about 0.3 s), release →
  screenshot `24-bubble-quick-drag`. Expected: the page scrolled (or bounced) and the bubble stayed at its place
  relative to the page (no „abgehoben“ line). If your tool cannot do this, say so.
- 4f Persistence: `xcrun simctl terminate …`, `xcrun simctl launch …`, `notizbuch://debug/open?id=$NB` → screenshot
  `25-bubble-after-restart` (bubble where it was dropped last) and `notizbuch://debug/state`.
- 4g `notizbuch://debug/markmove?ask=last&reset` → screenshot `26-bubble-reset` (expected: back at its usual place as in
  20) and `notizbuch://debug/state` (no „Blase“ any more).

## 5. PencilKit selection dump (research)

- 5a `notizbuch://debug/tool?mode=lasso&edit`, then `notizbuch://debug/pkdump?filter=selection` (no selection yet) →
  wait 3 s → `grep "PK-Dump:" $W/app.log > $OUT/pkdump-ohne-auswahl.txt`; report the number of lines.
- 5b `notizbuch://debug/lassoall` → wait 2 s (the app's selection list should open; screenshot `30-selection`), then
  `notizbuch://debug/pkdump` → wait 3 s → `grep "PK-Dump:" $W/app.log > $OUT/pkdump-mit-auswahl.txt` (contains both
  dumps; that is fine).
- 5c Report from the second dump, verbatim where short: (1) the line „Klassen …“ (all class names that matched);
  (2) for every class whose name contains `Selection`: its superclass, its properties and its method names that
  contain `transform`, `scale`, `rotat`, `stroke`, `select`, `move`, `drag` or `apply` (names only, without the type
  strings); (3) PKTiledView's matching methods (names only); (4) the „Ansicht …“ lines under PKTiledView (class names,
  frames, gestures), and which view lines exist only in the dump WITH the selection (compare with 5a). Keep both files
  in `$OUT`.
- 5d Tap an empty spot of the page far away from the ink (closes the list and the selection), then
  `notizbuch://debug/tool?mode=pen`, `notizbuch://debug/close`.

## 6. Package for the iPads (Release, signed, NOT installed)

Load check first. Then:

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release -destination 'generic/platform=iOS' \
  -allowProvisioningUpdates DEVELOPMENT_TEAM=R5W5PMUZKF CODE_SIGN_STYLE=Automatic \
  PRODUCT_BUNDLE_IDENTIFIER=de.beiglboeck.notizbuch.R5W5PMUZKF MARKETING_VERSION=$NUM CURRENT_PROJECT_VERSION=$NUM \
  SYMROOT=$W/rel build > $W/build-release.log 2>&1; echo "exit $?"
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
plutil -extract CFBundleIdentifier raw "$APP/Info.plist"; plutil -extract CFBundleShortVersionString raw "$APP/Info.plist"; plutil -extract BNCommit raw "$APP/Info.plist"
security cms -D -i "$APP/embedded.mobileprovision" > $W/prov.plist && plutil -extract Name raw $W/prov.plist && plutil -extract ProvisionedDevices json -o - $W/prov.plist
PK=$S/notizbuch-patches/minimalmenue-$NUM && mkdir -p $PK
(cd $W/rel/Release-iphoneos && ditto -c -k --keepParent Notizbuch.app $PK/Notizbuch-$NUM.zip)
sed -e "s/__NUMMER__/$NUM/g" -e "s/__PAKET__/minimalmenue-$NUM/g" $N/ipad-installieren.sh > $PK/ipad-installieren.sh
grep -c "__" $PK/ipad-installieren.sh      # must be 0
zsh -n $PK/ipad-installieren.sh; echo "syntax $?"
ls -la $PK
```

Report: exit codes, verify, the entitlement keys found (expected only application-identifier, team-identifier,
get-task-allow, maybe keychain-access-groups), bundle id, version, BNCommit, the profile name and its device UDIDs,
the package listing. If the Release build or signing fails: report verbatim, don't try other ways.

## 7. Nothing else

No install on any device. The install happens later, from the MacBook Air, only after Mathias says so.

## 8. Cleanup (always, also after a failure)

- Stop the `log stream` and caffeinate.
- `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`; settings back: if `$W/prefs-backup.plist` exists copy it
  back to `$P`, else `plutil -remove menuCollapsed "$P"`.
- If this round booted the simulator: `xcrun simctl shutdown $SIM`.
- Copy to `$OUT`: screenshots, `app.log`, the error/warning lines of both build logs. Then `rm -rf $W`. Keep `$PK`.

## Report

Per step: done or failed, the values and log lines asked for, screenshot names and what you see on them (especially
02: position and size of the column), build errors verbatim, which gestures your simulator tool could do (tap, hold,
hold then drag, rotate), anything unexpected with its log lines.
