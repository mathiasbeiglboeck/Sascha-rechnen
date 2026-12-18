# RC round on the MacBook Pro: the lasso list always, with short names (wish of 16.12.)

Branch `claude/project-thread-ti8c3h` (the commit that adds this file, or newer). Mathias, 16.12.: after a lasso the
menu must always be the app's own list with all entries at once, short names ("Typeset, + Space, Edit, Edit+,
Annotate, Ask … plus scissors, copy, trash"). On his iPad, Walter's app showed UIKit's paged edit menu instead, with
the long names ("Typeset Handwriting into LaTeX" …) and an arrow to page on. Likely cause: on a real iPad, iPadOS adds
commands (UICommand) and deferred entries (Look Up, Translate …) to the menu; until now any such entry made the app
fall back to UIKit's menu. The simulator does not add them, so earlier rounds always saw the list.

Changes (InkCanvasView.swift, CanvasController.swift):
- The list drops what it can't run (deferred entries, unknown commands) instead of falling back. Commands with a known
  title (Cut, Copy, Delete, Duplicate, Paste) become list entries unless the list has one with that symbol already.
- Walter's edition: from PencilKit only scissors, copy, trash, whatever iPadOS adds.
- Claude's entries now carry the short name as their title everywhere (also in UIKit's menu, which only comes now when
  the list does not fit on the screen); the long name stays for VoiceOver.
- Debug link `notizbuch://debug/menuextras?on=1|0` adds what iPadOS adds on the iPad (a "Look Up" command, a second
  "Copy" command, a deferred "Translate", an action "Copy as Text") to every selection menu, until the app quits.

Everything runs against a throwaway local server (wrangler dev) and the test helper of round 4 with the fake Claude.
Nothing touches the real server, the live helper, real folders or iCloud.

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
  step 3 and restored in step 9. Walter's own app is not installed in this round.
- Keep the Mac awake for the round: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`. Report only hosts/ports of servers, never keys.
- No upload and no change in App Store Connect in this round. Uploading is step 10 and only after Mathias writes "ja"
  in the thread.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-ti8c3h
git -C $REPO rev-parse FETCH_HEAD  # report it
git -C $REPO show FETCH_HEAD:native/Notizbuch/test/walter/rc-runde-5.md > /dev/null && echo "round file there"
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM   # build number, must be > 344
W=$(mktemp -d /tmp/bn-walter5-XXXX)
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
grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log | grep -E "InkCanvasView|CanvasController" | sort -u
```

Expected: both exit 0. Report every `error:` line verbatim (and the listed warnings). If a build fails: stop, do
step 9, report.

## 2. Local server and the test helper of round 4 (a LaTeX project "Thesis" with `main.tex`)

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
echo $! > $W/wrangler.pid
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"
# wait (max 2 min) until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
cd $N && BASE=$B KEY=testkey DELAY=20 $NODEBIN/node test/walter/fotos-sim-helfer.mjs > $W/sim-helfer.json 2> $W/sim-helfer.err &
echo $! > $W/sim-helfer.pid
# wait (max 4 min) until $W/sim-helfer.json has a line, then:
DOC=$($NODEBIN/node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").split("\n")[0]).doc)' $W/sim-helfer.json); echo $DOC
```

## 3. Mathias' Debug app as Walter's edition (debug links only reach this app)

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "InkCanvasView")' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter
xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"
```

Tap Open (if iOS asks) and Apply; close the settings with `notizbuch://debug/settings?close`. Below, `open X` means
`xcrun simctl openurl $SIM "notizbuch://debug/X"`; give the app 1–2 s after each. "Report the lines" means the app.log
lines containing „Menü mit allen Einträgen“, „Liste ohne“, „Menü nach dem Lasso“ and „Bearbeiten-Menü“ since the
step began, verbatim.

## 4. Walter's edition

- 4a `open open?id=$DOC` (the document "main"; if app.log says "open: kein Dokument": `open docs` and take the id of
  "main" in Thesis from app.log), `open tool?mode=lasso&edit`, `open fingerlasso?ink`, `open lassoall` → wait 2 s →
  screenshot `m01-walter-list`. Expected: the app's list opens by itself below the probe ink, with exactly these
  entries: Typeset, + Space, Edit, Edit+, Annotate, Annotate+, Ask, Ask+ (as short words) and the symbols scissors,
  copy, trash. No Suggestion, no entries with −, no duplicate symbol, no arrow to page on. Log: „Menü mit allen
  Einträgen: Typeset | + Space ‖ Edit | Edit+ ‖ Annotate | Annotate+ ‖ Ask | Ask+ ‖ Cut | Copy | Delete“ (PencilKit's
  three may differ in order) and „Menü nach dem Lasso: geht auf (Liste)“. Report the lines.
- 4b Tap an empty spot of the page far away from the ink (≥ 300 pt below it), wait 1 s. `open menuextras?on=1` (log
  „Asks-Debug: menuextras: an“), `open lassoall` → wait 2 s → screenshot `m02-walter-extras`. Expected: the same list as
  in 4a, nothing more (no Look Up, Translate, Copy as Text), and NOT UIKit's dark edit menu with an arrow. Log: „Liste
  ohne: Copy“ and the same „Menü mit allen Einträgen: …“ line as 4a. Report the lines. (Before this change the log
  said „Bearbeiten-Menü“ here and UIKit's menu came.)
- 4c Real tap on **Ask** in the open list → wait 3 s → screenshot `m03-walter-ask`. Expected: the list closes (log
  „… geht zu (gewählt: Ask)“) and a question bubble appears at the selection. Report the lines. The fake Claude may
  answer within ~40 s; no need to wait for it.

## 5. Mathias' edition (same Debug app, without the override)

```sh
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
xcrun simctl launch $SIM de.beiglboeck.notizbuch
```

- 5a As 4a (`open open?id=$DOC`, `open tool?mode=lasso&edit`, `open fingerlasso?ink`, `open lassoall`) → screenshot
  `m04-mathias-list`. Expected: the list with Typeset, + Space, Edit−, Edit, Edit+, Suggestion−, Suggestion,
  Suggestion+, Annotate−, Annotate, Annotate+, Ask−, Ask, Ask+ and the symbols scissors, copy, trash, duplicate.
  Report the lines.
- 5b Tap far away from the ink, 1 s, `open menuextras?on=1` (it is off again after the relaunch), `open lassoall` →
  2 s → screenshot `m05-mathias-extras`. Expected: the same list plus one text entry "Copy as Text" in a group of its
  own; no Look Up, no Translate, no second copy symbol, no UIKit menu. Log: „Liste ohne: Look Up, Copy,
  UIDeferredMenuElement“ (order may differ). Report the lines.
- 5c Tap far away from the ink, `open menuextras?on=0`, `open fingerlasso?off`, `open tool?mode=pen`, `open close`.

## 6. Archive for TestFlight (must; uploads nothing)

```sh
cd $N && BN_NUMBER=$NUM ./build-walter.sh archive > $W/archive.log 2>&1; echo "exit $?"
X=$N/build-walter/Notizbuch-Walter.xcarchive
plutil -extract ApplicationProperties.CFBundleShortVersionString raw $X/Info.plist   # 1.294
plutil -extract ApplicationProperties.CFBundleVersion raw $X/Info.plist              # $NUM
plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.0 raw $X/Products/Applications/Notizbuch.app/Info.plist  # notizbuch-walter
plutil -extract CFBundleIcons~ipad.CFBundlePrimaryIcon.CFBundleIconName raw $X/Products/Applications/Notizbuch.app/Info.plist  # AppIconWalter
cp -R $X $OUT/ && cp $W/*.log $OUT/
```

Keep `$W`: step 10 uploads from `$N`.

## 7. Report

FETCH_HEAD, `$NUM`, both build results with every `error:` line, each of 4a–5b (✓ or what differs, with the
screenshot name and the reported lines), the archive result with the four values, and the path of `$W`.

## 8. If something fails

Don't fix code. Report what you saw (screenshot, the app.log lines around it).

## 9. Cleanup

```sh
kill $(cat $W/sim-helfer.pid) $(cat $W/wrangler.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty now
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"   # its sync settings as before
```

Leave `de.beiglboeck.notizbuch` installed. Copy `$W/app.log` and `$W/sim-helfer.err` to `$OUT`. Keep `$W` until step 10
is done.

## 10. Upload (only after Mathias writes "ja" in the thread)

```sh
cd $N && ./build-walter.sh upload > $W/upload.log 2>&1; echo "exit $?"; tail -5 $W/upload.log
```

Xcode on the Pro must have Mathias' Apple account (signed in again 15.12.); if the upload fails with code 70, stop and
report. Keychain prompts (codesign) are Mathias' to confirm on the Pro; never click dialogs. The group "Intern" gets the
build by itself; for Walter it has to be added to the group "Walter" in App Store Connect afterwards.
