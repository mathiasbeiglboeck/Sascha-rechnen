# RC round on the MacBook Pro: "Remove Claude's Marks" (18.12.)

Branch `claude/project-thread-c1bmc8` (commit given in the job, or newer). Mathias' wish (18.12.): "a button in the menu
that deletes all marks that came from questions to Claude in the document".

- In the app: long-press the eraser button (toolbar; minimal menu at the left; on the iPhone the tool menu) → next to
  "Remove Claude's Notes" now **"Remove Claude's Marks"** (speech-bubble symbol, red). It removes every finished speech
  bubble of the open document (answered or failed) with its answer, like the trash button of each answer card. Bubbles
  of questions still waiting or in progress stay. Claude's ink stays (that is "Remove Claude's Notes"). A short flash:
  "Removed 4 marks · 1 still running".
- Undo (↶ in the toolbar) brings them back, redo (↷) removes them again. At first they are only hidden on this device
  (`Ask.cleared`, debug state "weggeräumt"); the server and the other devices lose them only once the step falls off
  the undo stack (document closed, tab switch, strokes from elsewhere, page changes), when the app goes to the
  background, or at the next start if the app was killed before. Then they are deleted like with the trash button.
- App only: no server or helper change. Walter's edition has the same menu entry.

Everything runs against a throwaway local server (wrangler dev). No helper and no Claude: the script
`test/marken/antworten.mjs` plays the Mac's helper (answers open questions with "Test answer N (marks round)") and lists
what the server still has. Nothing touches the real server, the live helper, real folders or iCloud.

## Rules

All rules of `test/undo/rc-runde.md` apply unchanged (read its "Rules" section from the same commit): only the MacBook
Pro; only simulator `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` by UDID; load check in the live helper's `helfer.log` first
(read only); wait while another session's xcodebuild/simctl runs; never touch the live helper, real project folders,
iCloud Drive, the real server or `Sascha/notizbuch-zugang.txt`; never uninstall `de.beiglboeck.notizbuch`; no installs
on real devices, no archive or upload, no code changes of your own (also not on Mathias' messages); never answer keychain
or "SimulatorTrampoline" dialogs; `caffeinate` during the round. All `notizbuch://…` links: `O <path>` below (about 1.5 s
each). "Report the lines" means the matching lines of `$W/app.log` since the step began, with their times.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-c1bmc8
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM
W=$(mktemp -d /tmp/bn-marken-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/marken-$NUM && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch.walter >/dev/null 2>&1 && echo walter-da > $W/walter-vorher
```

## 1. Builds (must)

Load check first. Then:

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
cd $N && BN_NUMBER=$NUM ./build-walter.sh simulator $SIM > $W/build-walter-sim.log 2>&1; echo "exit $?"
# Release compiles without the debug code: only compiled, for the simulator, nothing signed or installed
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release \
  -destination "generic/platform=iOS Simulator" -derivedDataPath $W/dd-release ARCHS=arm64 CODE_SIGNING_ALLOWED=NO \
  build > $W/build-release.log 2>&1; echo "exit $?"
grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log $W/build-release.log \
  | grep -E "Ask\.swift|CanvasController|EditorView" | sort -u
```

Expected: all three exit 0. Report every `error:` line verbatim (and the listed warnings). If a build fails: stop, do
step 9, report. build-walter.sh also installs Walter's app on the simulator; this round doesn't use it.

## 2. Local server and the stand-in helper

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
echo $! > $W/wrangler.pid
B=http://127.0.0.1:8795
# wait (max 2 min) until this answers with JSON:
curl -s -H "Authorization: Bearer testkey" $B/api/library | head -c 200
# answer all open questions now / list the questions of a document on the server (oldest first, then "total N")
A() { BASE=$B KEY=testkey $NODEBIN/node $N/test/marken/antworten.mjs "$@"; }
# strokes from "elsewhere" (Claude's ink and plain ones) into a document, as in the eraser round
cs() { BASE=$B KEY=testkey $NODEBIN/node $N/test/radierer/claude-striche.mjs "$@"; }
```

## 3. The Debug app (Mathias' edition)

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --level info --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Markierungen weggeräumt")' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
xcrun simctl terminate $SIM de.beiglboeck.notizbuch 2>/dev/null
xcrun simctl launch $SIM de.beiglboeck.notizbuch
xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"
O() { xcrun simctl openurl $SIM "notizbuch://debug/$1"; sleep 1.5; }
```

Tap Open (if iOS asks) and Apply; close the settings with `O "settings?close"`. `O state` writes the open document's
questions to app.log ("Asks-Debug: Stand: … N Markierungen: <id> <status> Seite … [weggeräumt] [löscht]; …").

## 4. A notebook with five marks

- 4a `O "folder?name=Marks-Test"`, `O new` (a new notebook opens), `O docs` → DOC = the id of the line „… in
  Marks-Test …“ (report the line).
- 4b `O "tool?mode=pen&edit"`. Three questions: `O "ask?page=0"` three times (the first draws sample writing, each one
  lassos the writing of page 1 and asks). Wait 5 s. `A list $DOC` → three lines `| open |`, `total 3` (if fewer, wait
  10 s more and list again). `A once` → `answered 3`. Wait 5 s.
- 4c A fourth question that stays open (nobody answers it): `O "ask?page=0"`, wait 5 s, `A list $DOC` → 3 answered,
  1 open, `total 4`. A local mark that the server never sees: `O "markask?page=0&x=300&y=600"`.
- 4d `O state` → report the line (expected 5 questions: 4 answered, 1 open or local, none "weggeräumt"). Screenshot
  `m01-five-marks`: four blue speech bubbles (stacked at the right of the sample writing, one at about the middle of the
  page) and one gray one.

## 5. The menu, undo, redo, closing

- 5a Long-press the eraser button in the toolbar (about 1 s) → screenshot `m02-eraser-menu`. Expected: a menu with two
  red entries, "Remove Claude's Notes" (eraser symbol) and "Remove Claude's Marks" (speech bubble).
- 5b Tap "Remove Claude's Marks" → screenshot `m03-removed` at once: flash "Removed 4 marks · 1 still running"; only the
  gray bubble is left. `O state` → the four answered ones "weggeräumt", the open one not. Report the line and the
  „Claudes Markierungen weggeräumt: 4, 1 warten noch“ line. `A list $DOC` → still `total 4` (nothing deleted yet: undo
  is still possible).
  If your tool cannot long-press: `O clearmarks` instead (app.log `clearmarks: 4 weggeräumt, 1 warten noch, 1
  Markierungen zu sehen`), say so, and still take `m03-removed` (without the flash).
- 5c Tap the undo arrow ↶ in the toolbar once → screenshot `m04-undone`: all five bubbles back. `O state` → nothing
  "weggeräumt".
- 5d Tap the redo arrow ↷ once → screenshot `m05-redone`: only the gray bubble. `O state` → four "weggeräumt".
- 5e Close the document: `O close`. Wait 5 s. `A list $DOC` → only the open question, `total 1`. `O "open?id=$DOC"`,
  wait 3 s → screenshot `m06-reopened`: only the gray bubble. `O state` → one question (open), the local mark of 4c is
  gone too. Tap ↶ once → still only the gray bubble (nothing comes back after closing). Report.

## 6. Debug link, and strokes from elsewhere end the undo

- 6a `A once` → `answered 1`. Wait 5 s (the bubble turns blue). `O "clearmarks?undo&redo"` → report the three lines:
  `clearmarks: 1 weggeräumt, 0 warten noch, 0 Markierungen zu sehen`, one second later `clearmarks: Rückgängig, 1
  Markierungen zu sehen`, one more second later `clearmarks: Wiederholen, 0 Markierungen zu sehen`. `A list $DOC` →
  still `total 1`.
- 6b Strokes arrive from elsewhere (they clear the undo stack): `cs add $DOC 1` → report. Wait 6 s. `A list $DOC` →
  `total 0`. `O state` → no questions left. Screenshot `m07-after-strokes` (sample writing and the new strokes, no
  bubble).
- 6c `O clearmarks` → `clearmarks: 0 weggeräumt, 0 warten noch, 0 Markierungen zu sehen`.

## 7. The app goes to the background, or is killed, before the deletion went out

- 7a `O "ask?page=0"` twice, wait 5 s, `A list $DOC` → 2 open (`total 2`); `A once` → `answered 2`; wait 5 s.
  `O clearmarks` → `clearmarks: 2 weggeräumt, …`; wait 3 s; `A list $DOC` → still `total 2`.
- 7b To the background: `xcrun simctl launch $SIM com.apple.Preferences` (the Settings app comes to the front, BetterNotes
  goes to the background). Wait 8 s. `A list $DOC` → `total 0` (deleted when the app went to the background). Back:
  `xcrun simctl launch $SIM de.beiglboeck.notizbuch`, wait 3 s, tap ↶ in the toolbar once → no bubble comes back
  (screenshot `m09-after-background`); `O state` → no questions.
- 7c Killed: `O "ask?page=0"` twice, wait 5 s, `A once` → `answered 2`; wait 5 s; `O clearmarks` → `2 weggeräumt`;
  wait 3 s; `A list $DOC` → `total 2`. Kill the app hard, without any chance to react (only this simulator's
  BetterNotes process):
  ```sh
  pgrep -fl "$SIM.*/Notizbuch\.app/Notizbuch$"     # report: exactly one process
  kill -9 $(pgrep -f "$SIM.*/Notizbuch\.app/Notizbuch$")
  sleep 2; A list $DOC                             # still total 2 (nothing went out)
  xcrun simctl launch $SIM de.beiglboeck.notizbuch
  ```
  Wait 15 s. `A list $DOC` → `total 0` (the next start deleted them). `O "open?id=$DOC"` (if not already open),
  `O state` → no questions. Report.

## 8. Minimal menu and Walter's edition

- 8a `O "tool?pencilpro=0"`, `O "tool?collapsed=1"` → the small column at the left. Long-press its eraser (second icon)
  → screenshot `m08-mini-menu`: the same two entries. Tap outside the menu to close it. `O "tool?collapsed=0"`.
- 8b Walter's edition: `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`,
  `xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter`, `O "open?id=$DOC"`,
  `O "tool?mode=pen&edit"`, long-press the eraser → screenshot `w01-eraser-menu`: also both entries. Tap outside.
  `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`.

## 9. Report and cleanup

Report: FETCH_HEAD, `$NUM`, the three build results with every `error:` line, each of 4a–8b (✓ or what differs, with
the screenshot name and the log lines asked for), whether your tool could long-press, and the path of `$OUT`. Write the
same report to `$OUT/bericht.md`. If something fails: don't fix code; report what you saw (screenshot, the app.log
lines around it, `A list $DOC`).

Cleanup (always, also after a failure):

```sh
kill $(cat $W/wrangler.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty now
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
if [ -f $W/prefs-backup.plist ]; then cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
else plutil -remove syncURL "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"; plutil -remove syncKey "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"; fi
[ -f $W/walter-vorher ] || xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter
cp $W/app.log $W/*.log $OUT/ 2>/dev/null
rm -rf $W
```

Leave `de.beiglboeck.notizbuch` installed and the simulator booted.
