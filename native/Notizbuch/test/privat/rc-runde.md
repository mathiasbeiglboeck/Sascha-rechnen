# RC round on the MacBook Pro: gray ink only Mathias sees

Branch `claude/project-thread-f2go5q` (commit given in the job, or newer). Mathias' wish (18.12.): "wenn ich etwas in
Grau schreibe, dass das dann nur ich sehe und die anderen nicht … wenn ich das File geteilt habe mit jemandem".

- Server: gray strokes (the palette's gray, not Claude's ink) go only to the main account (his devices, his helper).
  Guests with a link and other accounts (Walter, shared folders) never get them. Gray written by guests or other
  accounts is stored with `"offen":true` and stays visible to everyone.
- App: it remembers such open gray in the stroke itself (ink alpha 254/255, looks like 1) and sends `"offen":true` again
  when it uploads the stroke once more (moved with the lasso, or after inserting/deleting pages: every stroke below gets
  a new ID). Without that, Walter's gray in Mathias' app would turn into Mathias' private gray on the next upload and
  vanish for Walter. The server and the helper also count gray with alpha 254/255 as open (an older app on another of
  Mathias' devices doesn't know the field but keeps the alpha). Exports from Mathias' app (page as PDF or image, everything as PDF) leave his private gray out; the
  share menu says so in a section title "Gray ink is only visible to you" (only in Mathias' edition).
- Helper and server tests ran in the cloud (all green); this round is about the app.

This round: the builds, the app's self-test (real PencilKit), and a notebook in a folder Mathias shares with Walter, on a
throwaway local server: four lines on page 1 (black and wavy gray by Mathias, straight gray and blue by Walter). Mathias'
Debug app inserts a page before page 1, so it uploads all four again with new IDs. Afterwards Walter must still see his
gray line and never Mathias' wavy one. Plus a look at Walter's app (built and installed by step 1) and the two share
menus.

## Rules

All rules of `test/undo/rc-runde.md` apply unchanged (read its "Rules" section from the same commit): only the MacBook
Pro; only simulator `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` by UDID; load check in the live helper's `helfer.log` first
(read only); wait while another session's xcodebuild/simctl runs; never touch the live helper, real project folders,
iCloud Drive, the real server or `Sascha/notizbuch-zugang.txt`; never uninstall `de.beiglboeck.notizbuch`; no installs
on real devices, no archive or upload, no code changes of your own; never answer keychain or "SimulatorTrampoline"
dialogs; `caffeinate` during the round. Walter's app (`de.beiglboeck.notizbuch.walter`) is installed by step 1; if it
was on the simulator before, its settings are backed up in step 6 and restored in step 10, otherwise step 10 uninstalls
it. `$W/walter-link.txt` and `$W/stand.json` hold Walter's key for the test server: never print, copy or report them.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-f2go5q
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM
W=$(mktemp -d /tmp/bn-grau-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/grau-privat-$NUM && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch.walter >/dev/null 2>&1 && echo walter-da > $W/walter-vorher
```

## 1. Builds (must)

Exactly step 1 of `test/undo/rc-runde.md` (Debug for the simulator into `$W/dd`, Walter's simulator build with
`BN_NUMBER=$NUM ./build-walter.sh simulator $SIM`, Release compiled for the simulator without signing), but the last
grep with `grep -E "PrivateInk|StrokeCodec|PDFExport|CanvasController|EditorView|Ask\.swift"`. Expected: all three exit
0. Report every `error:` line verbatim. If a build fails: stop, do step 10, report.

## 2. Local server

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --inspector-port 9235 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
echo $! > $W/wrangler.pid
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"
# wait (max 2 min) until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
```

## 3. Mathias' Debug app (no edition override)

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Privat-")' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
xcrun simctl terminate $SIM de.beiglboeck.notizbuch 2>/dev/null
xcrun simctl launch $SIM de.beiglboeck.notizbuch
xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"
O() { xcrun simctl openurl $SIM "notizbuch://debug/$1"; sleep 1.5; }
```

Tap Open (if iOS asks) and Apply; close the settings with `O "settings?close"`. Below, `O X` opens
`notizbuch://debug/X` (these links reach only Mathias' app, never Walter's).

## 4. The shared notebook (on the server)

```sh
cd $N && BASE=$B KEY=testkey STATE=$W/stand.json LINK=$W/walter-link.txt PHASE=vorher $NODEBIN/node test/privat/szenario.mjs > $W/szenario-vorher.log 2>&1; echo "exit $?"; cat $W/szenario-vorher.log
DOC=$(head -1 $W/szenario-vorher.log | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).doc))'); echo $DOC
```

Expected: exit 0, `5 ok, 0 FAIL` (Walter and a link guest get three lines, Mathias all four; the server made Walter's
gray open). The script created Walter's account, Mathias' folder "Geteilt" shared with him, and the notebook "Grau-Test"
in it with four lines on page 1, 150, 220, 290 and 360 points below the top of the page: black (Mathias), gray WAVY
(Mathias, private), gray straight (Walter), blue (Walter).

## 5. Mathias' app: all four lines, the self-test, the share menu

- 5a Wait 25 s (the library sync), `O "folder?name=Geteilt"`, then `O "open?id=$DOC"` (if app.log says
  `open: kein Dokument`, wait 20 s and try again) → screenshot `g01-mathias`: page 1 with four lines from the top:
  black, gray wavy, gray straight, blue.
- 5b `O "privat?liste"` → app.log `Privat-Liste: 4 Striche, 2 Seiten: …`. Expected, in this order (y and the colors may be off in the last digit):
  `Seite 1 y 150 nicht grau (…)`, `Seite 1 y 220 grau privat (0.66 0.66 0.68 a 1.0000)`,
  `Seite 1 y 290 grau offen (0.66 0.66 0.68 a 0.9961) ↑offen`, `Seite 1 y 360 nicht grau (…)`. Report the line verbatim.
- 5c `O privat` → app.log `Privat-Test: 19 von 19 ok | …` (the self-test of the real PencilKit: the open mark survives
  arriving, saving and loading, moving, the canvas scale, uploading, another device; export without private gray).
  Report the whole line verbatim; every `FEHLER` matters.
- 5d Tap the share button in the toolbar (square with an arrow up) → the menu: on top the section title "Gray ink is
  only visible to you", under it "Share Live (Link)", "This Page as PDF", "This Page as Image", "Everything as PDF",
  then "Send to Claude", "Send to ChatGPT" → screenshot `g02-teilen`. Close it (tap outside), tap nothing in it.

## 6. Walter's app: three lines, no wavy gray

```sh
CW=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch.walter data)
[ -f $W/walter-vorher ] && cp "$CW/Library/Preferences/de.beiglboeck.notizbuch.walter.plist" $W/walter-prefs-backup.plist 2>/dev/null
xcrun simctl terminate $SIM de.beiglboeck.notizbuch.walter 2>/dev/null
xcrun simctl launch $SIM de.beiglboeck.notizbuch.walter
xcrun simctl openurl $SIM "$(cat $W/walter-link.txt)"      # Walter's setup link (never print it)
```

Tap Open (if iOS asks) and Apply, then close the settings by tapping (debug links don't reach this app). Wait 25 s.
In Walter's library open the folder "Geteilt" (shared by Mathias) and the notebook "Grau-Test" by tapping →
screenshot `w01-walter`. Expected: page 1 with THREE lines: black, then a gap where Mathias' app shows the wavy gray
line, gray straight, blue. No wavy line. Then tap his share button → the menu starts with "Share Live (Link)", no
section title above it, no "Send to …" entries → screenshot `w02-walter-teilen`; close it (tap outside).

## 7. Mathias inserts a page before page 1

```sh
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
xcrun simctl launch $SIM de.beiglboeck.notizbuch
```

- 7a `O "open?id=$DOC"`, wait 5 s, `O "pages?insert=0"` → app.log `pages: ok`. Wait 10 s → screenshot `g03-eingefuegt`
  (a blank page 1; the lines are now on page 2).
- 7b `O "privat?liste"` → `Privat-Liste: 4 Striche, 3 Seiten: …`, the same four as in 5b but each with `Seite 2`:
  the wavy one still `grau privat … a 1.0000`, Walter's still `grau offen … a 0.9961 ↑offen`. Report verbatim.
- 7c What the server has now (waits up to 150 s until the app has uploaded the moved lines):

```sh
cd $N && BASE=$B KEY=testkey STATE=$W/stand.json PHASE=nachher $NODEBIN/node test/privat/szenario.mjs > $W/szenario-nachher.log 2>&1; echo "exit $?"; cat $W/szenario-nachher.log
```

Expected: exit 0, `9 ok, 0 FAIL`: the four old IDs deleted, four new ones on page 2; Mathias' wavy gray came back
without `offen` (private), Walter's straight gray with `offen` (visible to him); Walter (a new device and his device
from before) and a link guest get black, Walter's gray and blue, never the wavy line. (In the cloud, an "old app" that
doesn't send `offen` fails four of these checks: Walter's gray would vanish for him; with the alpha mark alone it
passes.) The line for Walter's gray says `(Feld offen: ja, Deckkraft 0.996)`. Report the output verbatim.

## 8. Walter's app after the change

`xcrun simctl launch $SIM de.beiglboeck.notizbuch.walter` (back to the foreground), wait 20 s → screenshot
`w03-walter-nachher` (the notebook now has a blank page 1). Scroll down to page 2 if your tool can (drag upwards on the
page with one finger) → screenshot `w04-walter-seite2`: black, gray straight, blue; no wavy line. If you can't scroll,
say so; 7c checks the same on the server.

## 9. Report

FETCH_HEAD, `$NUM`, the three build results with every `error:` line, the outputs of 4 and 7c, the `Privat-Test` line
(5c) and both `Privat-Liste` lines (5b, 7b) verbatim, each of 5a, 5d, 6, 7a, 8 (✓ or what differs, with the screenshot
name), whether tapping and scrolling worked, and the path of `$OUT`. Write the same report to `$OUT/bericht.md`.

If something fails: don't fix code. Report what you saw (screenshot, the app.log lines around it, the scenario output).

## 10. Cleanup

```sh
kill $(cat $W/wrangler.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty now
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
xcrun simctl terminate $SIM de.beiglboeck.notizbuch.walter 2>/dev/null
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"   # its settings as before
if [ -f $W/walter-vorher ]; then
  CW=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch.walter data)
  [ -f $W/walter-prefs-backup.plist ] && cp $W/walter-prefs-backup.plist "$CW/Library/Preferences/de.beiglboeck.notizbuch.walter.plist"
else
  xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter      # installed by this round only
fi
rm -f $W/walter-link.txt $W/stand.json
cp $W/app.log $W/szenario-*.log $W/build-*.log $OUT/ 2>/dev/null
```

Leave `de.beiglboeck.notizbuch` installed (the new Debug build) and the simulator booted as it was. `$W` can go after
the report. "Grau-Test" stays in the app's test library (the simulator's throwaway library); that is fine.
