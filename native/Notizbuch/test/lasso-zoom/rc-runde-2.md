# RC round 2 on the MacBook Pro: two fingers on a lasso selection, the selection's glow afterwards (13./14.12.)

Branch `claude/project-thread-2y0uls`, the commit after 28f2d02. App only: no server, no helper involved.

Round 1 (`notizbuch-patches/lasso-zoom-1213/bericht.md`) found: only the way `tiled/drawing` transforms the selection
correctly (PKTiledView `transformingSelection…`, transform in drawing coordinates). It is now the app's default. Open
problem: after every transform the selection had no visible marking (glow) any more, although PencilKit still had a
selection. The trace shows why: `transformingSelectionBegan` makes PencilKit's `PKSelectionGlowRenderer` call
`_didBeginDraggingSelection` (the glow hides while dragging), but `transformingSelectionEnded` never calls its
counterpart `_didEndDraggingSelection` (PencilKit's own finger drag does, at the end of its animation). The app now
calls it itself. Four variants, switchable in the debug build with `notizbuch://debug/lassoxform?glow=<variant>`:

- `after` (the app's default): `_didEndDraggingSelection` right after PencilKit placed the strokes,
- `before`: right before (the order of PencilKit's own drag),
- `reselect`: afterwards select the same strokes anew (PKCanvasView `setSelectedStrokeIDs:`, first none, 50 ms later
  the same), so PencilKit rebuilds the selection with a fresh glow,
- `off`: nothing (like round 1: no glow expected).

The point of this round: which variant shows a glow that fits the transformed ink (same size, same rotation, same
place), and whether a second two-finger gesture, undo and cancel still work. Then, if the default works, the package.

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
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`. Look at each one yourself and describe what you see
  (where the ink is, how big, turned or not, and above all: is there a selection marking around it, and does it fit
  the ink). Compare with `01-selection` (how a fresh selection looks).
- All `notizbuch://…` links: `xcrun simctl openurl $SIM "<link>"`, then about 1.5 s before the next one (longer where
  a step says so). “Report the lines” means: the matching lines from `$W/app.log` since the step began, with their
  times, verbatim. „PK-Trace:“ lines only where a step asks for them.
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
git -C $REPO merge-base --is-ancestor 28f2d02 FETCH_HEAD && echo "has 28f2d02"   # must print it
W=$(mktemp -d /tmp/bn-zoom2-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/lasso-zoom-1213/runde2 && mkdir -p $OUT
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
here, do step 9 (cleanup) and report the errors verbatim (they come back to the cloud thread, which fixes them).

## 2. The app in the simulator

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "PK-Trace:")' > $W/app.log 2>&1 &
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data); P="$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
for K in debugSelectionRoute debugSelectionConvention debugSelectionGlow; do plutil -remove $K "$P" 2>/dev/null; done; true
xcrun simctl launch $SIM de.beiglboeck.notizbuch
```

If iPadOS asks “Open in …?” at the first link, tap Open. The simulator must be in portrait.

## 3. A selection, and how it looks

- 3a `notizbuch://debug/new` (a new notebook opens), `notizbuch://debug/tool?mode=pen&edit`,
  `notizbuch://debug/fingerlasso?ink` (probe ink; report the „Asks-Debug: fingerlasso …“ line),
  `notizbuch://debug/docs` → NB = the id of the new notebook (report its line).
- 3b `notizbuch://debug/tool?mode=lasso&edit`, `notizbuch://debug/lassoall` → wait 2 s → screenshot `01-selection`
  (a fresh selection: the probe ink with PencilKit's marking around it, the app's menu list next to it). Describe the
  marking exactly (dashed outline? glow around the strokes? handles/knobs? colour).
- 3c `notizbuch://debug/lassoxform?glowinfo` and `notizbuch://debug/lassoxform?info` → report all „lassoxform:“ lines.
- 3d `notizbuch://debug/pktrace` → report only whether a „PK-Trace: an: …“ line came (not its content).

## 4. The four glow variants (the core of this round)

For each variant G in this order: `after`, `before`, `reselect`, `off` (screenshot names with G, e.g. `10-after-1`):

- 4.1 Tap an empty spot far from the ink (closes the list, maybe the selection), `notizbuch://debug/lassoxform?glow=G`
  (report its line), `notizbuch://debug/lassoall` → wait 2 s.
- 4.2 `notizbuch://debug/pinch?scale=1.5&angle=20` → wait 2.5 s → screenshot `1x-G-1` (expected: the ink 1.5× bigger,
  turned 20° clockwise; the question is the marking). Report the „pinch:“, „zwei Finger“ and „Auswahl mit zwei
  Fingern“ lines verbatim (the „fertig, Schein …“ line and the „Ergebnis …“ line with „Schein: …“ matter most). Then
  `notizbuch://debug/lassoxform?glowinfo` → report the line. Describe the screenshot: is there a marking, where, does it
  fit the transformed ink (size, rotation, place), or does it show the old shape/place?
- 4.3 A second gesture on the same selection, without selecting again: `notizbuch://debug/pinch?scale=0.8&angle=-10`
  → wait 2.5 s → screenshot `1x-G-2` → report the same lines. (Did it start? „Ergebnis passt“? Marking?)
- 4.4 `notizbuch://debug/lassoxform?undo`, wait 1.5 s, `notizbuch://debug/lassoxform?undo` → wait 1.5 s → screenshot
  `1x-G-undo` (expected: the ink back at its original place and size, ALL of it visible; in round 1 the ink inside the
  marking was once invisible after an undo until zooming). Report the two undo lines and what you see.
- 4.5 Only for G = `after` (if fingers can drag in your tool): with the finger acting like the Pencil
  (`notizbuch://debug/fingerlasso?ink` is still on from 3a), tap an empty spot, `notizbuch://debug/lassoall` → wait
  2 s, `notizbuch://debug/pinch?scale=1.3&angle=15` → wait 2.5 s, then a real one-finger drag starting in the middle of
  the transformed ink, 100 pt right over 0.6 s → wait 1 s → screenshot `13-after-drag` (does PencilKit still move the
  selection after our transform? marking?) → `notizbuch://debug/lassoxform?undo` twice.

Between the variants nothing else; at the end `notizbuch://debug/lassoxform?glow=default`.

## 5. Cancel (default variant)

Tap an empty spot, `notizbuch://debug/lassoall` → wait 2 s → `notizbuch://debug/lassoxform?scale=0.6&angle=30&end=0`
→ wait 1.5 s → screenshot `20-cancel-preview` → `notizbuch://debug/lassoxform?finish=cancel` → wait 1.5 s → screenshot
`21-cancel-after` (expected: the ink exactly as before, with its marking) → report the „lassoxform:“ lines and
`notizbuch://debug/lassoxform?glowinfo`.

## 6. Zoom 2 (default variant)

`notizbuch://debug/zoom?scale=2` → wait 1 s, tap an empty spot of the page far from the ink if one is visible,
`notizbuch://debug/lassoall` → wait 2 s → `notizbuch://debug/pinch?scale=1.5&angle=20` → wait 2.5 s → screenshot
`30-zoom2` → report the lines (Ergebnis, Schein) → `notizbuch://debug/lassoxform?undo` → screenshot `31-zoom2-undo` →
`notizbuch://debug/zoom?scale=1`.

## 7. Real two fingers (only if your simulator tool can do multi-touch; it could in round 1)

As on the real iPad: `notizbuch://debug/fingerlasso?off`, tap an empty spot, `notizbuch://debug/lassoall` → wait 2 s.

- 7a Two fingers around the middle of the selection, 100 pt apart, spread to 180 pt apart while turning them about 30°
  over 0.8 s → wait 1.5 s → screenshot `40-real` (expected: the ink about 1.8× bigger and turned, the page did not
  zoom, the marking fits) → report the „zwei Finger“ and „Auswahl mit zwei Fingern“ lines.
- 7b Right after, a second real gesture on the same selection: pinch the fingers together to about half their distance
  → wait 1.5 s → screenshot `41-real-second` → report the lines.
- 7c `notizbuch://debug/lassoxform?undo` twice → screenshot `42-real-undo` (all ink back and visible?).

## 8. Decide and package

Build the package (8b) ONLY if all of these hold:
- 4.2 with `after`: „Ergebnis passt“ and the marking is visible and fits the transformed ink (your look at `1x-after-1`
  and the „Schein:“ part: not „versteckt“, not opacity 0),
- 4.3 with `after`: the second gesture works („Ergebnis passt“),
- 4.4 with `after`: all ink visible after the undos,
- 6: „Ergebnis passt“ at zoom 2,
- no crash in steps 3–7.

Otherwise skip 8b and say which condition failed, and which variant (if any) did better than `after`.

8b. Package for the iPads (Release, signed, NOT installed). Load check first. Then:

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

## 9. Cleanup (always, also after a failure)

- `notizbuch://debug/lassoxform?glow=default`, `notizbuch://debug/lassoxform?use=default`, then stop the `log stream`
  and caffeinate.
- `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`; settings back: if `$W/prefs-backup.plist` exists copy it
  back to `$P`, else remove the keys debugSelectionRoute, debugSelectionConvention, debugSelectionGlow from `$P`.
- If this round booted the simulator: `xcrun simctl shutdown $SIM`.
- Copy to `$OUT`: screenshots, `app.log`, the error/warning lines of the build logs, and your report as `bericht.md`.
  Then `rm -rf $W`. Keep `$PK`.

## Report

Per step: done or failed, the lines asked for (verbatim), screenshot names and what you see on them (above all the
marking after each transform, compared with `01-selection`), build errors verbatim, anything unexpected with its log
lines. Then a short verdict: which glow variant fits best, package built or not (and why). Keep the whole report under
about 50 KB.
