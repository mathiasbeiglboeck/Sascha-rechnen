# RC round on the MacBook Pro: eraser sizes and removing Claude's notes (9.12.)

Branch `claude/project-thread-g5a79k`. Mathias' wishes (9.12.):

1. The eraser comes in several sizes: the width chosen in the toolbar also sets the eraser's size. Radius on screen
   3, 5, 8, 16, 32 points for widths 1–5 (width 3, the default, is the eraser of before). Tapping a width while
   erasing keeps the eraser on; in eraser mode the width dots are drawn as rings.
2. Claude's handwritten notes (Annotate ink) can be removed at once, his own writing stays. The helper marks every
   stroke it writes with `"by":"claude"` in the stroke JSON; the app keeps that mark in the stroke's creation date
   (before 1970, `ClaudeInk` in StrokeCodec.swift) and sends `"by":"claude"` again when it uploads such a stroke
   (moved, undone). In the app: long-press the eraser button → “Remove Claude's Notes” (undo brings them back).

Everything runs against a throwaway local server (wrangler dev). No helper, no fake Claude. Nothing touches the real
server, the live helper, real folders or iCloud.

## Rules

- Only on the MacBook Pro. If `sysctl -n hw.model` prints `Mac15,12` (the Air): do nothing, report that.
- No changes of your own to the app or any code, no builds besides the ones below, nothing installed (brew, npm
  install, installers, curl | bash). `npx wrangler` only from the symlinked node_modules. No app changes or builds of
  your own on Mathias' messages: only this job.
- Never touch: the live helper (`~/Library/Application Support/BetterNotes-Helfer`, its launchd job; reading
  `helfer.log` for the load check is fine), real project folders (`~/Documents/ClaudeCode/*` except the checkout's
  `git fetch` and `Sascha/notizbuch-patches/radierer-*`), iCloud Drive, the real server (`*.workers.dev`),
  `Sascha/notizbuch-zugang.txt` (secret: never read, print or copy). No device (no `devicectl`).
- Load: before booting the simulator and before each xcodebuild, read `helfer.log` of the live helper (read only).
  Lernwort lines in the last 10 minutes → Sascha is practising: wait 10 minutes and check again.
- Simulator: only `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` (iPad Pro 11-inch M4), always by UDID, never `booted`. Before
  using it and before each xcodebuild: `pgrep -fl xcodebuild; pgrep -fl simctl`. If another session's xcodebuild or
  simctl runs (a bare `log stream` does not count), wait: check every 5 minutes, at most 30 minutes, then report. Don't
  touch other apps, servers or dialogs that aren't from this round. Never uninstall `de.beiglboeck.notizbuch`.
- Keep the Mac awake: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`. Report hosts/ports of servers only, never keys.
- All `notizbuch://…` links: `xcrun simctl openurl $SIM "<link>"`, then about 1.5 s before the next one. App log lines
  come from `$W/app.log` (step 3). “Report the lines” means: the matching lines from `$W/app.log` since the step began,
  with their times.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-g5a79k
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD)
COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)
DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)
echo "$NUM $COMMIT $DATE"          # report
git -C $REPO merge-base --is-ancestor 4208f38 FETCH_HEAD && echo "has 4208f38"   # must print it
W=$(mktemp -d /tmp/bn-radierer-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/radierer-1209 && mkdir -p $OUT
caffeinate -dimsu &
```

## 1. Debug build for the simulator (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
grep -E "error:|warning:" $W/build-main.log | grep -E "StrokeCodec|CanvasController|EditorView" | sort -u
```

Report every `error:` line verbatim (file:line: message) and the warnings from these files. If the build fails: stop
here, do step 9 (cleanup) and report.

## 2. Local server

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
B=http://127.0.0.1:8795
# wait until this answers with JSON:
curl -s -H "Authorization: Bearer testkey" $B/api/library | head -c 200
# Claude's strokes and plain ones to a document, and what the server has (local server only):
cs() { BASE=$B KEY=testkey $NODEBIN/node $N/test/radierer/claude-striche.mjs "$@"; }
```

## 3. The app in the simulator

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Claude-Tinte" OR eventMessage CONTAINS "Claudes Tinte")' > $W/app.log 2>&1 &
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
# The data container can move with an install: determine it again AFTER installing
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data); P="$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
xcrun simctl launch $SIM de.beiglboeck.notizbuch
xcrun simctl openurl $SIM "notizbuch://setup?url=http://127.0.0.1:8795&key=testkey"
```

If iPadOS asks “Open in …?”, tap Open. In the app's alert tap **Apply**; the settings open. Close them with
`notizbuch://debug/settings?close`, then `notizbuch://debug/folder` (top level).

## 4. Eraser sizes

- 4a `notizbuch://debug/new` (a new notebook opens). `notizbuch://debug/docs` → NB = the id of the new notebook
  (report its line).
- 4b For i = 0, 1, 2, 3, 4: `notizbuch://debug/tool?mode=eraser&edit&width=$i`, wait 1 s,
  `notizbuch://debug/erasertest`, wait 1 s → report the „Radierer-Debug: …“ line. Expected for i = 0…4:
  `Radius 3 pt, Kreis 6 pt breit …: N von 40 Strichen weg` with N = 3 (±1), then radius 5/10/N≈5, 8/16/N≈8,
  16/32/N≈16, 32/64/N≈32. (The test draws 40 thin strokes 1…40 screen points next to a point, erases once there and
  puts everything back; nothing is saved or synced.)
- 4c `notizbuch://debug/tool?mode=eraser&width=1` → screenshot `10-eraser-rings` (the five width dots in the toolbar
  should be rings, the second one darker). `notizbuch://debug/tool?mode=pen&width=1` → screenshot `11-pen-dots`
  (filled dots as before). Report what you see.
- 4d Real tap: `notizbuch://debug/tool?mode=eraser&width=2`. On the screenshot find the fifth (largest) width dot in
  the toolbar and tap it once with your simulator tool. Wait 1 s, `notizbuch://debug/status` → report the
  „Status-Debug: …“ line (expected: `Werkzeug eraser`), `notizbuch://debug/erasertest` → expected `Radius 32 pt`.
  Then `notizbuch://debug/tool?mode=pen`, tap the second width dot → `notizbuch://debug/status` → expected
  `Werkzeug pen`.

## 5. Claude's ink: self-test

`notizbuch://debug/claudeink?test` → report the „Claude-Tinte: Test: …“ line. Expected:
`Test: 13 von 13 ok; Entstehungsdatum nach dem Laden -3600.000 s ab 1970 (gesetzt -3600)`. If any check fails, the
line names it (`FEHLER: …`): report it verbatim — this is the key question of the round (does PencilKit keep the
creation date through saving, pk data and transforms?).

## 6. Claude's ink from the server, removed in the app, undone, moved

- 6a `notizbuch://debug/tool?mode=pen`. `cs add $NB 3` → report. Wait 4 s (the app gets them live), then
  `notizbuch://debug/claudeink` → report the line. Expected: `6 Striche, davon Claude 3`. Screenshot `20-claude-ink`
  (three blue lines on the right, three black ones on the left, around y 400 of page 1).
- 6b `notizbuch://debug/claudeink?remove&undo` → report both lines (`entfernt 3: vorher 6 Striche, davon Claude 3,
  nachher 3 Striche, davon Claude 0`, one second later `Rückgängig: 6 Striche, davon Claude 3`). Wait 5 s, `cs check
  $NB` → expected `total 6, claude 3, plain 3` (undo uploaded them again, with "by":"claude").
- 6c `notizbuch://debug/claudeink?remove` → expected `entfernt 3 …`. Wait 5 s, `cs check $NB` → expected
  `total 3, claude 0, plain 3`. Screenshot `21-removed` (only the black lines left).
- 6d Undo with the toolbar: tap the undo arrow in the toolbar once. Wait 5 s. `notizbuch://debug/claudeink` →
  expected `6 Striche, davon Claude 3`; `cs check $NB` → expected `claude 3`.
- 6e Only if your simulator tool can drag: `notizbuch://debug/tool?mode=lasso&edit`, `notizbuch://debug/lassoall`
  (selects all six; the menu may open by itself, that's fine). Drag from one of the blue strokes 150 pt to the right
  (straight, about 0.5 s). Wait 5 s. `notizbuch://debug/claudeink` → expected still `davon Claude 3`; `cs check $NB`
  → expected `claude 3` and `claudeX` about 120–150 larger than before (before: [420, 540]; page points, the
  canvas is scaled); `pk` 3 (moved strokes go up with PencilKit data). Screenshot `22-moved`. If the drag did not
  move anything, say so.
- 6f Long-press menu: `notizbuch://debug/tool?mode=pen`. If your tool can long-press: press the eraser button in the
  toolbar for about 1 s → screenshot `23-eraser-menu` (expected: a menu with “Remove Claude's Notes”). Tap that entry
  → screenshot `24-removed-flash` at once (flash “Removed Claude's notes”). Wait 5 s, `cs check $NB` → expected
  `claude 0, plain 3`. If your tool cannot long-press, use `notizbuch://debug/claudeink?remove` instead and say so.
  Also tap the eraser button once (short) → `notizbuch://debug/status` → expected `Werkzeug eraser` (a short tap
  still switches the eraser on); tap it again → `Werkzeug pen`.
- 6g `notizbuch://debug/claudeink?remove` once more → expected `entfernt 0` and the line count unchanged (nothing of
  Claude left); `notizbuch://debug/close`.

## 7. Package for the iPad Pro (Release, signed, NOT installed)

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
PK=$S/notizbuch-patches/radierer-$NUM && mkdir -p $PK
(cd $W/rel/Release-iphoneos && ditto -c -k --keepParent Notizbuch.app $PK/Notizbuch-$NUM.zip)
sed -e "s/__NUMMER__/$NUM/g" -e "s/__PAKET__/radierer-$NUM/g" $N/ipad-installieren.sh > $PK/ipad-installieren.sh
grep -c "__" $PK/ipad-installieren.sh      # must be 0
zsh -n $PK/ipad-installieren.sh; echo "syntax $?"
ls -la $PK
```

Report: exit codes, verify, the entitlement keys found (expected only application-identifier, team-identifier,
get-task-allow, maybe keychain-access-groups), bundle id, version, BNCommit, the package listing. If the Release build
or signing fails: report verbatim, don't try other ways.

## 9. Cleanup (always, also after a failure)

- Stop wrangler (`kill -TERM`, then `lsof -iTCP:8795 -sTCP:LISTEN` empty), the `log stream`, caffeinate.
- `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`; settings back: if `$W/prefs-backup.plist` exists copy it
  back to `$P`, else `plutil -remove syncURL "$P"; plutil -remove syncKey "$P"`.
- If this round booted the simulator: `xcrun simctl shutdown $SIM`.
- Copy to `$OUT`: screenshots, `app.log`, error/warning lines of both build logs, last 50 lines of `wrangler.log`.
  Then `rm -rf $W`. Keep `$PK`.

## Report

Per step: done or failed, the values and log lines asked for, screenshot names and what you see on them; build
errors verbatim; whether your simulator tool could tap, drag and long-press; anything unexpected with its log lines.
