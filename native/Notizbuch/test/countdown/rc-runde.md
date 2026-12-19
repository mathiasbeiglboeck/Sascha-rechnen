# RC round on the MacBook Pro: countdown for open questions to Claude

Branch `claude/project-thread-djxrqx` (commit given in the job, or newer). Mathias' wish (19.12.): "Does Claude come
with rough measurements about the expected future thinking time? … include a small countdown on the side of the menu,
which is displaying the expected time until the last question is resolved."

- Claude gives no such estimate. The helper estimates it (`claude-fragen/prognose.mjs`) from the durations of earlier
  answers of the same kind (`dauer.json`, first filled from `helfer.log`) and its own queue, and sends
  `PUT /api/asks/prognose` (seconds per open question). The server keeps it, tells every app of the main account
  `{"type":"prognose"}`, and answers `GET /api/asks/prognose` with the open questions of the account (no Lernwörter, no
  Vokabelfotos), each with `eta` (server time), plus `helper` (is the helper's socket alive).
- The app (`ClaudeCountdown.swift`, `StatusLine.swift`): in its own top line on the iPad, left of Wi-Fi and battery, an
  hourglass and the time until the LAST open question is expected to be done: whole minutes ("4 min"), in the last
  minute 10-second steps ("40 s"), from an hour on "1:05 h"; "…" while estimating or when the time is up; "Mac offline"
  with a computer symbol when the helper isn't connected. Nothing when no question is open. Tapping it shows the whole
  sentence as a hint. Also with the menu hidden (Pencil Pro: only clock and battery). Not in Walter's app, not on the
  iPhone.
- Server and helper tests ran in the cloud (server 38 new checks, helper 15 new; the older suites green, those with
  LaTeX too). This round: the three builds, the new tests on macOS, and the countdown in the real app (iPad simulator)
  against a throwaway local server, with a stand-in for the helper (`test/countdown/szenario.mjs`: the helper's socket
  plus forecasts set by hand).

## Rules

All rules of `test/undo/rc-runde.md` apply unchanged (read its "Rules" section from the same commit): only the MacBook
Pro; only simulator `91F50B23-AB29-42E8-AB32-9C7ADC4FFF59` by UDID; load check in the live helper's `helfer.log` first
(read only); wait while another session's xcodebuild/simctl runs; never touch the live helper, real project folders,
iCloud Drive, the real server or `Sascha/notizbuch-zugang.txt`; never uninstall `de.beiglboeck.notizbuch`; no installs
on real devices, no archive or upload, no code changes of your own; never answer keychain or "SimulatorTrampoline"
dialogs; `caffeinate` during the round.

How to run the blocks: shell variables don't carry over from one command to the next. Step 0 writes them (and a few
helper functions) to `/tmp/bn-countdown-env.sh`; every later block starts with `. /tmp/bn-countdown-env.sh`. Run each
block as one command. Builds take minutes: give them a long timeout (10 min) or run them in the background and wait.

## 0. Setup

```sh
S=~/Documents/ClaudeCode/Sascha
REPO=$S/notizbuch-build            # fetch only, never checkout/reset/pull there
git -C $REPO fetch origin claude/project-thread-djxrqx
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD); echo $NUM
W=$(mktemp -d /tmp/bn-countdown-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
printf 'W=%s\nNUM=%s\n' "$W" "$NUM" > /tmp/bn-countdown-env.sh
cat >> /tmp/bn-countdown-env.sh <<'ENVEOF'
SIM=91F50B23-AB29-42E8-AB32-9C7ADC4FFF59
S=~/Documents/ClaudeCode/Sascha
NODEBIN=$(dirname "$(ls $S/.notizbuch-tools/*/bin/node | head -1)")
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/countdown-$NUM
H="Authorization: Bearer testkey"
T=http://127.0.0.1:8795            # throwaway server for the tests (step 2)
B=http://127.0.0.1:8796            # throwaway server for the app (step 3)
# a fresh server on port $1 (8795 or 8796) with its own new data folder; waits until it answers
SERVE() { D=$(mktemp -d $W/persist-$1-XXXX); (cd $N/server && PATH=$NODEBIN:$PATH exec $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port $1 --inspector-port $(($1 + 1440)) --var SECRET:testkey --persist-to $D) > $D.log 2>&1 &
  for i in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' -H "$H" http://127.0.0.1:$1/api/library)" = 200 ] && { echo "server $1 ok"; return 0; }; sleep 2; done; echo "server $1 not up, see $D.log"; return 1; }
# stop this round's servers (only ours: their data folders are in $W), then make sure the ports are free
UNSERVE() { pkill -f "persist-to $W/"; sleep 2; for p in 8795 8796; do for pid in $(lsof -tiTCP:$p -sTCP:LISTEN); do kill $pid; done; done; sleep 1; lsof -iTCP:8795 -sTCP:LISTEN; lsof -iTCP:8796 -sTCP:LISTEN; echo "ports checked"; }
O() { xcrun simctl openurl $SIM "notizbuch://debug/$1"; sleep 1.5; }
Z() { (cd $N && BASE=$B KEY=testkey STATE=$W/countdown.json $NODEBIN/node test/countdown/szenario.mjs "$@"); }
HELFER() { (cd $N && BASE=$B KEY=testkey exec $NODEBIN/node test/countdown/szenario.mjs helfer) >> $W/helfer-ersatz.log 2>&1 & echo $! > $W/helfer-ersatz.pid; }
shot() { xcrun simctl io $SIM screenshot $W/shots/$1.png > /dev/null 2>&1 && echo "screenshot $1.png"; }
LOG() { grep "Countdown-Debug" $W/app.log | tail -${1:-1} | sed 's/.*Countdown-Debug/Countdown-Debug/'; }
ENVEOF
. /tmp/bn-countdown-env.sh
mkdir -p $OUT $W/shots
caffeinate -dimsu > /dev/null 2>&1 & echo $! > $W/caffeinate.pid
# build-walter.sh (step 1) installs Walter's app on the simulator: was it there before? (cleanup removes it only if not)
xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch.walter >/dev/null 2>&1 && echo walter-da > $W/walter-vorher
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
echo "W=$W N=$N OUT=$OUT NODEBIN=$NODEBIN"
```

## 1. Builds (must)

```sh
. /tmp/bn-countdown-env.sh; cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug \
  -destination "id=$SIM" -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
```
```sh
. /tmp/bn-countdown-env.sh; cd $N && BN_NUMBER=$NUM ./build-walter.sh simulator $SIM > $W/build-walter-sim.log 2>&1; echo "exit $?"
```
```sh
. /tmp/bn-countdown-env.sh; cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Release \
  -destination "generic/platform=iOS Simulator" -derivedDataPath $W/dd-release ARCHS=arm64 CODE_SIGNING_ALLOWED=NO \
  build > $W/build-release.log 2>&1; echo "exit $?"
```
```sh
. /tmp/bn-countdown-env.sh; grep -hE "error:|warning:" $W/build-main.log $W/build-walter-sim.log $W/build-release.log \
  | grep -E "ClaudeCountdown|StatusLine|EditorView|SyncEngine|Ask\.swift|CanvasController" | sort -u
```

Expected: all three exit 0. Report every `error:` line verbatim (and the listed warnings). If a build fails: stop, do
step 4 (cleanup), report.

## 2. The new tests on macOS (a fresh server on port 8795 for each)

```sh
. /tmp/bn-countdown-env.sh
lsof -iTCP:8795 -sTCP:LISTEN; lsof -iTCP:8796 -sTCP:LISTEN     # both must print nothing (else: report, don't kill)
cd $N && $NODEBIN/node claude-fragen/test/prognose-test.mjs > $W/prognose-unit.log 2>&1; echo "exit $?"; tail -1 $W/prognose-unit.log
SERVE 8795 && (cd $N/server && BASE=$T KEY=testkey $NODEBIN/node test/prognose.mjs > $W/server-prognose.log 2>&1; echo "exit $?"); tail -1 $W/server-prognose.log
UNSERVE
```
```sh
. /tmp/bn-countdown-env.sh
SERVE 8795 && (cd $N && BASE=$T KEY=testkey PATH=$NODEBIN:$PATH $NODEBIN/node claude-fragen/test/prognose-helper-test.mjs > $W/prognose-helper.log 2>&1; echo "exit $?"); tail -1 $W/prognose-helper.log
UNSERVE
```

Expected: `67 ok, 0 FAIL`, `38 ok, 0 FAIL`, `15 passed, 0 failed` (the helper test takes about a minute). Report
every FAIL line verbatim, with the 30 lines of the log around it.

## 3. The app on a fresh server (port 8796)

```sh
. /tmp/bn-countdown-env.sh
SERVE 8796
pgrep -fl xcodebuild; pgrep -fl simctl         # another session's? then wait (rules)
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null; ls $W/prefs-backup.plist
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND eventMessage CONTAINS "-Debug:"' > $W/app.log 2>&1 &
echo $! > $W/logstream.pid
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
xcrun simctl terminate $SIM de.beiglboeck.notizbuch 2>/dev/null
xcrun simctl launch $SIM de.beiglboeck.notizbuch
sleep 3; xcrun simctl openurl $SIM "notizbuch://setup?url=$B&key=testkey"
```

Tap Open (if iOS asks) and Apply. Then `. /tmp/bn-countdown-env.sh; O "settings?close"; O new` (a new notebook opens
in the editor; the countdown lives in the editor's top line). Screenshots are whole screens; in the report describe the
top line from left to right (time, date, tabs, then hourglass and text, Wi-Fi, battery). `LOG` prints the newest
`Countdown-Debug` line of the app (`O countdown` writes one a second later).

- 3a No question open:
  `. /tmp/bn-countdown-env.sh; sleep 3; O countdown; shot c00-nichts; LOG; Z stand`
  → no hourglass in the top line; `Countdown-Debug: offen 0, letzte in -, Mac da, Anzeige „…“, Hinweis -` (the text
  isn't shown at 0) and `Server: 0 offen, Helfer nicht verbunden`. (If the server already has questions from the app's
  old library, report `Z stand` and go on; the counts below are then higher.)
- 3b Two questions; the helper comes, estimates nothing yet, then 200 s and 230 s:
  `. /tmp/bn-countdown-env.sh; Z anlegen; HELFER; sleep 3; shot c01-schaetzt; O countdown; LOG`
  → hourglass and `…` in gray; `offen 2, letzte in -, Mac da, Anzeige „…“`.
  `. /tmp/bn-countdown-env.sh; Z eta 200 230; sleep 3; shot c02-4min; O "countdown?tap"; shot c03-hinweis; LOG`
  → `c02-4min`: hourglass and `4 min`; `c03-hinweis`: a hint under the toolbar `2 questions open · last answer in
  about 4 min`; the LOG line ends with `Anzeige „4 min“, Hinweis 2 questions open · last answer in about 4 min`.
- 3c The last minute:
  `. /tmp/bn-countdown-env.sh; Z eta 30 45; sleep 2; shot c04-50s; sleep 12; shot c05-30s; sleep 30; shot c06-um; O countdown; LOG`
  → `50 s` (or `40 s`), then `30 s` (or `20 s`), then `…` (time is up); LOG `Anzeige „…“`.
  `. /tmp/bn-countdown-env.sh; O "countdown?tap"; LOG` → `Hinweis 2 questions open · taking a bit longer than usual`.
- 3d Over an hour: `. /tmp/bn-countdown-env.sh; Z eta 3900 3900; sleep 3; shot c07-1h; O countdown; LOG`
  → `1:05 h` (or `1:04 h`).
- 3e The Mac goes away:
  `. /tmp/bn-countdown-env.sh; kill $(cat $W/helfer-ersatz.pid); sleep 4; shot c08-offline; O countdown; LOG; Z stand`
  → a computer symbol and `Mac offline` instead of hourglass and time; LOG `Mac offline, Anzeige „Mac offline“`;
  `Server: 2 offen, Helfer nicht verbunden, …`.
- 3f Back, menu hidden (Pencil Pro):
  `. /tmp/bn-countdown-env.sh; HELFER; sleep 3; Z eta 600 620; sleep 3; O "tool?pencilpro=1&bar=0"; shot c09-minimal; O countdown; LOG`
  → only the time, then hourglass and `11 min`, then the battery; LOG `Mac da, Anzeige „11 min“`. Then
  `. /tmp/bn-countdown-env.sh; O "tool?bar=1&pencilpro=0"` (back to normal).
- 3g The questions are deleted (nobody tells the app; it looks again at the latest after 30 s):
  `. /tmp/bn-countdown-env.sh; Z loeschen; for i in 1 2 3 4 5; do sleep 10; O countdown; LOG | grep -q "offen 0" && { echo "weg nach $((i*10)) s"; break; }; done; shot c10-weg; LOG`
  → `weg nach 10 s` … `40 s`, no hourglass any more.

## 4. Cleanup

```sh
. /tmp/bn-countdown-env.sh
kill $(cat $W/helfer-ersatz.pid) $(cat $W/logstream.pid) $(cat $W/caffeinate.pid) 2>/dev/null
UNSERVE                                        # the two lsof lines must print nothing
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data)
[ -f $W/prefs-backup.plist ] && cp $W/prefs-backup.plist "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" && echo "settings restored"
[ -f $W/walter-vorher ] || xcrun simctl uninstall $SIM de.beiglboeck.notizbuch.walter   # installed by this round only
cp $W/shots/*.png $W/*.log $W/persist-*.log $OUT/ 2>/dev/null; ls $OUT
```

Leave `de.beiglboeck.notizbuch` installed (the new Debug build) and the simulator booted as it was. `$W` and
`/tmp/bn-countdown-env.sh` can go after the report.

## 5. Report

FETCH_HEAD, `$NUM`, the three build results with every `error:` line, the last lines of each test in step 2, each of
3a–3g (✓ or what differs, with the screenshot name and how the top line looks), the `Countdown-Debug` lines verbatim,
the outputs of `Z`, and the path of `$OUT`. Write the same report to `$OUT/bericht.md`. If something fails: don't fix
code. Report what you saw (screenshot, the app.log lines around it, the outputs of `Z`, `tail -20 $W/helfer-ersatz.log`).
