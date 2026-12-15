# RC round on the MacBook Pro: talk mode (photos of board or slides into an open LaTeX document)

Branch `claude/project-thread-xadyxj` (commit given in the job, or newer). New in Mathias' app (wish of 15.12.):

- In a LaTeX document the toolbar shows a camera (after the share icon). Tap: the ordinary camera without flash (no
  camera in the simulator: the system's document scanner); long press: "Take Photo (No Flash)", "Scan Board or Slides
  (May Flash)", "Choose Photos" and the toggle "Talk Mode: Always at the End" (filled camera when on).
- After the photos a bar asks "Tap where the content of the photo should go" with the buttons "At the End" and
  "Cancel". A tap on the page → the project's Claude inserts the content there (ask mode "fotos", vortrag "stelle").
  "At the End" → into a section "Talk notes" at the end (vortrag "ende"). Without a choice (new photos, another tool,
  leaving the document, the app going inactive) the photos go to the end; only Cancel drops them. With Talk Mode they go
  to the end without the bar.
- He can keep photographing while Claude works: the jobs wait at the server and run one after another; a number next to
  the camera shows the open photo jobs.
- If the Mac re-typesets the document while photos are uploading (the server answers "stale-pages"), the app takes the
  new page version and sends them again instead of failing.
- Server and helper parts are new too (vortrag field; helper prompt: Talk notes, only new content, previous photo for
  comparison).
- Walter's edition must behave exactly as before (camera for paper notes, bar without "At the End").

Everything runs against a throwaway local server (wrangler dev) and a test helper with the fake Claude. Nothing touches
the real server, the live helper, real folders or iCloud. There is no camera in the simulator: debug links feed sample
photos of a blackboard instead.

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
  servers or dialogs that aren't from this round. Never click or answer a keychain window.
- Never hand simctl a file under `~/Documents` (e.g. `addmedia`): macOS then asks whether "SimulatorTrampoline" may
  access the Documents folder, and every simctl call hangs until someone answers. Copy such files to `$W` first. Never
  answer that dialog yourself.
- Never uninstall `de.beiglboeck.notizbuch` (it holds other threads' test library). Its settings are backed up in step 3
  and restored in step 9. Install nothing on real devices; no archive, no upload.
- Keep the Mac awake for the round: `caffeinate -dimsu &` (kill it at the end).
- Screenshots: `xcrun simctl io $SIM screenshot $OUT/<name>.png`. Report only hosts/ports of servers, never keys.

## 0. Setup

```sh
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-xadyxj
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM
W=$(mktemp -d /tmp/bn-vortrag-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/vortrag-$NUM && mkdir -p $OUT
caffeinate -dimsu & echo $! > $W/caffeinate.pid
```

## 1. Builds (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
cd $N && BN_NUMBER=$NUM ./build-walter.sh simulator $SIM > $W/build-walter-sim.log 2>&1; echo "exit $?"
grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log \
  | grep -E "PaperPhotos|CanvasController|EditorView|SyncEngine|Ask\.swift|AnswerCard" | sort -u
```

Expected: both exit 0. Report every `error:` line verbatim (and the listed warnings). If a build fails: stop, do step 9,
report. Walter's simulator build is only compiled, not installed.

## 2. Local server, tests, test helper

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
echo $! > $W/wrangler.pid
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"
# wait (max 2 min) until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
```

2a Tests on macOS (real LaTeX, fake Claude, all in temp folders), BEFORE the test helper starts:

```sh
cd $N && BASE=$B KEY=testkey $NODEBIN/node server/test/fotos.mjs > $W/server-fotos.log 2>&1; echo "exit $?"; tail -2 $W/server-fotos.log
cd $N && BASE=$B KEY=testkey $NODEBIN/node claude-fragen/test/fotos-test.mjs > $W/fotos-test.log 2>&1; echo "exit $?"; tail -2 $W/fotos-test.log
```

Expected (cloud results): server `48` ok and `0` failed, helper `51 passed, 0 failed`. Report FAIL lines verbatim. If
`server/test/fotos.mjs` doesn't take BASE/KEY from the environment, look at its first lines for how to run it.

2b The test helper for the simulator (iCloud project folder "Seminar" with `main.tex`; the fake Claude needs 20 s per
job: photos to the end add "TALKNOTE: …" lines in a new section "Talk notes" before the bibliography, photos to a spot
add "TALKSPOT: …" after sentence 8, Walter's paper-note photos add "FROMPHOTO: …" there):

```sh
cd $N && BASE=$B KEY=testkey DELAY=20 $NODEBIN/node test/vortrag/vortrag-sim-helfer.mjs > $W/sim-helfer.json 2> $W/sim-helfer.err &
echo $! > $W/sim-helfer.pid
# wait (max 4 min) until $W/sim-helfer.json has a line, then:
cat $W/sim-helfer.json
J() { $NODEBIN/node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").split("\n")[0])[process.argv[2]])' $W/sim-helfer.json $1; }
DOC=$(J doc); TMP=$(J tmp); PROJ=$(J proj); FAKE=$(J fake); echo $DOC $TMP
```

## 3. Mathias' Debug app (no edition override)

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check)
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "Fotos")' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
xcrun simctl terminate $SIM de.beiglboeck.notizbuch 2>/dev/null
xcrun simctl launch $SIM de.beiglboeck.notizbuch
xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"
```

Tap Open (if iOS asks) and Apply; close the settings with `notizbuch://debug/settings?close`. Below, `open X` means
`xcrun simctl openurl $SIM "notizbuch://debug/X"`; give the app 1–2 s after each. `open state` writes the document's
asks to app.log (status, page, pv, mode, vortrag).

## 4. Camera, bar, "At the End", several jobs at once

- 4a `open folder?name=Seminar`, then `open open?id=$DOC` (if app.log says "open: kein Dokument": `open docs` and take
  the id of "main" in Seminar from app.log), then `open tool?mode=pen&edit` → screenshot `v01-toolbar`. Expected: a
  camera icon right after the share icon; the whole toolbar fits on the screen (nothing cut off at the right end).
- 4b Long-press the camera icon (click and hold ~1 s) → a menu with "Take Photo (No Flash)", "Scan Board or Slides
  (May Flash)", "Choose Photos", a divider and "Talk Mode: Always at the End" (no check mark) → screenshot `v02-menu` →
  tap outside.
- 4c `open photos?n=1&board` → within ~2 s a bar at the top: "Tap where the content of the photo should go" with the
  buttons "At the End" (filled) and "Cancel" → screenshot `v03-prompt`.
- 4d Tap "At the End" (click in the simulator) → the bar disappears, the note "Claude is adding the photo to the Talk
  notes at the end", and a number "1" right of the camera → screenshot `v04-queued`. Note the time.
- 4e Right away: `open photos?n=2&board&end` → no bar; note "Claude is adding the 2 photos to the Talk notes at the
  end"; the number shows 2 → screenshot `v05-two`.
- 4f Right away: `open photos?n=1&board`, then `open phototap?page=0&x=300&y=250&stalepv` (this job carries a page
  version that is one too old, as if the Mac had re-typeset meanwhile) → note "Claude is adding the content of the
  photo here", a speech bubble at the spot, the number shows 3 → screenshot `v06-spot`. Then `open state`.
- 4g Right away: `open photos?n=1&board` → the bar → `open tool?mode=lasso` (another tool) → the bar disappears, note
  "… to the Talk notes at the end", the number shows 4 → screenshot `v07-tool-change`. Then `open tool?mode=pen`.
- 4h `open photos?n=1&board` → the bar → `open photos?cancel` → the bar disappears, no note about Claude, the number
  stays (or is lower, if a job finished meanwhile) → screenshot `v08-cancel`.

The number counts the open photo jobs. The test helper often finishes a job within a few seconds, so in 4d–4h the
number may be lower than stated (e.g. 2 instead of 3): that is fine, as long as it never exceeds the stated value.

## 5. Results

- 5a Wait until the number next to the camera is gone (4 jobs of ~20–30 s each, plus typesetting: about 2–3 minutes).
  Then `open state` and screenshot `v09-done` (toolbar without number).
- 5b Server: `curl -s -H "$H" $B/api/doc/$DOC/asks | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).asks.map(a=>[a.mode,a.status,a.vortrag,a.fotos,a.note||""].join(" ")).join("\n")))'`
  Expected: `fotos answered ende 1`, `fotos answered ende 2`, `fotos answered stelle 1`, `fotos answered ende 1` (in this
  order of creation); none failed.
- 5c The stale page version of 4f: `grep -E "PUT /api/doc/[^ ]*/asks/" $W/wrangler.log | tail -8` → for the spot job
  one `409` and then a `200` (report the lines without the ids if they contain keys; they don't normally). In app.log
  (`open state` of 4f vs. 5a) the spot ask went from "local" to "answered" without a failure.
- 5d Source: `grep -nE "TALK|section|FROMPHOTO" $PROJ/main.tex` → `\section{Talk notes}` before the bibliography with
  one "TALKNOTE: Theorem 1 …" line and two "TALKNOTE: Example …" lines (the first of the three jobs to the end creates
  the section with Theorem 1, the two later ones add an Example each), and one "TALKSPOT: …" line after sentence 8.
- 5e The helper: `grep -E "übernommen|Vortrag" $TMP/helfer.out | tail -8` → lines "… ein Foto vom Vortrag, ans Ende",
  "… 2 Fotos vom Vortrag, ans Ende", "… ein Foto vom Vortrag, an die Stelle". The prompts:
  `$NODEBIN/node -e 'const l=require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map(JSON.parse).filter(c=>c.args&&c.args.includes("-p"));for(const c of l){const p=c.args[c.args.indexOf("-p")+1];console.log(/Wohin: ans Ende/.test(p)?"ende":/Wohin: an die Stelle/.test(p)?"stelle":"other",/vorher-1/.test(p)?"with previous photo":"no previous photo")}' $FAKE`
  → 4 lines: ende (no previous photo), ende, stelle, ende (all three with previous photo).
- 5f The document in the app: `open tool?overview=1` → screenshot `v10-overview`; tap the last page (or
  `open tool?overviewtap=N` with N = index of the last page, from 0) → screenshot `v11-talk-notes` (the "Talk notes"
  section with the TALKNOTE lines). Then the first page → screenshot `v12-spot` (TALKSPOT after sentence 8).
  Tap the speech bubble of the spot job → its card says "talk photos sent …" → screenshot `v13-card` → close it.

## 6. Talk Mode through the real UI

- 6a Long-press the camera → tap "Talk Mode: Always at the End" → the camera icon is filled → screenshot `v14-talkmode`.
- 6b Add a picture to the simulator's photo library (from `$W`, never from `$OUT` under ~/Documents):
  `cp $OUT/v03-prompt.png $W/ && xcrun simctl addmedia $SIM $W/v03-prompt.png`. Long-press the
  camera → "Choose Photos" → pick that picture → Add → no bar; note "… to the Talk notes at the end"; the number "1"
  → screenshot `v15-talkmode-sent`. (A short tap on the camera opens the camera, in the simulator the scanner, which asks for the camera: don't use
  it here; if it opens anyway, Cancel and Don't Allow.)
- 6c Long-press the camera → tap "Talk Mode: Always at the End" again → plain camera icon (Talk Mode off) →
  screenshot `v16-talkmode-off`. Wait until the number is gone.

## 7. Walter's edition unchanged (the same Debug app as Walter's edition)

```sh
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter
```

- 7a `open open?id=$DOC`, `open tool?mode=pen&edit` → the camera after the share icon, plain icon, no number → long
  press → only "Scan Paper Notes" and "Choose Photos" → screenshot `w01-menu` → tap outside.
- 7b `open photos?n=2` → the bar "Tap where the text from the 2 photos should go" with only "Cancel" (no "At the End")
  → screenshot `w02-prompt`.
- 7c `open phototap?page=0&x=300&y=500` → note "Claude is typing the text from the 2 photos here" → screenshot
  `w03-asked`. After ~30 s the server lists a last ask `fotos answered  2` (no vortrag; command of 5b), helfer.out has
  "übernommen … 2 Fotos" without "vom Vortrag", and main.tex has a "FROMPHOTO: …" line.

## 8. Report

FETCH_HEAD, `$NUM`, both build results with every `error:` line, 2a results, each of 4a–7c (✓ or what differs, with
the screenshot name), the outputs of 5b–5e, and the path of `$OUT`.

If something fails: don't fix code. Report what you saw (screenshot, the app.log lines around it, `tail -40
$TMP/helfer.out`, the wrangler.log lines of the PUT requests).

## 9. Cleanup

```sh
kill $(cat $W/sim-helfer.pid) $(cat $W/wrangler.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty now
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist"   # its settings as before (also Talk Mode)
cp $W/app.log $W/sim-helfer.err $W/*.log $OUT/ 2>/dev/null
```

Leave `de.beiglboeck.notizbuch` installed and the simulator booted as it was. `$W` can go after the report.
