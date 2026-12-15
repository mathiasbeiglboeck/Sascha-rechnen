# RC round on the MacBook Pro: Pencil Pro squeeze = lasso, menu can be hidden completely (15.12.)

Branch `claude/project-thread-0t06nt` (= `claude/project-thread-ti8c3h` a81753f, the current app base, plus main's web
apps, plus this round's commits). App only: no server, no helper involved.

Mathias' wish (15.12.), only for iPads with an Apple Pencil Pro, only in his edition (Walter's edition unchanged):

1. **Squeeze** switches the lasso on and off (until now it hid all menus). Double tap stays the eraser.
2. A **button** in the toolbar hides the menu. Then only the **clock** (top left) and the **battery** (top right) stay
   at the top: no toolbar, no tabs, no date, no Wi-Fi, no search field.
3. Tapping the **battery** brings the menu back; tapping the **clock** goes back to the library.

Built: `PencilPro.swift` knows the Pencil Pro iPads by model identifier (the simulator "iPad Pro 11-inch (M4)" reports
`iPad16,3`); any squeeze also marks the device as a Pencil Pro device. On such a device the rightmost toolbar button is
now a chevron pointing up (accessibility label "Hide Menu") instead of the two arrows of the minimal menu; the minimal
menu does not exist there. Tapping the date hides the menu the same way. With the menu hidden, squeeze and double tap
show a short hint ("Lasso", "Pen", "Eraser"). Opening a document always shows the menu again. iPads without Pencil Pro
(iPad mini, old 12.9″) keep everything as before (minimal menu, date, battery = pen ↔ eraser).

Debug links: `notizbuch://debug/tool?pencilpro=0|1` (pretend no/yes Pencil Pro until the next launch; a squeeze sets
it back to yes), `notizbuch://debug/status?tap=clock|date|device|squeeze` (device = tap on Wi-Fi/battery). Half a second
after a status link the log has a line `Status-Debug: … → Editor …, Leiste an|aus (eingeklappt ja|nein), Menüs …,
Übersicht …, Werkzeug pen|lasso|eraser|pointer, Hinweis <text>|-, Pencil Pro ja|nein (<model>), nur Uhr und Akku ja|nein`.

## Rules

- Only on the MacBook Pro. If `sysctl -n hw.model` prints `Mac15,12` (the Air): do nothing, report that.
- No changes of your own to the app or any code, no builds besides the ones below, nothing installed (brew, npm
  install, installers, curl | bash). No app changes or builds of your own on Mathias' messages: only this job.
- Never touch: the live helper (`~/Library/Application Support/BetterNotes-Helfer`, its launchd job; reading
  `helfer.log` for the load check is fine), real project folders (`~/Documents/ClaudeCode/*` except the checkout's
  `git fetch` and `Sascha/notizbuch-patches/pencilpro-*`), iCloud Drive, the real server (`*.workers.dev`),
  `Sascha/notizbuch-zugang.txt` (secret: never read, print or copy). No device (no `devicectl`). Never
  `git checkout/reset/pull/merge` in `Sascha/notizbuch-build` (fetch only).
- Load: before booting the simulator and before each xcodebuild, read `helfer.log` of the live helper (read only).
  Lernwort lines in the last 10 minutes → Sascha is practising: wait 10 minutes and check again.
- Simulator: only `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` (iPad Pro 11-inch M4), always by UDID, never `booted`. Before
  using it and before each xcodebuild: `pgrep -fl xcodebuild; pgrep -fl simctl`. If another session's xcodebuild or
  simctl runs (a bare `log stream` does not count; the Walter thread may be uploading its build 343 from this Mac),
  wait: check every 5 minutes, at most 30 minutes, then report. Don't touch other apps, servers or dialogs that aren't
  from this round. Never uninstall `de.beiglboeck.notizbuch` (it holds other threads' test library).
- Keep the Mac awake: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`.
- All `notizbuch://…` links: `xcrun simctl openurl $SIM "<link>"`, then about 1.5 s before the next one. App log lines
  come from `$W/app.log` (step 2). "Report the line" means: the matching line from `$W/app.log` since the step began,
  with its time.
- Taps: with your simulator tool (finger), in screen points of the simulator window. If a tap does not hit, say so,
  use the debug link named in the step instead, and go on.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
REPO=$S/notizbuch-build            # fetch only
git -C $REPO fetch origin claude/project-thread-0t06nt
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD)
COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)
DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)
echo "$NUM $COMMIT $DATE"          # report; NUM must be > 343
git -C $REPO merge-base --is-ancestor a81753f FETCH_HEAD && echo "has a81753f"   # must print it
W=$(mktemp -d /tmp/bn-pencilpro-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/pencilpro-1512 && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
```

## 1. Debug build for the simulator (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
grep -E "error:" $W/build-main.log | sort -u
grep -E "warning:" $W/build-main.log | grep -E "EditorView|StatusLine|PencilPro|TabsModel|CanvasController" | sort -u
```

Report every `error:` line verbatim (file:line: message) and the warnings from these files. If the build fails: stop
here, do step 6 (cleanup) and report the errors verbatim (they come back to the cloud thread, which fixes them).

## 2. The app in the simulator

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND eventMessage CONTAINS "-Debug:"' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
# The data container can move with an install: determine it again AFTER installing
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data); P="$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
plutil -remove menuCollapsed "$P" 2>/dev/null; plutil -remove pencilProSqueezed "$P" 2>/dev/null; true
cp $N/test/links.pdf "$C/Documents/pencilpro-test.pdf"     # for the search step 3h
xcrun simctl launch $SIM de.beiglboeck.notizbuch
```

If iPadOS asks "Open in …?" at the first link, tap Open. The simulator must be in portrait.

## 3. Pencil Pro device (the simulator is an iPad Pro M4)

- 3a `notizbuch://debug/new` (a new notebook opens), `notizbuch://debug/tool?mode=pen&edit`,
  `notizbuch://debug/fingerlasso?ink` (probe ink, so the page is not empty), `notizbuch://debug/tool?mode=pen`,
  `notizbuch://debug/status` → report the line. Expected: `Leiste an`, `Werkzeug pen`, `Pencil Pro ja (iPad16,3)`,
  `nur Uhr und Akku nein`. Screenshot `01-bar`: the top line shows clock and date (left), the tab, Wi-Fi if any
  (right); below it the toolbar. Its rightmost button (after the share button and a thin divider) is a chevron
  pointing UP, not two diagonal arrows. `notizbuch://debug/docs` → NB = the id of the new notebook (report its line).
- 3b Squeeze: `notizbuch://debug/status?tap=squeeze` → report the line (expected `Werkzeug lasso`, `Hinweis -`: the
  toolbar shows the tool, so no hint) → screenshot `02-squeeze-lasso` (lasso button in the toolbar highlighted). Again
  `…?tap=squeeze` → expected `Werkzeug pen`. Report the lines.
- 3c Real tap on the chevron (rightmost toolbar button) → wait 1 s → screenshot `03-hidden`, then
  `notizbuch://debug/status` → expected `Leiste aus`, `nur Uhr und Akku ja`. On the screenshot: no toolbar, no tab;
  at the top only the time (top left, WITHOUT the date) and a battery symbol (top right, the simulator has no battery
  level, so a full battery without percentage), no Wi-Fi symbol. Report the screen positions of time and battery.
  Wait 3 s more and take `03b-hidden-later` (the home indicator at the bottom may fade; report whether it is visible).
- 3d Squeeze while hidden: `…?tap=squeeze` → report the line (expected `Werkzeug lasso`, `Hinweis Lasso`) and take
  screenshot `04-hidden-squeeze` right after the link (a small hint "Lasso" near the top, for 0.9 s; if it is already
  gone on the screenshot, say so). `…?tap=squeeze` again → expected `Werkzeug pen`, `Hinweis Pen`.
- 3e Real tap on the battery symbol (top right) → wait 1 s → screenshot `05-back`, `notizbuch://debug/status` →
  expected `Leiste an`, `nur Uhr und Akku nein`, `Werkzeug pen`; toolbar and tab back, date back. If the tap misses:
  `…?tap=device` and say so.
- 3f Date: real tap on the date in the top line (right of the time) → wait 1 s → screenshot `06-date-hidden` (expected
  the same as 03: only time and battery) and `notizbuch://debug/status` (expected `Leiste aus`, `nur Uhr und Akku
  ja`). Then real tap on the TIME (top left) → wait 1.5 s → screenshot `07-library`, `notizbuch://debug/status` →
  expected `Editor zu` (the library is shown).
- 3g `notizbuch://debug/open?id=$NB` → wait 1.5 s → screenshot `08-reopened` (expected: toolbar visible again),
  `notizbuch://debug/status` → `Leiste an`.
- 3h Battery with the menu shown (unchanged: pen ↔ eraser): `…?tap=device` → expected `Werkzeug eraser`, again →
  `Werkzeug pen`. Report the lines.
- 3i Search field goes with the menu: `notizbuch://debug/status?tap=clock` (to the library), wait 2 s,
  `notizbuch://debug/import?file=pencilpro-test.pdf` (a PDF document opens; if not, say so and skip 3i), wait 3 s,
  `notizbuch://debug/find?q=link` → report the "Find-Debug" line (any match count is fine), screenshot `09-find`
  (search field under the toolbar). Real tap on the chevron → screenshot `10-find-hidden` (expected: no search field,
  only time and battery). Real tap on the battery → screenshot `11-find-back` (toolbar AND search field back with the
  same text). `notizbuch://debug/find?close`, then `notizbuch://debug/open?id=$NB`.
- 3j No minimal menu on a Pencil Pro device: `notizbuch://debug/tool?collapsed=1` → screenshot `12-collapsed-ignored`
  (expected: still the full toolbar with the chevron, NO column at the left edge), `notizbuch://debug/status` →
  `eingeklappt ja`, `Leiste an`. Then `…?collapsed=0`.
- 3k Landscape, only if your simulator tool can rotate: rotate to landscape, real tap on the chevron → screenshot
  `13-landscape-hidden` (time top left, battery top right), real tap on the battery → menu back; rotate back to
  portrait. Otherwise say that you skipped it.

## 4. iPad without Pencil Pro (pretended) and Walter's edition: unchanged

- 4a `notizbuch://debug/tool?pencilpro=0` → screenshot `20-no-pencilpro` (expected: the rightmost toolbar button is
  again the two diagonal arrows of the minimal menu), `notizbuch://debug/status` → `Pencil Pro nein (iPad16,3)`.
- 4b Real tap on the date → screenshot `21-no-pencilpro-date` (expected as before 15.12.: toolbar gone, the top line
  keeps time AND date, no battery in the simulator), status → `Leiste aus`, `nur Uhr und Akku nein`. `…?tap=device` →
  expected `Werkzeug eraser`, `Leiste aus` (the battery does NOT bring the menu back here), `Hinweis Eraser`;
  `…?tap=device` again → `Werkzeug pen`. Real tap on the date → toolbar back (`Leiste an`).
- 4c `notizbuch://debug/tool?collapsed=1` → screenshot `22-no-pencilpro-mini` (expected: the minimal menu column at the
  left edge, as before), then `…?collapsed=0`.
- 4d `…?tap=squeeze` → expected `Werkzeug lasso` and `Pencil Pro ja` (a squeeze proves a Pencil Pro), screenshot
  `23-squeeze-proves` (rightmost button is the chevron again). `…?tap=squeeze` → `Werkzeug pen`.
- 4e Walter's edition: `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`,
  `xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter`, `notizbuch://debug/open?id=$NB` →
  screenshot `24-walter` (expected: full toolbar, NO chevron and NO minimal-menu arrows at the right end; no pointer
  pen). `notizbuch://debug/status?tap=squeeze` → `Werkzeug lasso`; `…?tap=date` → `Leiste an` (the date does nothing
  there); `…?tap=squeeze` → `Werkzeug pen`. `notizbuch://debug/tool?bar=1` (just in case). Then
  `xcrun simctl terminate …` and `xcrun simctl launch $SIM de.beiglboeck.notizbuch` (normal edition again),
  `notizbuch://debug/close`.

## 5. Package for Mathias' iPad Pro (Release, signed, NOT installed)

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
PK=$S/notizbuch-patches/pencilpro-menue-$NUM && mkdir -p $PK
(cd $W/rel/Release-iphoneos && ditto -c -k --keepParent Notizbuch.app $PK/Notizbuch-$NUM.zip)
sed -e "s/__NUMMER__/$NUM/g" -e "s/__PAKET__/pencilpro-menue-$NUM/g" $N/ipad-installieren.sh > $PK/ipad-installieren.sh
grep -c "__" $PK/ipad-installieren.sh      # must be 0
zsh -n $PK/ipad-installieren.sh; echo "syntax $?"
ls -la $PK
```

Report: exit codes, verify, the entitlement keys found (expected only application-identifier, team-identifier,
get-task-allow, maybe keychain-access-groups), bundle id, version, BNCommit, the profile name and whether the iPad Pro
UDID `00008132-001439343C45001C` is among its devices, the package listing. If the Release build or signing fails:
report verbatim, don't try other ways. No install on any device: that happens later from the MacBook Air, only after
Mathias says so.

## 6. Cleanup (always, also after a failure)

- Stop the `log stream` (`kill $(cat $W/logstream.pid)`) and caffeinate (`kill $(cat $W/caffeinate.pid)`).
- `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`; settings back: if `$W/prefs-backup.plist` exists copy it
  back to `$P`, else `plutil -remove menuCollapsed "$P"; plutil -remove pencilProSqueezed "$P"`. Remove
  `"$C/Documents/pencilpro-test.pdf"`.
- If this round booted the simulator: `xcrun simctl shutdown $SIM`.
- Copy to `$OUT`: screenshots, `app.log`, the error/warning lines of both build logs. Then `rm -rf $W`. Keep `$PK`.

## Report

Per step: done or failed, the values and log lines asked for, screenshot names and what you see on them (especially
01, 03 and 05: what is in the top line, and the rightmost toolbar button), build errors verbatim, which gestures your
simulator tool could do (tap, rotate), anything unexpected with its log lines.
