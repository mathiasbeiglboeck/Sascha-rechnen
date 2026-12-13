# RC round on the MacBook Pro: lasso selection with two fingers (scale, rotate), 13./14.12.

Branch `claude/project-thread-2y0uls` (minimal menu and movable bubbles from 332 = e4f19f8, plus this round's commit).
App only: no server, no helper involved.

Mathias' wish (13.12.): when something is selected with the lasso, two fingers should scale it up, down and rotate it.
PencilKit has no public API for that. The dump of the last round (`notizbuch-patches/minimalmenue-1213/`) found
internal methods: `PKSelectionView` `transformBegan`, `transformChanged:(CGAffineTransform)`, `transformEnded`,
`transformCancelled`, and `PKTiledView` `transformingSelectionBegan`, `…Changed:`, `…Ended`, `…Cancelled`. The app now
has a two-finger gesture that drives one of these ways (`SelectionTransform.swift`). Unknown, and the point of this
round: which way really transforms the selection (“route”: `view` or `tiled`) and in which coordinates PencilKit reads
the transform (“convention”: `viewCenter`, `viewOrigin`, `drawing`, `drawingCenter`). The app's default is
`view/viewCenter`. Debug links test all eight combinations without fingers and compare numbers.

## Rules

- Only on the MacBook Pro. If `sysctl -n hw.model` prints `Mac15,12` (the Air): do nothing, report that.
- No changes of your own to the app or any code, no builds besides the ones below, nothing installed (brew, npm
  install, installers, curl | bash). No app changes or builds of your own on Mathias' messages: only this job.
- Never touch: the live helper (`~/Library/Application Support/BetterNotes-Helfer`, its launchd job; reading
  `helfer.log` for the load check is fine), real project folders (`~/Documents/ClaudeCode/*` except the checkout's
  `git fetch` and `Sascha/notizbuch-patches/lasso-zoom-*`), iCloud Drive, the real server (`*.workers.dev`),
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
- All `notizbuch://…` links: `xcrun simctl openurl $SIM "<link>"`, then about 1.5 s before the next one (longer where
  a step says so). App log lines come from `$W/app.log` (step 2). “Report the lines” means: the matching lines from
  `$W/app.log` since the step began, with their times, verbatim.
- Taps and drags: with your simulator tool (finger), in screen points of the simulator window. If a step needs a
  gesture your tool cannot do, say so and go on.
- If the app crashes at any step: report the step, the last 30 lines of `$W/app.log` and the crash report
  (`~/Library/Logs/DiagnosticReports/Notizbuch-*.ips`, newest, first 60 lines of the crashed thread), relaunch it
  (`xcrun simctl launch $SIM de.beiglboeck.notizbuch`, then `notizbuch://debug/open?id=$NB`) and go on with the next
  step.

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
git -C $REPO merge-base --is-ancestor e4f19f8 FETCH_HEAD && echo "has e4f19f8"   # must print it
W=$(mktemp -d /tmp/bn-zoom-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/lasso-zoom-1213 && mkdir -p $OUT
caffeinate -dimsu &
```

## 1. Debug build for the simulator (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
grep -E "error:" $W/build-main.log | sort -u
grep -E "warning:" $W/build-main.log | grep -E "SelectionTransform|DebugPencilKit|CanvasController|InkCanvasView" | sort -u
```

Report every `error:` line verbatim (file:line: message) and the warnings from these files. If the build fails: stop
here, do step 11 (cleanup) and report the errors verbatim (they come back to the cloud thread, which fixes them).

## 2. The app in the simulator

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "PK-Trace:")' > $W/app.log 2>&1 &
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data); P="$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
plutil -remove debugSelectionRoute "$P" 2>/dev/null; plutil -remove debugSelectionConvention "$P" 2>/dev/null; true
xcrun simctl launch $SIM de.beiglboeck.notizbuch
```

If iPadOS asks “Open in …?” at the first link, tap Open. The simulator must be in portrait.

## 3. A selection

- 3a `notizbuch://debug/new` (a new notebook opens), `notizbuch://debug/tool?mode=pen&edit`,
  `notizbuch://debug/fingerlasso?ink` (probe ink; report the „Asks-Debug: fingerlasso …“ line),
  `notizbuch://debug/docs` → NB = the id of the new notebook (report its line).
- 3b `notizbuch://debug/tool?mode=lasso&edit`, `notizbuch://debug/lassoall` → wait 2 s → screenshot `01-selection`
  (expected: the probe ink with PencilKit's dashed selection outline, the app's menu list next to it). Report the
  „lassoall“ and „Menü nach dem Lasso“ lines.
- 3c `notizbuch://debug/lassoxform?info` → report all „lassoxform:“ lines verbatim (which methods exist, frame of the
  selection view, userTransform, selectionDrawingTransform, its subviews).

## 4. How PencilKit moves a selection by itself (trace)

- 4a `notizbuch://debug/pktrace` → report the two „PK-Trace: an: …“ / „PK-Trace: nicht umgeleitet …“ lines verbatim
  (they can be long; that is fine).
- 4b The finger acts like the Pencil now (fingerlasso from 3a). Tap an empty spot far from the ink (closes the list,
  maybe the selection), then `notizbuch://debug/lassoall` → wait 2 s. Then a real drag with your simulator tool:
  start in the middle of the probe ink (the selection), move 120 pt right and 80 pt down over about 0.6 s, lift →
  wait 1 s → screenshot `02-moved`. Report: did the selection move? All „PK-Trace:“ lines since the drag began,
  verbatim, at most 120 lines (if more: the first 60 and the last 60, and the total count).
- 4c `notizbuch://debug/lassoxform?undo` → screenshot `03-undo` (expected: the ink back at its place); report the line.
- 4d As on the real iPad (only the Pencil draws, the finger scrolls): `notizbuch://debug/fingerlasso?off`, then
  `notizbuch://debug/lassoall` → wait 2 s. The same real drag with the finger, starting in the middle of the selection
  → wait 1 s → screenshot `04-finger-on-ipad`. Report: did the selection move, or did the page scroll (or nothing)?
  The „PK-Trace:“ lines since the drag began (same limits). If the selection moved: `notizbuch://debug/lassoxform?undo`.
  If the page scrolled: scroll back to the top (swipe down) so the probe ink is visible again.

## 5. All eight ways at zoom 1 (the core of this round)

- 5a `notizbuch://debug/zoom?scale=1`, tap an empty spot far from the ink, `notizbuch://debug/lassoall` → wait 2 s.
- 5b `notizbuch://debug/lassoxform?all` → wait until a line „lassoxform: all: beste Wahl …“ or „lassoxform: all: keine
  Wahl passt“ appears (about 25 s, at most 90 s) → screenshot `10-after-all`. Report ALL „lassoxform:“ lines of this
  step verbatim (there are about 35: for each of the eight “beginnt”, “Vorschau …”, “Ergebnis …”, plus the overview).
  Also report how many „PK-Trace:“ lines came during this step, and the „PK-Trace:“ lines of the FIRST experiment
  (between its „1/8“ line and the „2/8“ line), verbatim, at most 60.
- 5c Visual check of the best way (the gesture now uses it): tap an empty spot far from the ink,
  `notizbuch://debug/lassoall` → wait 2 s → `notizbuch://debug/lassoxform?scale=0.6&angle=30&end=0` → wait 1.5 s →
  screenshot `11-preview` (expected: the selection about 60 % of its size, turned 30° clockwise, around its own
  middle) → `notizbuch://debug/lassoxform?finish=end` → wait 1.5 s → screenshot `12-result` (expected: the ink stays
  like that, the dashed selection around it) → report the „lassoxform:“ lines. Then
  `notizbuch://debug/lassoxform?undo` → screenshot `13-undo` (expected: the ink as before).

## 6. The same at zoom 2

- 6a `notizbuch://debug/zoom?scale=2` → wait 1 s, tap an empty spot of the page that is far from the ink if any is
  visible (otherwise skip the tap), `notizbuch://debug/lassoall` → wait 2 s → screenshot `20-zoom2-selection`.
- 6b `notizbuch://debug/lassoxform?all` → wait for the „all:“ result line as in 5b → report ALL „lassoxform:“ lines
  verbatim → screenshot `21-zoom2-after-all`.
- 6c `notizbuch://debug/zoom?scale=1`.

## 7. The real gesture code without fingers

`debug/pinch` goes through the same functions as the two-finger gesture (its check whether the fingers grab the
selection, begin, change, end), only the touches are computed. It uses the way chosen in 6b (or 5b).

- 7a Tap an empty spot far from the ink, `notizbuch://debug/lassoall` → wait 2 s →
  `notizbuch://debug/pinch?scale=1.5&angle=20` → wait 2 s → screenshot `30-pinch` (expected: 1.5× bigger, turned 20°
  clockwise) → report the „pinch:“, „zwei Finger“ and „Auswahl mit zwei Fingern“ lines. Then
  `notizbuch://debug/lassoxform?undo`.
- 7b Tap an empty spot, `notizbuch://debug/lassoall` → wait 2 s →
  `notizbuch://debug/pinch?scale=0.5&angle=-45&dx=60&dy=40` → wait 2 s → screenshot `31-pinch-small` → report the same
  lines → `notizbuch://debug/lassoxform?undo`.
- 7c Snapping: tap an empty spot, `notizbuch://debug/lassoall` → wait 2 s → `notizbuch://debug/pinch?scale=1.03&angle=3`
  → wait 2 s → report the lines (expected „abgebildet ×1.000 0.0° …“: neither scaled nor turned) →
  `notizbuch://debug/lassoxform?undo`.

## 8. Real two fingers (only if your simulator tool can do multi-touch)

Check whether your simulator tool has a two-finger gesture (pinch, rotate, multi-touch paths). If not: say so and skip
this step. If yes, as on the real iPad: `notizbuch://debug/fingerlasso?off`, tap an empty spot,
`notizbuch://debug/lassoall` → wait 2 s.

- 8a Two fingers around the middle of the selection, 100 pt apart, spread to 200 pt apart over 0.6 s → wait 1 s →
  screenshot `40-real-pinch` (expected: the selection twice as big, the page did not zoom) → report the „zwei Finger“
  and „Auswahl mit zwei Fingern“ lines → `notizbuch://debug/lassoxform?undo`.
- 8b If the tool can rotate: two fingers on the selection, turn them by about 45° → screenshot `41-real-rotate` →
  report the lines → undo.
- 8c Two fingers far away from the selection (at least 300 pt from it), spread → screenshot `42-page-zoom` (expected:
  the page zooms, the selection does not change; line „zwei Finger neben der Auswahl“) → `notizbuch://debug/zoom?scale=1`.

## 9. Decide: package or not

Build the package (step 10) ONLY if all of these hold:
- 5b: the overview line shows `view/viewCenter Vorschau ja, Ergebnis ja` (the app's default works at zoom 1),
- 6b: the same at zoom 2,
- 7a and 7b: „Ergebnis passt“,
- no crash in steps 3–8.

Otherwise skip step 10 and say which condition failed.

## 10. Package for the iPads (Release, signed, NOT installed)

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
PK=$S/notizbuch-patches/lasso-zoom-$NUM && mkdir -p $PK
(cd $W/rel/Release-iphoneos && ditto -c -k --keepParent Notizbuch.app $PK/Notizbuch-$NUM.zip)
sed -e "s/__NUMMER__/$NUM/g" -e "s/__PAKET__/lasso-zoom-$NUM/g" $N/ipad-installieren.sh > $PK/ipad-installieren.sh
grep -c "__" $PK/ipad-installieren.sh      # must be 0
zsh -n $PK/ipad-installieren.sh; echo "syntax $?"
ls -la $PK
```

Report: exit codes, verify, the entitlement keys found, bundle id, version, BNCommit, the profile name and its device
UDIDs, the package listing. If the Release build or signing fails: report verbatim, don't try other ways. No install on
any device: that happens later from the MacBook Air, only after Mathias says so.

## 11. Cleanup (always, also after a failure)

- `notizbuch://debug/lassoxform?use=default`, then stop the `log stream` and caffeinate.
- `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`; settings back: if `$W/prefs-backup.plist` exists copy it
  back to `$P`, else `plutil -remove debugSelectionRoute "$P"; plutil -remove debugSelectionConvention "$P"`.
- If this round booted the simulator: `xcrun simctl shutdown $SIM`.
- Copy to `$OUT`: screenshots, `app.log`, the error/warning lines of the build logs. Then `rm -rf $W`. Keep `$PK`.

## Report

Per step: done or failed, the lines asked for (verbatim), screenshot names and what you see on them (especially 02,
04, 11, 12, 30, 31: where the ink is, how big, turned or not), build errors verbatim, which gestures your simulator
tool could do (tap, drag, multi-touch), anything unexpected with its log lines. Keep the whole report under about
60 KB: if the trace lines make it longer, shorten them first (keep the first 30 of each trace block).
