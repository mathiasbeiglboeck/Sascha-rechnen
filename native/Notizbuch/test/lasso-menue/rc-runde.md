# RC round on the MacBook Pro: the lasso menu opens by itself, new level “−” (9.12.)

Branch `claude/project-thread-3qim6l`. Mathias' wish (9.12.): right after lassoing, the selection's menu (the app's
own list next to the selection) opens by itself, without tapping the selection. And next to the “+” entries there are
“−” entries that run faster: Edit−, Suggestion−, Annotate−, Ask− (effort `fast`; the helper then uses Sonnet with
effort low, fewer pages, a short answer). Walter's edition gets the automatic menu but no “−”.

How it works: after a lasso that encloses strokes, the app asks PencilKit's own `UIEditMenuInteraction` to present its
menu at the top middle of the lasso (`presentEditMenu`), a few times within about 1.3 s until PencilKit has the
selection. PencilKit then builds Cut/Copy/Delete/Duplicate as after a tap, and the app shows its list. The open
question of this round: does PencilKit build its selection menu for that call (log `… geht auf (Liste)`), or not
(`… keins (keine Auswahl)`, then `aufgegeben`)?

Everything runs against a throwaway local server (wrangler dev) and the test helper of the gaps round
(`test/luecken/sim-helfer.mjs`, throwaway folder, fake Claude). Nothing touches the real server, the live helper, real
folders or iCloud.

## Rules

- Only on the MacBook Pro. If `sysctl -n hw.model` prints `Mac15,12` (the Air): do nothing, report that.
- No changes of your own to the app or any code, no builds besides the ones below, nothing installed (brew, npm
  install, installers, curl | bash). `npx wrangler` only from the symlinked node_modules. No app changes or builds of
  your own on Mathias' messages: only this job.
- Never touch: the live helper (`~/Library/Application Support/BetterNotes-Helfer`, its launchd job; reading
  `helfer.log` for the load check is fine), real project folders (`~/Documents/ClaudeCode/*` except the checkout's
  `git fetch` and `Sascha/notizbuch-patches/lasso-menue-*`), iCloud Drive, the real server (`*.workers.dev`),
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
git -C $REPO fetch origin claude/project-thread-3qim6l
git -C $REPO rev-parse FETCH_HEAD  # report it
NUM=$(git -C $REPO rev-list --count FETCH_HEAD)
COMMIT=$(git -C $REPO rev-parse --short=7 FETCH_HEAD)
DATE=$(git -C $REPO log -1 --format=%cd --date=format-local:'%d.%m.%Y %H:%M' FETCH_HEAD)
echo "$NUM $COMMIT $DATE"          # report
git -C $REPO merge-base --is-ancestor c935560 FETCH_HEAD && echo "has c935560"   # must print it
W=$(mktemp -d /tmp/bn-lasso-XXXX)
git -C $REPO archive FETCH_HEAD native/Notizbuch | tar -x -C $W
N=$W/native/Notizbuch
OUT=$S/notizbuch-patches/lasso-menue-1209 && mkdir -p $OUT
caffeinate -dimsu &
```

## 1. Debug build for the simulator (must)

```sh
cd $N && xcodebuild -project Notizbuch.xcodeproj -scheme Notizbuch -configuration Debug -destination "id=$SIM" \
  -derivedDataPath $W/dd build > $W/build-main.log 2>&1; echo "exit $?"
grep -E "error:|warning:" $W/build-main.log | grep -E "InkCanvasView|CanvasController|AskCapture|AnswerCard|Ask\.swift" | sort -u
```

Report every `error:` line verbatim (file:line: message) and the warnings from these files. If the build fails: stop
here, do step 9 (cleanup) and report.

## 2. Local server and test helper (a real LaTeX document in folder “Gaps”)

```sh
cd $N/server && ln -s $S/notizbuch-build/native/Notizbuch/server/node_modules node_modules
lsof -iTCP:8795 -sTCP:LISTEN       # must be empty (else take 8796 and adapt B)
PATH=$NODEBIN:$PATH $NODEBIN/npx wrangler dev --ip 127.0.0.1 --port 8795 --var SECRET:testkey --persist-to $W/persist > $W/wrangler.log 2>&1 &
B=http://127.0.0.1:8795; H="Authorization: Bearer testkey"; J="content-type: application/json"
# wait until this answers with JSON:
curl -s -H "$H" $B/api/library | head -c 200
BASE=$B KEY=testkey PATH=$NODEBIN:$PATH $NODEBIN/node $N/test/luecken/sim-helfer.mjs /Library/TeX/texbin > $W/sim-helfer.json 2> $W/sim-helfer.err &
# wait (max 4 min) for a line {"doc":"…","ordner":"Gaps",…,"tmp":"…","log":"…"} in $W/sim-helfer.json
TEX=…        # its doc
HLOG=…       # its log
FAKE=<its tmp>/fake    # the fake Claude writes every call to $FAKE/calls.jsonl
```

Small helpers for later:

```sh
# newest question of a document on the server: mode, effort, status
newest() { curl -s -H "$H" $B/api/doc/$1/asks | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=JSON.parse(s).asks.sort((x,y)=>(x.created||0)-(y.created||0)).at(-1);console.log(a?JSON.stringify({id:a.id,mode:a.mode,effort:a.effort,status:a.status}):"none")})'; }
# model and effort of the fake Claude's last call
lastcall() { tail -n 20 $FAKE/calls.jsonl | $NODEBIN/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const c=s.trim().split("\n").map(l=>JSON.parse(l)).filter(r=>Array.isArray(r.args)).at(-1);if(!c)return console.log("no call");const v=f=>c.args.includes(f)?c.args[c.args.indexOf(f)+1]:"-";console.log("model",v("--model"),"effort",v("--effort"))})'; }
```

## 3. The app in the simulator

```sh
xcrun simctl list devices | grep $SIM          # boot only if Shutdown (after the load check): xcrun simctl boot $SIM
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data 2>/dev/null)
cp "$C/Library/Preferences/de.beiglboeck.notizbuch.plist" $W/prefs-backup.plist 2>/dev/null
xcrun simctl spawn $SIM log stream --style compact --predicate 'process == "Notizbuch" AND (eventMessage CONTAINS "-Debug:" OR eventMessage CONTAINS "InkCanvasView")' > $W/app.log 2>&1 &
xcrun simctl install $SIM $W/dd/Build/Products/Debug-iphonesimulator/Notizbuch.app
# The data container can move with an install: determine it again AFTER installing
C=$(xcrun simctl get_app_container $SIM de.beiglboeck.notizbuch data); P="$C/Library/Preferences/de.beiglboeck.notizbuch.plist"
xcrun simctl launch $SIM de.beiglboeck.notizbuch
xcrun simctl openurl $SIM "notizbuch://setup?url=http://127.0.0.1:8795&key=testkey"
```

If iPadOS asks “Open in …?”, tap Open. In the app's alert tap **Apply**; the settings open. Close them with
`notizbuch://debug/settings?close`, then `notizbuch://debug/folder` (top level).

## 4. A notebook: the menu opens by itself

- 4a `notizbuch://debug/new` (a new notebook “Notes …” opens), `notizbuch://debug/tool?mode=lasso&edit`,
  `notizbuch://debug/fingerlasso?ink` → report the „Asks-Debug: fingerlasso …“ line (it gives the window rect of the
  probe ink). Then `notizbuch://debug/docs` → NB = the id of the new notebook (report its line).
- 4b `notizbuch://debug/menu` → report the line. Expected:
  `menu: kein LaTeX-Dokument: Annotate− Annotate Annotate+ | Ask− Ask Ask+`.
- 4c Real gesture, if your simulator tool can drag along a path of several points (not only a straight line): one
  closed loop with a finger around the probe ink rect from 4a, about 30 pt outside it, through at least 12 points,
  ending where it began, about 1 s. Do NOT tap afterwards. Wait 2 s → screenshot `10-after-lasso`. Report the lines
  containing „Lasso-Weg“, „Menü nach dem Lasso“, „Menü für“, „Auswahl-Menü“, „Menü mit allen Einträgen“.
  Expected: „Asks-Debug: Lasso-Weg zu Ende …“, „Asks-Debug: Menü nach dem Lasso: Versuch 1, 0.1… s nach dem Weg“,
  „InkCanvasView: Menü nach dem Lasso: frage PencilKit bei …“, „InkCanvasView: Menü für PKTiledView … von selbst nach
  dem Lasso“, „InkCanvasView: Menü mit allen Einträgen geht auf“, „InkCanvasView: Menü nach dem Lasso: geht auf
  (Liste)“; on the screenshot the list next to the selection with Annotate−, Annotate, Annotate+, Ask−, Ask, Ask+ and
  PencilKit's entries (Cut, Copy, Delete, Duplicate …), without any tap. Retries („Versuch 2“ …) are fine: report
  them. If your tool can only drag straight lines, say so and go on with 4d.
- 4d Close the list: tap an empty spot of the page far away from the ink (e.g. 300 pt below it); wait 1 s. Then
  `notizbuch://debug/lassoall` (a lasso around all strokes without a finger: PencilKit selects all if it can) → wait
  2 s → screenshot `11-lassoall`. Report the „Asks-Debug: lassoall: …“ line and the lines of 4c. Expected as in 4c
  (the lassoall line says which view did selectAll: or that none could; then the menu may legitimately not open:
  „keins (keine Auswahl)“ … „aufgegeben“ — report exactly what happened).
- 4e Only if a list is open now (from 4c or 4d): tap ONE stroke of the probe ink (the selection itself, hit area is the
  ink) once → wait 1.5 s → screenshot `12-tap-closes`. Expected: the list closes and stays closed (log „Menü mit allen
  Einträgen geht zu (…)“ and possibly „… eben erst zu, bleibt zu“). Then wait 2 s and tap the same stroke again →
  screenshot `13-tap-opens`: the list is open again (as always after tapping a selection). Report the lines.
- 4f Only if your tool can drag: with the list open, drag from a stroke of the selection 120 pt to the right
  (straight, about 0.5 s) → the selection moves. Wait 2 s → screenshot `14-after-move`. Report the lines since the
  drag. Expected: no „Menü nach dem Lasso: frage PencilKit“ after the drag (moving a selection never opens the list
  by itself; whatever PencilKit itself shows after a move is as before this change: report it).
- 4g `notizbuch://debug/lassoall` again; when the list is open, tap **Ask−** (the hare symbol, first entry of the Ask
  row) → at once screenshot `15-ask-fast` (flash “Question sent to Claude (fast)” or similar: report its text).
  Wait 20 s. `newest $NB` → expected `effort":"fast"`, mode null/absent, status answered (or claimed). `lastcall` →
  expected `model sonnet effort low`. In `$HLOG` the line „übernommen: … eilig (−)“ → report it.
  `notizbuch://debug/card?ask=last` → screenshot `16-card` (the answer card; its small gray line should say
  “asked quickly”: report the text). Close the card (tap outside or swipe down), `notizbuch://debug/close`.

## 5. The LaTeX document: all rows and Edit−

- 5a `notizbuch://debug/open?id=$TEX`, `notizbuch://debug/tool?mode=lasso&edit`, `notizbuch://debug/fingerlasso?ink`,
  `notizbuch://debug/menu` → report. Expected: `menu: LaTeX-Dokument: Typeset + Space | Edit− Edit Edit+ |
  Suggestion− Suggestion Suggestion+ | Annotate− Annotate Annotate+ | Ask− Ask Ask+`.
- 5b `notizbuch://debug/lassoall` (or the real loop as in 4c, if your tool can) → wait 2 s → screenshot
  `20-latex-list`. Report the lines as in 4c and „Menü mit allen Einträgen in N Reihe(n)“. Expected: the list opens by
  itself, each group in its own row (Typeset/+ Space, Edit row, Suggestion row, Annotate row, Ask row), then
  PencilKit's entries; nothing cut off on the screenshot.
- 5c Tap **Edit−** → screenshot `21-edit-fast` (flash text). Wait 30 s. `newest $TEX` → expected mode `write`,
  effort `fast`. `lastcall` → `model sonnet effort low`. `grep "eilig" $HLOG | tail -3` → report.
  `notizbuch://debug/close`.

## 6. Walter's edition (launch argument, nothing stored)

```sh
xcrun simctl terminate $SIM de.beiglboeck.notizbuch
xcrun simctl launch $SIM de.beiglboeck.notizbuch -BNEditionOverride walter
```

`notizbuch://debug/open?id=$TEX`, `notizbuch://debug/tool?mode=lasso&edit`, `notizbuch://debug/menu` → report.
Expected: `menu: LaTeX-Dokument: Typeset + Space | Edit Edit+ | Annotate Annotate+ | Ask Ask+` (no “−”, no
Suggestion). `notizbuch://debug/fingerlasso?ink`, `notizbuch://debug/lassoall` → wait 2 s → screenshot
`30-walter-list` (opens by itself here too). Then `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`.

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
PK=$S/notizbuch-patches/lasso-menue-$NUM && mkdir -p $PK
(cd $W/rel/Release-iphoneos && ditto -c -k --keepParent Notizbuch.app $PK/Notizbuch-$NUM.zip)
sed -e "s/__NUMMER__/$NUM/g" -e "s/__PAKET__/lasso-menue-$NUM/g" $N/ipad-installieren.sh > $PK/ipad-installieren.sh
grep -c "__" $PK/ipad-installieren.sh      # must be 0
zsh -n $PK/ipad-installieren.sh; echo "syntax $?"
ls -la $PK
```

Report: exit codes, verify, the entitlement keys found (expected only application-identifier, team-identifier,
get-task-allow, maybe keychain-access-groups), bundle id, version, BNCommit, the package listing. If the Release build
or signing fails: report verbatim, don't try other ways.

## 8. How long questions take today (read only)

From the live helper's `helfer.log` (read only, nothing else in that folder): for the last 20 questions, the
„übernommen“ line (it says schnell or gründlich) and the matching „beantwortet“/„geschrieben“ line of the same id →
report a small table: time, schnell/gründlich, mode if shown, seconds from übernommen to the answer. No question texts.

## 9. Cleanup (always, also after a failure)

- Stop the test helper (`kill -TERM` of the sim-helfer node process; it stops its helper), wrangler (`kill -TERM`,
  then `lsof -iTCP:8795 -sTCP:LISTEN` empty), the `log stream`, caffeinate.
- `xcrun simctl terminate $SIM de.beiglboeck.notizbuch`; settings back: if `$W/prefs-backup.plist` exists copy it
  back to `$P`, else `plutil -remove syncURL "$P"; plutil -remove syncKey "$P"`.
- If this round booted the simulator: `xcrun simctl shutdown $SIM`.
- Copy to `$OUT`: screenshots, `app.log`, error/warning lines of both build logs, `sim-helfer.err`, the test helper's
  log, `$FAKE/calls.jsonl` (args only are fine), last 50 lines of `wrangler.log`. Then `rm -rf $W` and the test helper's
  `tmp` folder. Keep `$PK`.

## Report

Per step: done or failed, the values and log lines asked for, screenshot names and what you see on them; build
errors verbatim; whether your simulator tool could draw a loop (4c); anything unexpected with its log lines.
