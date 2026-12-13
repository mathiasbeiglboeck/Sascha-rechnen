# RC round 3 on the MacBook Pro: the lasso selection after a two-finger transform (13./14.12.)

Branch `claude/project-thread-2y0uls`, the commit after b62b65f. App only: no server, no helper involved.

Round 2 (`notizbuch-patches/lasso-zoom-1213/runde2/bericht.md`): the transform itself is exact (twice in a row, zoom 2,
real fingers, undo, cancel). But afterwards the selection has no visible marking, and PencilKit's glow, if it comes
back at all (after PencilKit's own one-finger move), keeps the shape from the moment of selecting. Also: the transformed
strokes get NEW ids, so re-selecting the old ids selected nothing. What the app does after a transform is now one of
four variants (`notizbuch://debug/lassoxform?glow=<variant>` in the debug build; a package fixes it in its Info.plist,
key `BNSelectionGlow`):

- `reselect` (default): wait until PencilKit has placed the strokes (the selected ids change, usually after 30–50 ms;
  at most 0.6 s), then empty the selection and 50 ms later select exactly these strokes again (their NEW ids), so that
  PencilKit rebuilds the selection with a marking that fits. The selection stays, two fingers can go on. Log lines
  „Auswahl mit zwei Fingern: neu ausgewählt: 3 Striche (neue IDs)“.
- `deselect`: then end the selection (no marking, no selection). Log „Auswahl beendet …“.
- `end`: `_didEndDraggingSelection` on the glow renderers found at the selection VIEW (round 2 called it on another
  renderer object). Expected: maybe a glow in the old shape.
- `off`: nothing (as in round 2: invisible selection).

The point of this round: which variant gives a sensible result (best: a marking that fits the transformed ink and a
selection that keeps working), then the package with that variant.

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
git -C $REPO merge-base --is-ancestor b62b65f FETCH_HEAD && echo "has b62b65f"   # must print it
W=$(mktemp -d /tmp/bn-zoom3-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/lasso-zoom-1213/runde3 && mkdir -p $OUT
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

The simulator must be in portrait. No `debug/pktrace` in this round.

## 3. Selections, and how they look

- 3a `notizbuch://debug/new`, `notizbuch://debug/tool?mode=pen&edit`, `notizbuch://debug/fingerlasso?ink` (probe ink;
  from now on the finger acts like the Pencil: it draws lassos with the lasso tool), report the „fingerlasso“ line.
- 3b `notizbuch://debug/tool?mode=lasso&edit`, `notizbuch://debug/lassoall` → wait 2 s → screenshot `01-selectall`
  (selected with selectAll:, as in rounds 1 and 2: glow along the strokes plus two knobs). Then
  `notizbuch://debug/lassoxform?glowinfo` and `notizbuch://debug/lassoxform?ivars` → report all their lines verbatim.
- 3c Tap an empty spot far from the ink, wait 1 s. Now a REAL lasso, as Mathias does it with the Pencil: with your
  finger tool draw one closed loop around all of the probe ink (about 25 points over 0.8 s, about 30 pt outside the
  ink, end where you started) → wait 2 s → screenshot `02-real-lasso` → `notizbuch://debug/lassoxform?glowinfo` →
  report it and the lasso lines („Lasso-Weg zu Ende …“, „Menü nach dem Lasso …“). Describe exactly how this selection
  is marked (dashed outline? glow? knobs?) and whether it differs from 01.

Before each pinch below, as in round 2: tap an empty spot far from the ink, wait 1 s, then select (the step says how),
wait 2 s. Do not send the tap and the links at the same time.

## 4. The four variants (the core of this round)

For each variant G in this order: `reselect`, `deselect`, `end`, `off` (screenshot names with G):

- 4.1 `notizbuch://debug/lassoxform?glow=G` (report the line), select with `notizbuch://debug/lassoall`.
- 4.2 `notizbuch://debug/pinch?scale=1.5&angle=20` → wait 2.5 s → screenshot `1x-G-1`. Report the „pinch:“, „zwei
  Finger“ and ALL „Auswahl mit zwei Fingern“ lines (the „fertig, danach …“ line and, for reselect/deselect, the line
  that follows about 0.1–0.7 s later), and the „Ergebnis …“ line. Then `notizbuch://debug/lassoxform?glowinfo` → report.
  Describe the screenshot: the ink (1.5×, 20°?), and is there a marking, of which kind (glow, dashed outline, knobs),
  and does it fit the transformed ink (size, rotation, place) or show the old shape/place?
- 4.3 Without selecting again: `notizbuch://debug/pinch?scale=0.8&angle=-10` → wait 2.5 s → screenshot `1x-G-2` →
  report the same lines (did it start, „Ergebnis passt“, marking?).
- 4.4 Only for `reselect` and `end`: PencilKit's own move. A real one-finger drag starting in the middle of the
  transformed ink, 100 pt to the right over 0.6 s → wait 1.5 s → screenshot `1x-G-drag` (did the selection move? the
  marking: does it move along and fit?). Then one `notizbuch://debug/lassoxform?undo` for this move.
- 4.5 `notizbuch://debug/lassoxform?undo` twice (wait 1.5 s after each) → screenshot `1x-G-undo` (expected: the ink back
  at its original place and size, all of it visible). Report the undo lines and what you see (marking?).

Then once more for `reselect` with a real lasso: `notizbuch://debug/lassoxform?glow=reselect`, tap an empty spot, the
real lasso loop from 3c → wait 2 s → `notizbuch://debug/pinch?scale=1.5&angle=20` → wait 2.5 s → screenshot
`15-reselect-real-lasso` → report the lines and describe the marking (same kind as after the lasso, or another?) →
undo once.

At the end `notizbuch://debug/lassoxform?glow=default` (report the line: it names the app's default).

## 5. Cancel (default variant)

Tap an empty spot, `notizbuch://debug/lassoall` → wait 2 s → `notizbuch://debug/lassoxform?scale=0.6&angle=30&end=0`
→ wait 1.5 s → `notizbuch://debug/lassoxform?finish=cancel` → wait 2 s → screenshot `20-cancel` (expected: the ink
exactly as before; marking?) → report the „lassoxform:“ lines and `notizbuch://debug/lassoxform?glowinfo`.

## 6. Zoom 2 (default variant)

`notizbuch://debug/zoom?scale=2` → wait 1 s, tap an empty spot of the page far from the ink if one is visible,
`notizbuch://debug/lassoall` → wait 2 s → `notizbuch://debug/pinch?scale=1.5&angle=20` → wait 2.5 s → screenshot
`30-zoom2` → report the lines (Ergebnis, „Auswahl mit zwei Fingern“) → `notizbuch://debug/lassoxform?undo` →
`notizbuch://debug/zoom?scale=1`.

## 7. Real two fingers (default variant)

As on the real iPad: `notizbuch://debug/fingerlasso?off`, tap an empty spot, `notizbuch://debug/lassoall` → wait 2 s.

- 7a Two fingers around the middle of the selection, 100 pt apart, spread to 180 pt apart while turning them about 30°
  over 0.8 s → wait 2 s → screenshot `40-real` (expected: about 1.8× and turned, the page did not zoom; marking?) →
  report the „zwei Finger“ and „Auswahl mit zwei Fingern“ lines.
- 7b Right after, a second real gesture on the same selection: pinch the fingers together to about half their distance
  → wait 2 s → screenshot `41-real-second` → report the lines.
- 7c `notizbuch://debug/lassoxform?undo` twice → screenshot `42-real-undo` (all ink back and visible?).

## 8. Decide and package

8a. Choose the variant GLOW for the package, in this order:
1. `reselect`, if all hold: in 4.2, 15 and 7a there is a marking afterwards that fits the transformed ink (any kind:
   glow or dashed outline; not the old shape, not at the old place); 4.3 and 7b work („Ergebnis passt“ / the ink
   changes as expected); 4.4 moves the selection and its marking along; 4.5 and 7c bring all ink back visibly; 5 shows
   the ink unchanged; 6 „Ergebnis passt“; no crash.
2. Otherwise `deselect`, if all hold: after 4.2 there is no marking and no selection left („Auswahl beendet“; 4.3 says
   „keine Auswahl“), 4.5 brings all ink back visibly, 6 „Ergebnis passt“, no crash.
3. Otherwise no package: skip 8b and say why.

`end` and `off` are never chosen (they are only for comparison). Report which variant you chose and why.

8b. Package for the iPads (Release, signed, NOT installed). Load check first. Then, with `GLOW=<the variant from 8a>`:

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
plutil -insert BNSelectionGlow -string "$GLOW" "$APP/Info.plist"   # the variant chosen in 8a
codesign -f -s "$SHA" --entitlements $W/ent.plist "$APP"
codesign --verify --deep --strict "$APP"; echo "verify $?"
codesign -d --entitlements - "$APP" 2>&1 | grep -oE "application-identifier|team-identifier|get-task-allow|keychain-access-groups|[a-z.-]*icloud[a-z.-]*|aps-environment" | sort -u
plutil -extract CFBundleIdentifier raw "$APP/Info.plist"; plutil -extract CFBundleShortVersionString raw "$APP/Info.plist"; plutil -extract BNCommit raw "$APP/Info.plist"; plutil -extract BNSelectionGlow raw "$APP/Info.plist"
security cms -D -i "$APP/embedded.mobileprovision" > $W/prov.plist && plutil -extract Name raw $W/prov.plist && plutil -extract ProvisionedDevices json -o - $W/prov.plist
PK=$S/notizbuch-patches/lasso-zoom-$NUM && mkdir -p $PK
(cd $W/rel/Release-iphoneos && ditto -c -k --keepParent Notizbuch.app $PK/Notizbuch-$NUM.zip)
sed -e "s/__NUMMER__/$NUM/g" -e "s/__PAKET__/lasso-zoom-$NUM/g" $N/ipad-installieren.sh > $PK/ipad-installieren.sh
grep -c "__" $PK/ipad-installieren.sh      # must be 0
zsh -n $PK/ipad-installieren.sh; echo "syntax $?"
ls -la $PK
```

Report: exit codes, verify, the entitlement keys found, bundle id, version, BNCommit, BNSelectionGlow, the profile name
and its device UDIDs, the package listing. If the Release build or signing fails: report verbatim, don't try other
ways. No install on any device: that happens later from the MacBook Air, only after Mathias says so.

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
marking after each transform: kind, and whether it fits the transformed ink), build errors verbatim, anything
unexpected with its log lines. Then a short verdict: which variant, package built or not (and why). Keep the whole
report under about 50 KB.
